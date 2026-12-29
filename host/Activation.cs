using System;
using System.Diagnostics;
using System.IO;
using System.IO.Pipes;
using System.Linq;
using System.Security.AccessControl;
using System.Security.Cryptography;
using System.Security.Principal;
using System.Text;
using System.Threading.Tasks;
using System.Windows.Forms;

namespace SuperSlime {
  sealed partial class Desktop {
    // One local receiver per user, interactive session and data directory. A
    // second launch can only focus the window or suggest existing local paths.
    static string DataRoot(){
      string folder=Environment.GetEnvironmentVariable("SUPER_SLIME_DATA");
      var app=AppDomain.CurrentDomain.BaseDirectory;
      if(String.IsNullOrEmpty(folder))folder=File.Exists(Path.Combine(app,"portable.flag"))?
        Path.Combine(app,"Data"):Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"super-slime");
      return Path.GetFullPath(folder);
    }
    static string[] LocalArgs(string[] args){
      return args.Where(f=>!String.IsNullOrWhiteSpace(f)&&!f.StartsWith(@"\\")&&!f.StartsWith("//"))
        .Select(Path.GetFullPath).Where(f=>SafeLocal(f)&&(File.Exists(f)||Directory.Exists(f)))
        .Distinct(StringComparer.OrdinalIgnoreCase).Take(5000).ToArray();
    }
    static string ActivationName(string path,SecurityIdentifier user){
      using(var sha=SHA256.Create())
      using(var proc=Process.GetCurrentProcess()){
        var key=user.Value+"|"+proc.SessionId+"|"+path.TrimEnd('\\','/').ToUpperInvariant();
        return "super-slime-"+BitConverter.ToString(sha.ComputeHash(Utf8.GetBytes(key))).Replace("-","");
      }
    }
    const int MaxPacket=128*1024;
    static NamedPipeServerStream OpenOrRedirect(string root,string[] selected){
      SecurityIdentifier user;
      using(var identity=WindowsIdentity.GetCurrent())user=identity.User;
      string name=ActivationName(root,user);
      var rules=new PipeSecurity();
      rules.SetAccessRuleProtection(true,false);
      rules.SetOwner(user);
      rules.AddAccessRule(new PipeAccessRule(new SecurityIdentifier(WellKnownSidType.NetworkSid,null),
          PipeAccessRights.FullControl,AccessControlType.Deny));
      rules.AddAccessRule(new PipeAccessRule(user,PipeAccessRights.FullControl,AccessControlType.Allow));
      try{
        return new NamedPipeServerStream(name,PipeDirection.InOut,1,PipeTransmissionMode.Byte,
          PipeOptions.Asynchronous,MaxPacket,256,rules);
      }catch(IOException){/* another window owns the only server endpoint */}
      catch(UnauthorizedAccessException){/* check the endpoint owner before sending any data */}
      using(var pipe=new NamedPipeClientStream(".",name,PipeDirection.InOut,PipeOptions.Asynchronous,TokenImpersonationLevel.Identification)){
        pipe.Connect(5000);
        if(!user.Equals(pipe.GetAccessControl().GetOwner(typeof(SecurityIdentifier))))
          throw new IOException("无法验证当前工具窗口，请稍后重新打开");
        byte[] packet=Utf8.GetBytes(String.Join("\n",selected));
        if(packet.Length>MaxPacket)throw new IOException("一次选择的文件过多，请分批打开");
        pipe.Write(BitConverter.GetBytes(packet.Length),0,4);
        if(packet.Length!=0)pipe.Write(packet,0,packet.Length);
        var ack=new byte[1];
        var response=pipe.ReadAsync(ack,0,1);
        if(!response.Wait(5000)||response.Result!=1||ack[0]!=1)
          throw new IOException("已有窗口暂时无法接收文件，请稍后重试");
      }
      return null;
    }
    static async Task<byte[]> ReadBytes(Stream source,int length){
      if(length<0||length>MaxPacket)throw new InvalidDataException();
      var data=new byte[length];
      for(int at=0;at<length;){
        int n=await source.ReadAsync(data,at,length-at).ConfigureAwait(false);
        if(n==0)throw new EndOfStreamException();
        at+=n;
      }
      return data;
    }
    string[] queuedLaunch=new string[0];
    bool listening;
    void ReceiveLaunch(string[] paths){
      if(!hiddenTest)Reveal(false);
      if(paths.Length==0)return;
      if(!listening){
        queuedLaunch=queuedLaunch.Concat(paths).Distinct(StringComparer.OrdinalIgnoreCase).Take(5000).ToArray();
        return;
      }
      Send(new { @event="openFiles",data=paths });
    }
    async Task ListenForLaunches(NamedPipeServerStream pipe){
      while(!exiting){
        bool retry=false;
        try{
          await pipe.WaitForConnectionAsync().ConfigureAwait(false);
          using(var deadline=new System.Threading.Timer(_=>{
            try{if(pipe.IsConnected)pipe.Disconnect();}catch(Exception){}
          },null,5000,System.Threading.Timeout.Infinite)){
            var size=BitConverter.ToInt32(await ReadBytes(pipe,4).ConfigureAwait(false),0);
            var payload=await ReadBytes(pipe,size).ConfigureAwait(false);
            var paths=LocalArgs(Utf8.GetString(payload).Split('\n'));
            RunOnUi(()=>ReceiveLaunch(paths));
            await pipe.WriteAsync(new byte[]{1},0,1).ConfigureAwait(false);
            pipe.WaitForPipeDrain();
          }
        }catch(ObjectDisposedException){return;}
        catch(Exception){
          if(exiting)return;
          retry=true;
        }finally{
          try{if(pipe.IsConnected)pipe.Disconnect();}catch(Exception){}
        }
        if(retry)await Task.Delay(80).ConfigureAwait(false);
      }
    }
  }
}
