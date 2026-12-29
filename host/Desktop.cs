using System;
using System.IO;
using System.Linq;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Text;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;
using Microsoft.Win32;
using Message = System.Windows.Forms.Message;
using Map = System.Collections.Generic.Dictionary<string,object>;

namespace SuperSlime {
  sealed partial class Desktop : Form {
    readonly string home = AppDomain.CurrentDomain.BaseDirectory;
    readonly string data;
    readonly string[] files;
    readonly WebView2 view = new WebView2();
    readonly JavaScriptSerializer json = new JavaScriptSerializer { MaxJsonLength = 64 * 1024 * 1024 };
    readonly SemaphoreSlim writes = new SemaphoreSlim(1);
    Process service;
    StreamWriter input;
    IntPtr job;
    NotifyIcon tray;
    bool hotkey, toTray, exiting, ready;
    const string origin = "https://super-slime.local/";
    const int HotkeyId = 27833;
    const string MenuPath = @"Software\Classes\*\shell\super-slime.Local";
    const string MenuDirPath = @"Software\Classes\Directory\shell\super-slime.Local";
    static readonly UTF8Encoding Utf8 = new UTF8Encoding(false);
    // A separate data profile and opt-in flag keep repeatable GUI tests out of the desktop.
    readonly bool hiddenTest = !String.IsNullOrEmpty(Environment.GetEnvironmentVariable("SUPER_SLIME_DATA"))
      && Environment.GetEnvironmentVariable("SUPER_SLIME_TEST_WINDOW") == "hidden";
    protected override bool ShowWithoutActivation { get { return hiddenTest; } }

    [STAThread]
    static void Main(string[] args) {
      Application.EnableVisualStyles();
      Application.SetCompatibleTextRenderingDefault(false);
      try {
        string root=DataRoot();
        var local=LocalArgs(args);
        using(var pipe=OpenOrRedirect(root,local)){
          if(pipe==null)return;
          using(var window=new Desktop(root,local)){
            window.Shown+=delegate{Task.Run(()=>window.ListenForLaunches(pipe));};
            Application.Run(window);
          }
        }
      }catch(Exception ex){
        Environment.ExitCode=1;
        if(Environment.GetEnvironmentVariable("SUPER_SLIME_TEST_WINDOW")!="hidden")
          MessageBox.Show(ex.Message, "super-slime 启动失败", MessageBoxButtons.OK, MessageBoxIcon.Error);
      }
    }

    public Desktop(string root,string[] args) {
      data=root;
      Directory.CreateDirectory(data);
      files=args;
      Text = "super-slime";
      Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
      FormBorderStyle = FormBorderStyle.None;
      StartPosition = FormStartPosition.CenterScreen;
      BackColor = Color.FromArgb(252,251,250);
      if (hiddenTest) { ShowInTaskbar = false; Opacity = 0; }
      AutoScaleMode = AutoScaleMode.None;
      var work = Screen.FromPoint(Cursor.Position).WorkingArea;
      float scale;
      using (var g = CreateGraphics()) scale = g.DpiX / 96f;
      MinimumSize = new Size(Math.Min(work.Width,(int)(820*scale)), Math.Min(work.Height,(int)(560*scale)));
      Size = new Size(Math.Min((int)(1260*scale), (int)(work.Width*0.925)), Math.Min((int)(824*scale), (int)(work.Height*0.93)));
      view.Dock = DockStyle.Fill;
      view.DefaultBackgroundColor = BackColor;
      Controls.Add(view);
      Shown += Initialize;
      Resize += delegate {
        AdjustWebMemory();
        if (ready) Send(new { @event = "window", data = WindowState == FormWindowState.Maximized });
      };
      VisibleChanged += delegate {AdjustWebMemory();};
      FormClosing += ClosingApp;
      FormClosed += delegate {
        if (runtimeStop != null) runtimeStop.Cancel();
        if (hotkey) Native.UnregisterHotKey(Handle, HotkeyId);
        if (tray != null) { tray.Visible = false; tray.Dispose(); }
        if (input != null) try { input.Close(); } catch {}
        if (service != null) try { if (!service.WaitForExit(950)) service.Kill(); service.Dispose(); } catch {}
        if (job != IntPtr.Zero) Native.CloseHandle(job);
      };
    }

