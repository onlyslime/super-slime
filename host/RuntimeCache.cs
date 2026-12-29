using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Net.Http;
using System.Reflection;
using System.Security.Cryptography;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;

namespace SuperSlime {
  // The local installer verifies the archive and both members against the embedded manifest.
  static partial class RuntimeCache {
    static readonly Dictionary<string,string> Spec = Load();
    static readonly string Archive = Spec["name"];
    static readonly string Tar = Path.Combine(Environment.SystemDirectory, "tar.exe");
    static readonly string[] Members = new string[] {"LICENSE","node.exe"};
    public static string Version { get { return Archive.Split('-')[1].Substring(1); } }
    static string Source(string format) { return "https://nodejs.org/dist/v"+Version+"/"+Archive+"."+format; }
    static Dictionary<string,string> Load() {
      using(var s = Assembly.GetExecutingAssembly().GetManifestResourceStream("runtime.json"))
      using(var r = new StreamReader(s))
        return new JavaScriptSerializer().Deserialize<Dictionary<string,string>>(r.ReadToEnd());
    }
    static string Hash(Stream stream) {
      using(var sha = SHA256.Create()) return BitConverter.ToString(sha.ComputeHash(stream)).Replace("-","").ToLowerInvariant();
    }
    static bool SafeFile(string file) {
      return File.Exists(file) && (File.GetAttributes(file) & FileAttributes.ReparsePoint) == 0;
    }
    static void Folder(string path) {
      Directory.CreateDirectory(path);
      if((File.GetAttributes(path) & FileAttributes.ReparsePoint)!=0) throw new IOException("运行环境缓存目录不能是链接");
    }
    static bool Match(string path,string name) {
      var file=Path.Combine(path,name);
      if(!SafeFile(file))return false;
      using(var s=File.OpenRead(file)) return Hash(s)==Spec[name];
    }
    // Discovery is only a hint for the settings screen. Before executing the
    // cached binary, check both published hashes with Installed() on a worker.
    public static string Candidate(string data) {
      var root=Path.Combine(data,"runtime",Archive);
      try {
        if(!Directory.Exists(root))return null;
        if((File.GetAttributes(Path.Combine(data,"runtime")) & FileAttributes.ReparsePoint)!=0||
           (File.GetAttributes(root) & FileAttributes.ReparsePoint)!=0)return null;
        foreach(string file in Members)if(!SafeFile(Path.Combine(root,file)))return null;
        return Path.Combine(root,"node.exe");
      }catch(IOException){return null;}
       catch(UnauthorizedAccessException){return null;}
    }
    public static string Installed(string data) {
      var root=Path.Combine(data,"runtime",Archive);
      if(!Directory.Exists(root))return null;
      try {
        Folder(Path.Combine(data,"runtime"));
        Folder(root);
        foreach(string file in Members) if(!Match(root,file))return null;
        return Path.Combine(root,"node.exe");
      } catch(IOException) { return null; }
    }
    static bool SevenZipSupported() {
      if(!File.Exists(Tar))return false;
      var info = new ProcessStartInfo(Tar,"--version") { UseShellExecute=false, CreateNoWindow=true, RedirectStandardOutput=true };
      try {
        using(var version=Process.Start(info)){
          string text=version.StandardOutput.ReadToEnd();
          version.WaitForExit();
          return version.ExitCode==0 && text.IndexOf("liblzma",StringComparison.OrdinalIgnoreCase)>=0;
        }
      } catch (System.ComponentModel.Win32Exception) {return false;}
    }
    // Stream only a named member of the pinned upstream archive. The extractor never
    // writes paths from the archive. Both formats use the exact same staging checks.
    static async Task ExtractMember(string path,ZipArchive reader,string name,Stream target,CancellationToken token) {
      if(reader!=null) {
        var part=reader.GetEntry(Archive+"/"+name);
        if(part==null||part.Length>110*1024*1024)throw new InvalidDataException("运行环境内容不完整");
        using(var content=part.Open())await content.CopyToAsync(target,65536,token);
        return;
      }
      var args="-xOf \""+path+"\" "+Archive+"/"+name;
      var info=new ProcessStartInfo(Tar,args) { UseShellExecute=false, CreateNoWindow=true, RedirectStandardOutput=true };
      using(var extract=Process.Start(info)){
        try{
          using(var stream=extract.StandardOutput.BaseStream)
            await stream.CopyToAsync(target,65536,token);
        }finally{
          // Closing the read end also stops extraction on cancellation.
          extract.WaitForExit();
        }
        token.ThrowIfCancellationRequested();
        if(extract.ExitCode!=0)throw new IOException("运行环境解压失败。请在组件目录中放入官方 ZIP 文件。");
      }
    }
    public static async Task<string> Acquire(string data,string folder,Action<double,long> report,CancellationToken token) {
      var root=Path.Combine(data,"runtime");
      Folder(root);
      var dest=Path.Combine(root,Archive);
      Folder(dest);
      var unique=Guid.NewGuid().ToString("N");
      var temp=Path.Combine(root,unique+".partial");
      string localZip=String.IsNullOrEmpty(folder)?"":Path.Combine(folder,Archive+".zip");
      string localSeven=String.IsNullOrEmpty(folder)?"":Path.Combine(folder,Archive+".7z");
      bool compact=(SafeFile(localSeven)||!SafeFile(localZip))&&SevenZipSupported();
      string format=compact?"7z":"zip";
      long expected=Int64.Parse(Spec[format+"Size"]);
      string zip=compact?localSeven:localZip;
      bool local=SafeFile(zip);
      Action<double> progress=value=>report(value,local?0:expected);
      try{
        token.ThrowIfCancellationRequested();
        if(!local){
          try{await Download(temp,format,expected,progress,token);}
          catch(InvalidDataException){token.ThrowIfCancellationRequested();throw;}
          catch(Exception){
            token.ThrowIfCancellationRequested();
            throw new IOException("暂时无法获取本机运行环境。请检查网络后重试，已校验的片段会保留。");
          }
          zip=temp;
        }
        progress(.89);
        using(var archive=new FileStream(zip,FileMode.Open,FileAccess.Read,FileShare.Read)){
          if(archive.Length!=expected||Hash(archive)!=Spec[format])throw new InvalidDataException("运行环境压缩包校验失败，未启用");
          token.ThrowIfCancellationRequested();
          archive.Position=0;
          using(var reader=compact?null:new ZipArchive(archive,ZipArchiveMode.Read)){
            foreach(var name in Members){
              if(Match(dest,name))continue;
              var target=Path.Combine(dest,name);
              var staged=Path.Combine(dest,name+"."+unique+".part");
              try{
                using(var file=new FileStream(staged,FileMode.CreateNew,FileAccess.Write,FileShare.None,65536,true))
                  await ExtractMember(zip,reader,name,file,token);
                if(!Match(dest,Path.GetFileName(staged),name))throw new InvalidDataException("运行环境文件校验失败，未启用");
                token.ThrowIfCancellationRequested();
                if(File.Exists(target)){
                  if(Match(dest,name))continue;
                  throw new IOException("运行环境缓存已有不匹配文件。请保留原件，改用新的解压目录。");
                }
                try{File.Move(staged,target);}catch(IOException){if(!Match(dest,name))throw;}
                progress(name=="LICENSE" ? .92 : 1);
              }finally{try{if(File.Exists(staged))File.Delete(staged);}catch(IOException){}}
            }
          }
        }
        ClearBlocks(root,"7z");
        ClearBlocks(root,"zip");
        return Path.Combine(dest,"node.exe");
      }finally{try{if(!local&&File.Exists(temp))File.Delete(temp);}catch(IOException){}}
    }
    static bool Match(string path,string filename,string specName) {
      using(var s=File.OpenRead(Path.Combine(path,filename)))return Hash(s)==Spec[specName];
    }
  }
}
