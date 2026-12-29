using System;
using System.IO;
using System.Linq;
using Microsoft.Win32;
using System.Runtime.InteropServices;
using Map = System.Collections.Generic.Dictionary<string, object>;

namespace SuperSlime {
  sealed partial class Desktop {
    // Use the Windows counters in a clean shell too. They have the same units
    // as the service sampler and need no background timer or extra process.
    [StructLayout(LayoutKind.Sequential)]
    struct MemoryStatus {
      public uint length, load;
      public ulong total, free, totalPage, freePage, totalVirtual, freeVirtual, freeExtended;
    }
    [DllImport("kernel32.dll", SetLastError=true)]
    static extern bool GlobalMemoryStatusEx(ref MemoryStatus status);
    [DllImport("kernel32.dll", SetLastError=true)]
    static extern bool GetSystemTimes(out long idle,out long kernel,out long user);
    long cpuTicks,idleTicks;
    string cpuModel;
    void CounterBaseline(){
      long idle,kernel,user;
      if(GetSystemTimes(out idle,out kernel,out user)){
        idleTicks=idle;
        cpuTicks=kernel+user;
      }
    }
    object SampleSystem(){
      if(cpuModel==null){
        try{
          cpuModel=(Registry.GetValue(@"HKEY_LOCAL_MACHINE\HARDWARE\DESCRIPTION\System\CentralProcessor\0","ProcessorNameString","") as string);
        }catch(Exception){/* optional display name */}
        if(String.IsNullOrWhiteSpace(cpuModel))cpuModel="本机处理器";
      }
      var status=new MemoryStatus{length=(uint)Marshal.SizeOf(typeof(MemoryStatus))};
      long idle,kernel,user;
      if(!GlobalMemoryStatusEx(ref status)||status.total==0||!GetSystemTimes(out idle,out kernel,out user))
        throw new IOException("暂时无法读取系统资源，请稍后再试");
      // Windows includes idle time in kernel time.
      long total=kernel+user;
      var delta=total-cpuTicks;
      double fraction=cpuTicks>0 && delta>0 ? 1.0-(idle-idleTicks)/(double)delta : 0;
      cpuTicks=total;
      idleTicks=idle;
      return new {cpu=Math.Round(100*Math.Max(0,Math.Min(1,fraction))),free=status.free,total=status.total,
        cores=Environment.ProcessorCount,model=cpuModel};
    }
    object ExportChart(Map p){
      string folder=Str(p,"folder"), image=Str(p,"data");
      const string prefix="data:image/png;base64,";
      if(!SafeLocal(folder)||image.Length>24*1024*1024||!image.StartsWith(prefix,StringComparison.Ordinal))
        throw new IOException("图表或目标文件夹无效");
      byte[] bytes;
      try{bytes=Convert.FromBase64String(image.Substring(prefix.Length));}
      catch(FormatException){throw new IOException("预览图像格式无效");}
      var signature=new byte[]{137,80,78,71,13,10,26,10};
      if(bytes.Length<33||!bytes.Take(8).SequenceEqual(signature))throw new IOException("预览图像格式无效");
      return SaveCopy(folder,"图表_","png",bytes);
    }
    static string SaveCopy(string folder,string prefix,string ext,byte[] bytes){
      Directory.CreateDirectory(folder);
      var name=prefix+DateTime.UtcNow.ToString("yyyyMMddHHmmss");
      for(int i=1;i<=500;i++){
        string destination=Path.Combine(folder,name+(i==1?"":"_"+i)+"."+ext);
        FileStream output;
        try{output=new FileStream(destination,FileMode.CreateNew,FileAccess.Write,FileShare.None);}
        catch(IOException){if(File.Exists(destination)||Directory.Exists(destination))continue;throw;}
        try{
          using(output)output.Write(bytes,0,bytes.Length);
          return destination;
        }catch{
          try{File.Delete(destination);}catch(IOException){}
          throw;
        }
      }
      throw new IOException("同名文件较多，请更换输出目录");
    }
  }
}