    protected override CreateParams CreateParams {
      get {
        var cp = base.CreateParams;
        cp.Style |= 0x00040000 | 0x00080000 | 0x00010000 | 0x00020000;
        return cp;
      }
    }

    protected override void WndProc(ref Message m) {
      if (m.Msg == 0x0083 && m.WParam != IntPtr.Zero) { m.Result = IntPtr.Zero; return; }
      if (m.Msg == 0x0312 && m.WParam.ToInt32() == HotkeyId) { Reveal(true); return; }
      if (m.Msg == 0x0112 && (m.WParam.ToInt32() & 0xFFF0) == 0xF030)
        MaximizedBounds = Screen.FromHandle(Handle).WorkingArea;
      base.WndProc(ref m);
    }

    // Let WebView2 trim background caches without suspending pending work.
    // A renderer may be handling a local job, dialog, or an incoming file.
    bool? reducedMemory;
    void AdjustWebMemory() {
      if(exiting||!ready||view.IsDisposed)return;
      bool reduced=!Visible||WindowState==FormWindowState.Minimized;
      if(reducedMemory==reduced)return;
      try{
        view.CoreWebView2.MemoryUsageTargetLevel=reduced?
          CoreWebView2MemoryUsageTargetLevel.Low:CoreWebView2MemoryUsageTargetLevel.Normal;
        reducedMemory=reduced;
      }catch(NotImplementedException){} // older Evergreen installations
       catch(NotSupportedException){}
       catch(InvalidOperationException){}
       catch(System.Runtime.InteropServices.COMException){}
    }

    void Reveal(bool search) {
      Show();
      if (WindowState == FormWindowState.Minimized) WindowState = FormWindowState.Normal;
      Activate(); Native.SetForegroundWindow(Handle); view.Focus();
      if (ready && search) Send(new { @event = "search", data = true });
    }

    void ClosingApp(object sender, FormClosingEventArgs args) {
      if (!exiting && args.CloseReason == CloseReason.UserClosing) {
        if (toTray) { Hide(); args.Cancel = true; return; }
        if (ready) { args.Cancel = true; Send(new { @event = "quit", data = true }); return; }
      }
      exiting = true;
    }

