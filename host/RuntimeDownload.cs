using System;
using System.IO;
using System.Net;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Threading;
using System.Threading.Tasks;

namespace SuperSlime {
  static partial class RuntimeCache {
    const int BlockSize=1024*1024;
    static string PartsFolder(string root,string format) {
      return Path.Combine(root,"parts-"+Spec[format]);
    }
    static string PartName(string path,string hash) {
      return Path.Combine(path,hash+".part");
    }
    static bool Verified(byte[] data,int count,string hash) {
      using(var content=new MemoryStream(data,0,count,false))return Hash(content)==hash;
    }
    static bool LoadBlock(string path,string hash,byte[] data,int count) {
      string file=PartName(path,hash);
      if(!SafeFile(file))return false;
      try {
        using(var input=new FileStream(file,FileMode.Open,FileAccess.Read,FileShare.Read)){
          if(input.Length!=count)return false;
          for(int pos=0;pos<count;){
            int read=input.Read(data,pos,count-pos);
            if(read==0)return false;
            pos+=read;
          }
        }
        return Verified(data,count,hash);
      }catch(IOException){return false;}
    }
    // Write only after verification. A partial block or an interrupted write
    // can never be used as the source of a future Range request.
    static void SaveBlock(string path,string hash,byte[] data,int count){
      string file=PartName(path,hash);
      if(File.Exists(file))return;
      string stage=Path.Combine(path,Guid.NewGuid().ToString("N")+".tmp");
      try{
        using(var output=new FileStream(stage,FileMode.CreateNew,FileAccess.Write,FileShare.None)){
          output.Write(data,0,count);
        }
        try{File.Move(stage,file);}catch(IOException){if(!File.Exists(file))throw;}
      }finally{
        try{if(File.Exists(stage))File.Delete(stage);}catch(IOException){}
      }
    }
    // Only remove matching checkpoints for this exact release. Unknown,
    // modified, and linked files in these folders are left alone.
    internal static void ClearBlocks(string root,string format) {
      try{
        string folder=PartsFolder(root,format);
        if(!Directory.Exists(folder))return;
        Folder(folder);
        long remaining=Int64.Parse(Spec[format+"Size"]);
        var data=new byte[BlockSize];
        foreach(string hash in Spec[format+"Blocks"].Split(',')){
          int count=(int)Math.Min(remaining,BlockSize);
          if(LoadBlock(folder,hash,data,count))File.Delete(PartName(folder,hash));
          remaining-=count;
        }
        Directory.Delete(folder,false);
      }catch(IOException){}catch(UnauthorizedAccessException){}
    }
    static async Task Download(string dest,string format,long expected,Action<double> progress,CancellationToken token){
      using(var handler=new HttpClientHandler{AllowAutoRedirect=false,UseCookies=false,UseDefaultCredentials=false})
      using(var client=new HttpClient(handler){Timeout=TimeSpan.FromSeconds(90)})
        await FetchBlocks(client,dest,format,expected,progress,token,TimeSpan.FromSeconds(90));
    }
    // HttpClient.Timeout covers response headers in ResponseHeadersRead mode.
    // Apply the idle deadline to each body read separately.
    static async Task<int> ReadTimed(Stream source,byte[] buffer,int offset,int count,CancellationTokenSource deadline,TimeSpan idle){
      deadline.CancelAfter(idle);
      try{
        int n=await source.ReadAsync(buffer,offset,count,deadline.Token);
        deadline.Token.ThrowIfCancellationRequested();
        return n;
      }finally{deadline.CancelAfter(Timeout.Infinite);}
    }
    internal static async Task FetchBlocks(HttpClient client,string dest,string format,long expected,Action<double> progress,CancellationToken token,TimeSpan idle){
      string[] hashes=Spec[format+"Blocks"].Split(',');
      if(expected!=Int64.Parse(Spec[format+"Size"])||hashes.Length!=(expected+BlockSize-1)/BlockSize)
        throw new InvalidDataException("运行环境校验表不完整");
      token.ThrowIfCancellationRequested();
      string folder=PartsFolder(Path.GetDirectoryName(dest),format);
      Folder(folder);
      byte[] data=new byte[BlockSize];
      using(var target=new FileStream(dest,FileMode.CreateNew,FileAccess.Write,FileShare.None,65536,true)){
        long total=0;
        int index=0;
        for(;index<hashes.Length;index++){
          int count=(int)Math.Min(expected-total,BlockSize);
          if(!LoadBlock(folder,hashes[index],data,count))break;
          await target.WriteAsync(data,0,count,token);
          total+=count;
          progress(.88*total/expected);
          token.ThrowIfCancellationRequested();
        }
        if(total==expected)return;
        using(var request=new HttpRequestMessage(HttpMethod.Get,Source(format))){
          request.Headers.AcceptEncoding.Add(new StringWithQualityHeaderValue("identity"));
          if(total>0)request.Headers.Range=new RangeHeaderValue(total,null);
          using(var response=await client.SendAsync(request,HttpCompletionOption.ResponseHeadersRead,token)){
            var headers=response.Content.Headers;
            foreach(var encoding in headers.ContentEncoding)
              if(!String.Equals(encoding,"identity",StringComparison.OrdinalIgnoreCase))throw new InvalidDataException("运行环境编码不匹配");
            if(response.StatusCode==HttpStatusCode.PartialContent){
              var range=headers.ContentRange;
              if(total==0||range==null||range.Unit!="bytes"||range.From!=total||range.To!=expected-1||range.Length!=expected)
                throw new InvalidDataException("运行环境续传位置不匹配");
            }else if(response.StatusCode==HttpStatusCode.OK){
              // The server ignored Range. Only reset the new, private staging file.
              if(headers.ContentRange!=null)throw new InvalidDataException("运行环境长度声明不匹配");
              if(total>0){target.SetLength(0);target.Position=0;index=0;total=0;progress(0);}
            }else throw new HttpRequestException("服务暂时不可用");
            if(headers.ContentLength.HasValue&&headers.ContentLength.Value!=expected-total)
              throw new InvalidDataException("运行环境大小与清单不符");
            using(var stream=await response.Content.ReadAsStreamAsync())
            using(var deadline=CancellationTokenSource.CreateLinkedTokenSource(token))
            using(deadline.Token.Register(()=>stream.Dispose())){
              long last=total;
              for(;index<hashes.Length;index++){
                int count=(int)Math.Min(BlockSize,expected-total);
                int position=0;
                while(position<count){
                  int n=await ReadTimed(stream,data,position,Math.Min(65536,count-position),deadline,idle);
                  if(n==0)throw new InvalidDataException("运行环境下载不完整");
                  position+=n;
                  if(total+position-last>=131072){
                    last=total+position;
                    progress(.88*last/expected);
                    token.ThrowIfCancellationRequested();
                  }
                }
                if(!Verified(data,count,hashes[index]))throw new InvalidDataException("运行环境分块校验失败，未启用");
                SaveBlock(folder,hashes[index],data,count);
                await target.WriteAsync(data,0,count,token);
                total+=count;
              }
              if(await ReadTimed(stream,data,0,1,deadline,idle)!=0)
                throw new InvalidDataException("运行环境下载超出清单大小");
              token.ThrowIfCancellationRequested();
              progress(.88);
            }
          }
        }
      }
    }
  }
}
