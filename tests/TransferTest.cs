using System;
using System.IO;
using System.Net;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Threading;
using System.Threading.Tasks;
using System.Linq;
using System.Security.Cryptography;
using System.Diagnostics;
using System.Web.Script.Serialization;
using System.Collections.Generic;

namespace SuperSlime {
  // Exercises exactly the same downloader as the WinForms host. No user
  // network settings, test service, credentials or remote fixtures are needed.
  sealed class TransferTest {
    const int Chunk=1024*1024;
    static void Check(bool ok,string reason) {
      if(!ok)throw new Exception(reason);
    }
    sealed class Stall:MemoryStream {
      public override async Task<int> ReadAsync(byte[] data,int pos,int len,CancellationToken token) {
        await Task.Delay(30000,token);
        return 0;
      }
    }
    sealed class Reply:HttpMessageHandler {
      public byte[] Content;
      public long Offset;
      public int Count;
      public string Mode,Name;
      protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request,CancellationToken token){
        Count++;
        Check(request.Method==HttpMethod.Get && request.RequestUri.AbsoluteUri=="https://nodejs.org/dist/v"+RuntimeCache.Version+"/"+Name,"意外的请求地址");
        Check(request.Headers.AcceptEncoding.Single().Value=="identity","期望原始字节");
        var range=request.Headers.Range;
        if(Offset==0)Check(range==null,"没有可续传的完整片段");
        else Check(range!=null&&range.Unit=="bytes"&&range.Ranges.Single().From==Offset&&!range.Ranges.Single().To.HasValue,"续传位置");
        int start=Mode=="ignore"?0:(int)Offset;
        int n=Content.Length-start;
        HttpContent body;
        if(Mode=="stall")body=new StreamContent(new Stall());
        else if(Mode=="corrupt"){
          var bytes=Content.Skip(start).Take(Chunk).ToArray();
          bytes[100]^=1;
          body=new StreamContent(new MemoryStream(bytes));
        }else body=new ByteArrayContent(Content,start,n);
        var response=new HttpResponseMessage(start==0? HttpStatusCode.OK:HttpStatusCode.PartialContent){Content=body};
        if(start>0)body.Headers.ContentRange=new ContentRangeHeaderValue(start+(Mode=="badRange"?1:0),Content.Length-1,Content.Length);
        body.Headers.ContentLength=Mode=="short"?n-1:n;
        if(Mode=="encoding")body.Headers.ContentEncoding.Add("gzip");
        if(Mode=="error")response.StatusCode=HttpStatusCode.ServiceUnavailable;
        return Task.FromResult(response);
      }
    }
    string Root,Format,Parts,Hash;
    byte[] Data;
    async Task Run(string mode,int offset,Type error=null,int calls=1){
      string path=Path.Combine(Root,Guid.NewGuid().ToString("N")+".partial");
      var reply=new Reply{Content=Data,Offset=offset,Mode=mode,Name=Name+"."+Format};
      var watch=Stopwatch.StartNew();
      Exception failed=null;
      double last=0;
      using(var owner=new CancellationTokenSource())
      using(var client=new HttpClient(reply)){
        try{
          await RuntimeCache.FetchBlocks(client,path,Format,Data.Length,v=>{
            last=v;
            if(mode=="cancel"&&v*Data.Length/.88>2.4*Chunk)owner.Cancel();
          },owner.Token,TimeSpan.FromMilliseconds(mode=="stall"?120:10000));
          Check(last>=.87999&&last<=.88001,"未到达校验阶段");
          using(var file=File.OpenRead(path))
          using(var sha=SHA256.Create())
            Check(BitConverter.ToString(sha.ComputeHash(file)).Replace("-","").ToLowerInvariant()==Hash,"续传后完整归档");
        }catch(Exception e){failed=e;}
        finally{if(File.Exists(path))File.Delete(path);}
      }
      if(error==null&&failed!=null)throw failed;
      if(error!=null)Check(failed!=null&&error.IsInstanceOfType(failed),mode+" 非预期结果 "+failed);
      Check(reply.Count==calls,mode+" 请求数");
      if(mode=="stall")Check(watch.ElapsedMilliseconds<5000,"无数据超时");
      Console.WriteLine(Format+"  "+mode+"  请求次数 "+calls+"  起点 "+offset);
    }
    string Name;
    async Task Test(string root,string archives,Dictionary<string,string> manifest,string format){
      Root=Path.Combine(root,"续传 试验 "+format);
      Directory.CreateDirectory(Root);
      Name=manifest["name"];Hash=manifest[format];Format=format;
      Parts=Path.Combine(Root,"parts-"+Hash);
      Data=File.ReadAllBytes(Path.Combine(archives,Name+"."+format));
      await Run("cancel",0,typeof(OperationCanceledException));
      Check(Directory.GetFiles(Parts).Length==2,"中止后只保留完整片段");
      int at=2*Chunk;
      await Run("badRange",at,typeof(InvalidDataException));
      await Run("short",at,typeof(InvalidDataException));
      await Run("encoding",at,typeof(InvalidDataException));
      await Run("error",at,typeof(HttpRequestException));
      await Run("corrupt",at,typeof(InvalidDataException));
      await Run("stall",at,typeof(OperationCanceledException));
      Check(Directory.GetFiles(Parts).Length==2,"异常后不能损坏可用片段");
      await Run("resume",at);
      await Run("offline",0,null,0);
      // Create an invalid checkpoint and another file whose name is unknown.
      string invalid=Path.Combine(Parts,manifest[format+"Blocks"].Split(',')[1]+".part");
      string unknown=Path.Combine(Parts,"用户 自存.txt");
      File.WriteAllText(invalid,"invalid-test");
      File.WriteAllText(unknown,"skipped");
      await Run("ignore",Chunk);
      RuntimeCache.ClearBlocks(Root,Format);
      Check(File.ReadAllText(unknown)=="skipped"&&File.ReadAllText(invalid)=="invalid-test","保留未知或已变更文件");
      File.Delete(unknown);File.Delete(invalid);
      Check(!Directory.EnumerateFileSystemEntries(Parts).Any(),"清理完整片段");
      Directory.Delete(Parts,false);Directory.Delete(Root,false);
    }
    public static int Main(string[] args) {
      string work=Path.Combine(Path.GetFullPath(args[0]),"断点 验证-"+Guid.NewGuid().ToString("N"));
      try{
        var spec=new JavaScriptSerializer().Deserialize<Dictionary<string,string>>(File.ReadAllText(args[1]));
        foreach(var f in new[]{"7z","zip"})new TransferTest().Test(work,args[2],spec,f).GetAwaiter().GetResult();
        Directory.Delete(work,false);
        Console.WriteLine("两种格式的续传、完整性、超时及本地文件保留检查均通过");
        return 0;
      }catch(Exception error){Console.Error.WriteLine(error);return 1;}
    }
  }
}