    string NodePath(bool verify) {
      var portable=Path.Combine(home,"runtime","node.exe");
      if(File.Exists(portable))return portable;
      var cached=verify?RuntimeCache.Installed(data):RuntimeCache.Candidate(data);
      if(!String.IsNullOrEmpty(cached))return cached;
      if(hiddenTest && Environment.GetEnvironmentVariable("SUPER_SLIME_TEST_NO_NODE")=="1")return null;
      var candidates = new [] {
        Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles),"nodejs","node.exe")
      }.Concat((Environment.GetEnvironmentVariable("Path") ?? "").Split(';')
        .Select(x=>x.Trim().Trim('"')).Where(x=>x.Length > 3 && x[1] == ':' && x[2] == '\\')
        .Select(dir=>Path.Combine(dir, "node.exe")));
      foreach (string path in candidates) {
        try { if (File.Exists(path) && FileVersionInfo.GetVersionInfo(path).FileMajorPart >= 24) return path; } catch {}
      }
      return null;
    }

    static string RuntimeLabel(string program) {
      if(String.IsNullOrEmpty(program))return "";
      try{
        var v=FileVersionInfo.GetVersionInfo(program);
        return v.FileMajorPart+"."+v.FileMinorPart+"."+v.FileBuildPart;
      }catch(IOException){return "";}
    }

    void StartService(string program) {
      var psi = new ProcessStartInfo(program, "\""+Path.Combine(home,"main","index.mjs")+"\"") {
        WorkingDirectory=home, RedirectStandardOutput=true, RedirectStandardInput=true, RedirectStandardError=true,
        CreateNoWindow=true, UseShellExecute=false, StandardOutputEncoding=Utf8, StandardErrorEncoding=Utf8
      };
      psi.EnvironmentVariables["SUPER_SLIME_DATA"] = data;
      psi.EnvironmentVariables["SUPER_SLIME_DOCUMENTS"] = Environment.GetFolderPath(Environment.SpecialFolder.MyDocuments);
      psi.EnvironmentVariables.Remove("NODE_OPTIONS");
      psi.EnvironmentVariables.Remove("NODE_PATH");
      service = new Process {StartInfo = psi, EnableRaisingEvents = true};
      service.OutputDataReceived += (s,e) => { if (!String.IsNullOrWhiteSpace(e.Data)) RunOnUi(() => Post(e.Data)); };
      service.ErrorDataReceived += (s,e) => { if (e.Data != null) Log(e.Data); };
      service.Exited += delegate { RunOnUi(delegate {
        if (exiting) return;
        ready = false;
        MessageBox.Show(this,"本地工具服务意外退出。请查看 " + Path.Combine(data,"host.log") + " 并重启应用。","super-slime");
        exiting = true; Close();
      }); };
      service.Start();
      job = Native.AttachToJob(service);
      input = new StreamWriter(service.StandardInput.BaseStream, Utf8) { AutoFlush = true };
      service.BeginOutputReadLine(); service.BeginErrorReadLine();
    }

    void RunOnUi(Action action) {
      if (!exiting && IsHandleCreated && !IsDisposed) try { BeginInvoke(action); } catch (InvalidOperationException) {}
    }
    void Log(string s) {
      try {
        string f = Path.Combine(data,"host.log");
        if (File.Exists(f) && new FileInfo(f).Length > 1024 * 1024) File.WriteAllText(f,"",Utf8);
        File.AppendAllText(f,DateTime.Now.ToString("s")+" "+s+Environment.NewLine,Utf8);
      } catch {}
    }
    void Send(object value) { Post(json.Serialize(value)); }
    void Post(string raw) {
      if (!exiting && view.CoreWebView2 != null && view.CoreWebView2.Source == origin + "index.html") {
        try { view.CoreWebView2.PostWebMessageAsJson(raw); } catch (Exception e) { Log(e.Message); }
      }
    }

    async void Initialize(object sender, EventArgs args) {
      try {
        int border = 2;
        Native.DwmSetWindowAttribute(Handle,33,ref border,4);
        // Discover a usable runtime alongside WebView creation. Do not execute it,
        // read the large cached executable or create the feature cache on startup.
        var discovery=Task.Run(()=>RuntimeLabel(NodePath(false)));
        OpenCatalog();
        var env = await CoreWebView2Environment.CreateAsync(null,Path.Combine(data,"WebView2"));
        if(exiting)return;
        await view.EnsureCoreWebView2Async(env);
        availableRuntime=await discovery;
        if(exiting)return;
        var web = view.CoreWebView2;
        web.SetVirtualHostNameToFolderMapping("super-slime.local", Path.Combine(home, "web"), CoreWebView2HostResourceAccessKind.Deny);
        var settings = web.Settings;
        settings.AreDevToolsEnabled = false;
        settings.AreDefaultContextMenusEnabled = false;
        settings.AreBrowserAcceleratorKeysEnabled = false;
        settings.AreHostObjectsAllowed = false;
        settings.IsStatusBarEnabled = false;
        settings.IsGeneralAutofillEnabled = false;
        settings.IsPasswordAutosaveEnabled = false;
        settings.IsZoomControlEnabled = false;
        settings.IsPinchZoomEnabled = false;
        settings.IsWebMessageEnabled = true;
        web.NavigationStarting += (s,e) => { if (e.Uri != origin+"index.html") e.Cancel = true; };
        web.NewWindowRequested += (s,e) => e.Handled = true;
        web.PermissionRequested += (s,e) => e.State = CoreWebView2PermissionState.Deny;
        web.DownloadStarting += (s,e) => e.Cancel = true;
        web.WebMessageReceived += Receive;
        web.Navigate(origin + "index.html");
      } catch (Exception e) {
        Log(e.ToString());
        MessageBox.Show(this,e.Message + "\n请确认已安装 Microsoft Edge WebView2 运行时，且程序目录完整。","super-slime 启动失败");
        exiting = true; Close();
      }
    }

    async void Receive(object sender, CoreWebView2WebMessageReceivedEventArgs e) {
      if (e.Source != origin + "index.html") return;
      string id = "";
      try {
        string raw = e.WebMessageAsJson;
        var msg = json.Deserialize<Map>(raw);
        id = (string)msg["id"];
        string method = (string)msg["method"];
        if(method=="native.headers"){
          var paths=msg.ContainsKey("params")?msg["params"] as Map:null;
          object values;
          var rawFiles=paths!=null&&paths.TryGetValue("files",out values)?values as System.Collections.IEnumerable:null;
          if(rawFiles==null||rawFiles is string)throw new IOException("无法读取所选文件");
          var names=rawFiles.Cast<object>().Take(33).Select(f=>f as string).ToArray();
          if(names.Length>32||names.Any(f=>!SafeLocal(f)))throw new IOException("请分批选择本地文件");
          var headers=await Task.Run(()=>names.Select(Header).ToArray());
          Send(new {id,result=headers});
          return;
        }
        if (!method.StartsWith("native.",StringComparison.Ordinal)) {
          Map parameters=msg.ContainsKey("params")?msg["params"] as Map:null;
          if(parameters==null)parameters=new Map();
          if(method=="prepare.cancel"&&StopWaiting(Str(parameters,"request"))){
            Send(new {id,result=true});
            return;
          }
          if(input==null){
            object reply;
            if(CatalogCall(method,parameters,out reply)){
              Send(new {id,result=reply});
              return;
            }
            await EnsureService(method=="prepare"?Str(parameters,"request"):"");
          }
          await writes.WaitAsync();
          try { await input.WriteLineAsync(raw.Replace("\n","").Replace("\r","")); }
          finally { writes.Release(); }
          return;
        }
        Map p = msg.ContainsKey("params") ? msg["params"] as Map : null;
        object value = NativeCall(method, p ?? new Map(), e);
        Send(new {id, result = value});
      } catch (Exception error) { Send(new {id, error = error.Message}); }
    }
    static string Header(string path) {
      try {
        byte[] buffer=new byte[1024];
        int count=0;
        using(var f=new FileStream(path,FileMode.Open,FileAccess.Read,FileShare.ReadWrite|FileShare.Delete,1024,FileOptions.SequentialScan)){
          while(count<buffer.Length){
            int read=f.Read(buffer,count,buffer.Length-count);
            if(read==0)break;
            count+=read;
          }
        }
        return Convert.ToBase64String(buffer,0,count);
      } catch(IOException){throw new IOException("无法读取「"+Path.GetFileName(path)+"」，请检查文件后重新选择");}
    }
    static string Str(Map p, string key) { object value; return p.TryGetValue(key,out value) && value is string ? (string)value : ""; }
    static bool Flag(Map p, string key) { object value; return p.TryGetValue(key,out value) && value is bool && (bool)value; }

    object NativeCall(string method, Map p, CoreWebView2WebMessageReceivedEventArgs e) {
      switch (method) {
        case "native.listen":{
          listening=true;
          var paths=queuedLaunch;
          queuedLaunch=new string[0];
          return paths;
        }
        case "native.ready":
          ready = true;
          AdjustWebMemory();
          return new { files, maximized=WindowState == FormWindowState.Maximized, menu=HasMenu(), version=view.CoreWebView2.Environment.BrowserVersionString };
        case "native.dropped": return e.AdditionalObjects.OfType<CoreWebView2File>().Select(x=>x.Path).ToArray();
        case "native.choose":
          if (Flag(p,"folder")) {
            string folder = Native.PickFolder(Handle);
            return folder == null ? new string[0] : new string[] {folder};
          }
          using (var dialog = new OpenFileDialog()) {
            dialog.Title = "选择文件";
            dialog.Multiselect = Flag(p,"multiple"); dialog.RestoreDirectory = true;
            string exts = Str(p,"extensions");
            if (System.Text.RegularExpressions.Regex.IsMatch(exts,@"^[A-Za-z0-9,]+$")) {
              dialog.Filter = "支持的文件|*." + exts.Replace(",",";*.") + "|所有文件|*.*";
            }
            return dialog.ShowDialog(this) == DialogResult.OK ? dialog.FileNames : new string[0];
          }
        case "native.copy":
          string content = Str(p,"text");
          if (content.Length > 0) Clipboard.SetText(content);
          return true;
        case "native.paste": return Clipboard.ContainsText() ? Clipboard.GetText() : "";
        case "native.folder":
          string location = Str(p,"path");
          if (!Directory.Exists(location) || !Path.IsPathRooted(location) || location.StartsWith(@"\\")) throw new Exception("本地文件夹不存在");
          Process.Start(new ProcessStartInfo(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Windows), "explorer.exe"), "\"" + Path.GetFullPath(location) + "\"") { UseShellExecute = false });
          return true;
        case "native.tray":
          toTray = Flag(p,"on");
          if (tray == null && toTray) {
            tray = new NotifyIcon { Icon=Icon, Text="super-slime", ContextMenuStrip=new ContextMenuStrip() };
            tray.DoubleClick += delegate { Reveal(false); };
            tray.ContextMenuStrip.Items.Add("打开工具箱",null,delegate{ Reveal(false); });
            tray.ContextMenuStrip.Items.Add("退出 super-slime",null,delegate{ Reveal(false); Send(new { @event = "quit", data=true }); });
          }
          if (tray != null) tray.Visible = toTray;
          return toTray;
        case "native.hotkey":
          if (hotkey) Native.UnregisterHotKey(Handle,HotkeyId);
          hotkey = Flag(p,"on") && Native.RegisterHotKey(Handle,HotkeyId,0x4003,0x20);
          if (Flag(p,"on") && !hotkey) throw new Exception("Ctrl + Alt + 空格 已被其他应用占用");
          return hotkey;
        case "native.menu": return ToggleMenu(Flag(p,"on"));
        case "native.zoom":
          double scale = Math.Max(0.75,Math.Min(1.5,Convert.ToDouble(p["value"])));
          view.ZoomFactor = scale;
          return scale;
        case "native.window":
          switch(Str(p,"action")) {
            case "min": WindowState = FormWindowState.Minimized; break;
            case "max":
              MaximizedBounds = Screen.FromHandle(Handle).WorkingArea;
              WindowState = WindowState == FormWindowState.Maximized ? FormWindowState.Normal : FormWindowState.Maximized;
              break;
            case "drag":
              Native.ReleaseCapture(); Native.SendMessage(Handle,0xA1,2,0); break;
            case "resize":
              int side = Convert.ToInt32(p["edge"]);
              if (side>=10 && side<=17 && WindowState == FormWindowState.Normal) {
                Native.ReleaseCapture(); Native.SendMessage(Handle,0xA1,side,0);
              }
              break;
            case "close": BeginInvoke(new Action(Close)); break;
            case "exit": exiting = true; BeginInvoke(new Action(Close)); break;
          }
          return true;
        default: throw new Exception("未知系统操作");
      }
    }

    bool HasMenu() {
      using (var key = Registry.CurrentUser.OpenSubKey(MenuPath)) {
        return key != null && String.Equals(key.GetValue("Owner") as string, Application.ExecutablePath, StringComparison.OrdinalIgnoreCase);
      }
    }
    bool ToggleMenu(bool on) {
      string verb = on ? "添加" : "移除";
      if (MessageBox.Show(this,"确定" + verb + "当前用户的「用 super-slime 打开」文件和文件夹右键菜单？\n此操作会更新当前用户的注册表。","资源管理器集成",MessageBoxButtons.OKCancel,MessageBoxIcon.Question) != DialogResult.OK) return HasMenu();
      string[] paths = { MenuPath,MenuDirPath };
      foreach (string path in paths) {
        using (var other = Registry.CurrentUser.OpenSubKey(path)) {
          if (other != null && !String.Equals(other.GetValue("Owner") as string,Application.ExecutablePath,StringComparison.OrdinalIgnoreCase))
            throw new Exception("此菜单属于另一份安装，请在原程序中先移除");
        }
      }
      foreach (string path in paths) {
        if (on) {
          using (var key = Registry.CurrentUser.CreateSubKey(path)) {
            key.SetValue("", "用 super-slime 打开");
            key.SetValue("Owner",Application.ExecutablePath);
            key.SetValue("Icon",Application.ExecutablePath);
            using (var cmd = key.CreateSubKey("command")) cmd.SetValue("", "\"" + Application.ExecutablePath + "\" \"%1\"");
          }
        } else {
          Registry.CurrentUser.DeleteSubKey(path+@"\command",false);
          Registry.CurrentUser.DeleteSubKey(path,false);
        }
      }
      return HasMenu();
    }
  }
}
