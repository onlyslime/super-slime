using System;
using System.IO;
using System.Linq;
using System.Collections.Generic;
using System.Threading;
using System.Threading.Tasks;
using Map = System.Collections.Generic.Dictionary<string,object>;

namespace SuperSlime {
  // Preferences, text I/O and the catalog are available without the processing service.
  // Small text jobs run in isolated WebView2 workers until the runtime is requested.
  sealed partial class Desktop {
    Map shellConfig, settingsBeforeStart, toolsBeforeStart;
    string availableRuntime="";
    object[] previousTasks;
    bool preserveSettings;
    // All access is on the form thread. Cancellation belongs to the workspace that
    // issued the request. Other clients may still need the same runtime transfer.
    readonly Dictionary<string,TaskCompletionSource<bool>> waitingForService=new Dictionary<string,TaskCompletionSource<bool>>();
    Task startPending;
    CancellationTokenSource runtimeStop;
    Map ReadMap(string file) {
      return json.Deserialize<Map>(File.ReadAllText(file,Utf8));
    }
    void OpenCatalog(){
      CounterBaseline();
      previousTasks=LoadHistory();
      shellConfig=ReadMap(Path.Combine(home,"main","bootstrap.json"));
      toolsBeforeStart=ReadMap(Path.Combine(home,"main","tools.json"));
      settingsBeforeStart=(Map)shellConfig["initial"];
      var path=Path.Combine(data,"settings.json");
      if(!File.Exists(path))return;
      try{
        foreach(var pair in ReadMap(path))settingsBeforeStart[pair.Key]=pair.Value;
      }catch(Exception){
        preserveSettings=true;
        Log("无法读取现有偏好设置。保存新设置前会在原目录保留副本。");
      }
    }
    static bool SafeLocal(string value) {
      return !String.IsNullOrEmpty(value) && value.Length>2 && Char.IsLetter(value[0]) && value[1]==':' &&
        (value[2]=='\\'||value[2]=='/') && Path.IsPathRooted(value);
    }
    void SaveCatalogOptions(Map change,bool allowPath=false){
      var next=new Map(settingsBeforeStart);
      if(allowPath)next["paths"]=change["paths"];
      var keys=new []{"scene","theme","layout","tray","hotkey","zoom","disabled","output","recent","favorites","config","workflows","repository","engineFolder"};
      foreach(var field in keys){
        if(!change.ContainsKey(field))continue;
        if(field=="output"||field=="engineFolder"||field=="repository"){
          string text=Str(change,field);
          if(!String.IsNullOrEmpty(text)&&!SafeLocal(text)){
            Uri u;
            if(field!="repository"||!Uri.TryCreate(text,UriKind.Absolute,out u)||u.Scheme!="https"||u.UserInfo!=""||u.Query!=""||u.Fragment!="")
              throw new IOException("请使用有效的本地路径，或为工具仓库指定 HTTPS 地址");
          }
        }
        next[field]=change[field];
      }
      if(preserveSettings){
        File.Copy(Path.Combine(data,"settings.json"),Path.Combine(data,"settings.recovery-"+Guid.NewGuid().ToString("N")+".json"),false);
        preserveSettings=false;
      }
      WriteProfile("settings.json",next);
      settingsBeforeStart=next;
    }
    void WriteProfile(string name,object value) {
      var file=Path.Combine(data,name);
      var temp=file+"."+Guid.NewGuid().ToString("N")+".tmp";
      try{
        using(var output=new FileStream(temp,FileMode.CreateNew,FileAccess.Write,FileShare.None))
        using(var writer=new StreamWriter(output,Utf8))writer.Write(json.Serialize(value));
        if(File.Exists(file))File.Replace(temp,file,null);
        else File.Move(temp,file);
      }finally{try{if(File.Exists(temp))File.Delete(temp);}catch(IOException){}}
    }
    object StartupFeatures(){
      string repository=Str(settingsBeforeStart,"repository");
      string local=Path.Combine(home,"modules");
      string path=Path.Combine(home,"main","library.json");
      var urls=new List<string>();
      if(File.Exists(path)){
        var lib=ReadMap(path);
        if(repository==""){
          if(File.Exists(Path.Combine(local,"library.json")))repository=local;
          else {
            string nearby=Path.GetFullPath(Path.Combine(home,"..","super-slime-modules","windows"));
            repository=File.Exists(Path.Combine(nearby,"library.json"))?nearby:Str(lib,"repository");
          }
        }
        foreach(var item in ((Map)lib["parts"]).Values){
          string url=Str((Map)item,"remote");
          if(url!="")urls.Add(url);
        }
      }
      return new {modular=true,local=SafeLocal(repository),source=repository,cached=new string[0],usage=new Map(),bytes=0,providers=urls};
    }
    bool CatalogCall(string method,Map p,out object reply){
      reply=null;
      switch(method){
        case "boot":
          reply=new {
            tools=toolsBeforeStart["tools"],version=toolsBeforeStart["version"],settings=settingsBeforeStart,engines=shellConfig["engines"],
            root=data,defaultOutput=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.MyDocuments),"super-slime"),
            runtime="",availableRuntime=availableRuntime,tasks=previousTasks,features=StartupFeatures(),settingsUnreadable=preserveSettings
          };return true;
        case "settings":
          SaveCatalogOptions(p);reply=settingsBeforeStart;return true;
        case "list":reply=previousTasks;return true;
        case "result":return true; // No task output from the previous session is kept in memory.
        case "clear":
          if(File.Exists(Path.Combine(data,"history.json")))WriteProfile("history.json",new object[0]);
          reply=previousTasks=new object[0];return true;
        case "features":
          if(availableRuntime!="")return false;
          reply=StartupFeatures();return true;
        case "engines":
          if(availableRuntime!=""&&Flag(p,"probe"))return false;
          reply=LocalEngines();return true;
        case "engine.path":reply=LocalEnginePath(p);return true;
        case "prepare.cancel":reply=true;return true;
        case "engine.cancel":
          if(runtimeStop!=null)runtimeStop.Cancel();
          reply=true;return true;
        case "resources":reply=SampleSystem();return true;
        case "exportImage":reply=ExportChart(p);return true;
        case "readText":{
          string file=Str(p,"path");
          if(!SafeLocal(file)||!File.Exists(file)||new FileInfo(file).Length>4*1024*1024)
            throw new IOException("请选择 4 MB 以内的本地文本文件");
          var utf8=new System.Text.UTF8Encoding(false,true);
          reply=utf8.GetString(File.ReadAllBytes(file)).TrimStart('\ufeff');
          return true;
        }
        case "exportText":{
          var folder=Str(p,"folder");
          if(folder=="")folder=Str(settingsBeforeStart,"output");
          if(folder=="")folder=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.MyDocuments),"super-slime");
          if(!SafeLocal(folder)||!p.ContainsKey("text")||!(p["text"] is string))throw new IOException("请指定本地目录和要导出的文本");
          var ext=Str(p,"ext");
          if(!new[]{"txt","md","csv","json","yaml","xml","sql","tex","bib","srt"}.Contains(ext))ext="txt";
          reply=SaveCopy(folder,"super-slime_",ext,Utf8.GetBytes((ext=="csv"?"\ufeff":"")+(string)p["text"]));
          return true;
        }
        case "describe":{
          object raw;
          var paths=p.TryGetValue("files",out raw)?raw as System.Collections.IEnumerable:null;
          if(paths==null||raw is string)throw new IOException("无法读取文件列表");
          var result=new List<object>();
          foreach(object item in paths){
            string file=item as string;
            if(!SafeLocal(file))throw new IOException("只支持本地文件和文件夹");
            if(result.Count>=5000)throw new IOException("单次最多选择 5000 项");
            bool folder=Directory.Exists(file);
            if(!folder&&!File.Exists(file))throw new IOException("文件不存在");
            result.Add(new {
              path=file,name=Path.GetFileName(file),folder,
              extension=Path.GetExtension(file).TrimStart('.').ToLowerInvariant(),
              size=folder?0:new FileInfo(file).Length
            });
          }
          reply=result;return true;
        }
        default:return false;
      }
    }
    void ActivateService(string program,string version) {
      StartService(program);
      Send(new { @event="runtime",data=version });
      shellConfig=null;settingsBeforeStart=null;toolsBeforeStart=null;previousTasks=null;
    }
    async Task StartRuntime(string request){
      if(availableRuntime!=""){
        // Re-resolve after the user chooses a tool, in case a cached program
        // was changed or removed while the window was open.
        var local=await Task.Run(()=>NodePath(true));
        if(exiting||waitingForService.Count==0)throw new IOException("准备已停止");
        if(!String.IsNullOrEmpty(local)){
          ActivateService(local,RuntimeLabel(local));
          return;
        }
        availableRuntime="";
        throw new IOException("本机运行环境已变更或未通过校验，请重试以重新准备");
      }
      var cancel=runtimeStop=new CancellationTokenSource();
      cancel.CancelAfter(TimeSpan.FromHours(2));
      var token=cancel.Token;
      Action<double,long> progress=(value,total)=>RunOnUi(()=>{
        if(cancel==runtimeStop)Send(new { @event="installation",data=new {id="runtime",request,label="准备本机运行环境",progress=value,total,received=(long)Math.Min(total,Math.Round(total*value/.88))} });
      });
      progress(0,0);
      string folder=Str(settingsBeforeStart,"engineFolder");
      if(!SafeLocal(folder))folder="";
      try{
        string program=await Task.Run(()=>RuntimeCache.Acquire(data,folder,progress,token));
        token.ThrowIfCancellationRequested();
        if(exiting)throw new OperationCanceledException();
        ActivateService(program,RuntimeCache.Version);
      }catch(OperationCanceledException){
        throw new IOException("准备已停止，重新打开工具即可继续");
      }finally{
        runtimeStop=null;
        cancel.Dispose();
        Send(new { @event="installation",data=(object)null });
      }
    }
    bool StopWaiting(string request){
      TaskCompletionSource<bool> waiter;
      if(!waitingForService.TryGetValue(request,out waiter))return false;
      waitingForService.Remove(request);
      waiter.TrySetResult(true);
      if(waitingForService.Count==0 && runtimeStop!=null)runtimeStop.Cancel();
      return true;
    }
    async Task EnsureService(string request){
      if(request=="")request="native-"+Guid.NewGuid().ToString("N");
      if(waitingForService.ContainsKey(request))throw new IOException("重复的工具请求");
      var stopped=new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
      waitingForService.Add(request,stopped);
      try{
        // A replacement tool may arrive while the previous stream is closing.
        // Wait for it to release its partial archive before resuming from disk.
        if(startPending!=null && runtimeStop!=null && runtimeStop.IsCancellationRequested){
          try {await startPending;}catch(Exception){/* the previous request reports its own error */}
        }
        if(!stopped.Task.IsCompleted && input==null){
          if(startPending==null||startPending.IsCompleted)startPending=StartRuntime(request);
          var current=startPending;
          await Task.WhenAny(current,stopped.Task);
          if(!stopped.Task.IsCompleted)await current;
          else if(waitingForService.Count==0){
            try {await current;}catch(Exception){/* observed cancellation for the last client */}
          }
        }
        if(stopped.Task.IsCompleted)throw new IOException("准备已停止，重新打开工具即可继续");
      }finally{
        if(!stopped.Task.IsCompleted)waitingForService.Remove(request);
      }
    }
  }
}
