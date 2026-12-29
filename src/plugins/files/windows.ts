import type { Plugin } from '../../shared/plugin.js'
import { table } from './common.js'
import { queryWindows } from './win-command.js'

// EnumWindows exposes top-level windows without reading captions. Resolve and
// validate a selected PID/handle pair again immediately before any action.
// The fixed script receives user choices as data in a private child environment.
const windowScript = String.raw`
Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Threading;

public sealed class SBWindow {
  public string App;
  public int Pid;
  public string Id;
  public string State;
  public string Geometry;
  public bool Sent;

  [StructLayout(LayoutKind.Sequential)] struct Rect {
    public int Left, Top, Right, Bottom;
  }
  [StructLayout(LayoutKind.Sequential)] struct MonitorInfo {
    public int Size;
    public Rect Monitor;
    public Rect Work;
    public int Flags;
  }
  delegate bool Each(IntPtr hwnd,IntPtr arg);
  [DllImport("user32.dll")] static extern bool EnumWindows(Each callback,IntPtr arg);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr hwnd);
  [DllImport("user32.dll")] static extern bool IsIconic(IntPtr hwnd);
  [DllImport("user32.dll")] static extern bool IsZoomed(IntPtr hwnd);
  [DllImport("user32.dll")] static extern int GetWindowTextLengthW(IntPtr hwnd);
  [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr hwnd,uint kind);
  [DllImport("user32.dll")] static extern int GetWindowLongW(IntPtr hwnd,int kind);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr hwnd,out int pid);
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr hwnd,out Rect r);
  [DllImport("user32.dll")] static extern IntPtr MonitorFromWindow(IntPtr hwnd,uint fallback);
  [DllImport("user32.dll")] static extern bool GetMonitorInfoW(IntPtr monitor,ref MonitorInfo info);
  [DllImport("user32.dll")] static extern bool ShowWindowAsync(IntPtr hwnd,int mode);
  [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr hwnd,IntPtr after,int x,int y,int w,int h,uint flags);
  [DllImport("user32.dll")] static extern IntPtr SetThreadDpiAwarenessContext(IntPtr context);
  [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr hwnd,int what,out int value,int len);

  static bool Eligible(IntPtr hwnd,int pid) {
    int owner,cloaked;
    if(GetWindowThreadProcessId(hwnd,out owner)==0 || owner!=pid || !IsWindowVisible(hwnd)) return false;
    if(GetWindow(hwnd,4)!=IntPtr.Zero || (GetWindowLongW(hwnd,-20)&0x80)!=0) return false;
    if(DwmGetWindowAttribute(hwnd,14,out cloaked,4)==0 && cloaked!=0) return false;
    return GetWindowTextLengthW(hwnd)>0;
  }
  static bool Apply(IntPtr hwnd,int pid,string mode) {
    if(!Eligible(hwnd,pid)) return false;
    if(mode=="minimize") return ShowWindowAsync(hwnd,6);
    if(mode=="maximize") return ShowWindowAsync(hwnd,3);
    if(mode=="restore") return ShowWindowAsync(hwnd,9);
    if(mode!="left" && mode!="right" && mode!="center") return false;
    MonitorInfo mi = new MonitorInfo();
    mi.Size = Marshal.SizeOf(typeof(MonitorInfo));
    if(!GetMonitorInfoW(MonitorFromWindow(hwnd,2),ref mi)) return false;
    if(IsIconic(hwnd) || IsZoomed(hwnd)) {
      if(!ShowWindowAsync(hwnd,9)) return false;
      for(int i=0;i<12 && (IsIconic(hwnd)||IsZoomed(hwnd));i++) Thread.Sleep(25);
    }
    Rect r;
    if(!GetWindowRect(hwnd,out r) || !Eligible(hwnd,pid)) return false;
    int w = mi.Work.Right-mi.Work.Left, h = mi.Work.Bottom-mi.Work.Top;
    int width = mode=="center" ? Math.Min(w,r.Right-r.Left) : w/2;
    int height = mode=="center" ? Math.Min(h,r.Bottom-r.Top) : h;
    int x = mi.Work.Left+(mode=="center" ? (w-width)/2 : mode=="right" ? w-width : 0);
    int y = mi.Work.Top+(h-height)/2;
    return SetWindowPos(hwnd,IntPtr.Zero,x,y,width,height,0x4014);
  }
  public static List<SBWindow> Run(string mode,string target) {
    var result = new List<SBWindow>();
    var previous = SetThreadDpiAwarenessContext(new IntPtr(-4));
    try {
      EnumWindows(delegate(IntPtr hwnd,IntPtr unused) {
        int pid;
        if(GetWindowThreadProcessId(hwnd,out pid)==0 || !Eligible(hwnd,pid)) return true;
        string id = pid.ToString()+"-"+hwnd.ToInt64().ToString("X");
        if(mode!="list" && !String.Equals(target,id,StringComparison.OrdinalIgnoreCase)) return true;
        string name;
        try { using(Process process=Process.GetProcessById(pid)) name=process.ProcessName; }
        catch { return true; }
        if(name=="ShellExperienceHost" || name=="StartMenuExperienceHost" || name=="SearchHost") return true;
        bool sent = mode!="list" && Apply(hwnd,pid,mode);
        if(sent) Thread.Sleep(180);
        Rect r;
        GetWindowRect(hwnd,out r);
        result.Add(new SBWindow {
          App=name,Pid=pid,Id=id,State=IsIconic(hwnd)?"min":IsZoomed(hwnd)?"max":"normal",
          Geometry=IsIconic(hwnd)?"-":(r.Right-r.Left)+" x "+(r.Bottom-r.Top)+" @ "+r.Left+", "+r.Top,Sent=sent
        });
        return mode=="list";
      },IntPtr.Zero);
    } finally {
      if(previous!=IntPtr.Zero) SetThreadDpiAwarenessContext(previous);
    }
    return result;
  }
}
'@
$result = @([SBWindow]::Run([string]$env:SB_WINDOW_MODE,[string]$env:SB_WINDOW_TARGET))
`
interface WindowData {
  App:string; Pid:number; Id:string; State:'min'|'max'|'normal'; Geometry:string; Sent:boolean
}
const modes = [
  ['list','仅列出可见窗口'],['left','靠左半屏'],['right','靠右半屏'],['center','居中'],
  ['maximize','最大化'],['minimize','最小化'],['restore','还原']
] as const
const changes = modes.slice(1).map(([value])=>value)
const states = {min:'最小化',max:'最大化',normal:'普通'}
export const windows:Plugin = {
  id:'system.windows',name:'窗口管理',category:'system',input:'none',output:'table',icon:'PanelsTopLeft',
  description:'列出应用窗口，按指定窗口编号进行分屏、居中或还原。',
  keywords:['window','分屏','窗口排列','最大化','最小化'],
  fields:[
    {key:'mode',label:'操作',type:'select',default:'list',choices:modes.map(([value,label])=>({value,label}))},
    {key:'target',label:'目标窗口编号',type:'text',required:true,placeholder:'在结果中点选窗口编号',
      showIf:{key:'mode',value:changes}},
    {key:'confirm',label:'我已核对窗口编号，允许执行本次调整',type:'checkbox',default:false,
      showIf:{key:'mode',value:changes}}
  ],
  hint:'先列出窗口，点击结果中的编号即可选中目标。核对操作并勾选确认后才能调整。仅显示进程名、位置与状态，不记录窗口标题。',
  async run(ctx) {
    const mode = String(ctx.options.mode)
    const target = String(ctx.options.target??'').trim()
    const label = modes.find(([value])=>value===mode)?.[1]
    if (!label) throw new Error('未知窗口操作')
    if (mode !== 'list' && (!/^\d{1,10}-[a-f0-9]{1,16}$/i.test(target) || !ctx.options.confirm)) {
      throw new Error('请先选择有效的窗口编号，再勾选确认')
    }
    ctx.progress(.1,mode==='list'?'正在枚举可见窗口':'正在核对窗口编号')
    const list = await queryWindows<WindowData[]>(ctx,windowScript,{SB_WINDOW_MODE:mode,SB_WINDOW_TARGET:target})
    if (mode !== 'list' && !list.length) throw new Error('未找到对应可见窗口，请重新查询窗口编号')
    if (mode !== 'list' && !list[0].Sent) throw new Error('系统未接受此窗口调整，请检查窗口状态与权限')
    return table(['窗口编号','应用进程','状态','尺寸与位置'],list.map(w=>[w.Id,w.App,states[w.State],w.Geometry]),
      mode==='list'?list.length + ' 个可见应用窗口':'已发送' + label + '请求')
  }
}
