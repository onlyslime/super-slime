using System;
using System.Collections;
using System.Collections.Generic;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Web.Script.Serialization;
using Map = System.Collections.Generic.Dictionary<string,object>;

namespace SuperSlime {
  sealed partial class Desktop {
    // No service, executable launch, package download or recursive folder tally.
    // The inventory and caches live for one explicit request, never for boot.
    object LocalEngines() {
      return new LocalEngineScan(this).Inspect();
    }

    object LocalEnginePath(Map p) {
      var scan=new LocalEngineScan(this);
      var paths=scan.WithPath(p);
      SaveCatalogOptions(new Map{{"paths",paths}},true);
      return LocalEngines();
    }

    sealed class LocalEngineScan {
      readonly Desktop owner;
      readonly Map files,custom;
      readonly Dictionary<string,bool> folders=new Dictionary<string,bool>(StringComparer.OrdinalIgnoreCase);
      readonly List<string> search=new List<string>();

      internal LocalEngineScan(Desktop app) {
        owner=app;
        object value;
        if(!app.shellConfig.TryGetValue("localEngineFiles",out value)||(files=value as Map)==null)
          throw new IOException("缺少本机组件清单，请重新解压当前版本");
        custom=app.settingsBeforeStart.TryGetValue("paths",out value)&&value is Map?(Map)value:new Map();
      }

      // Query the DOS-device mapping before any filesystem request. A drive
      // letter can name a disconnected network share or a SUBST redirect.
      [DllImport("kernel32.dll",CharSet=CharSet.Unicode,ExactSpelling=true)]
      static extern uint QueryDosDeviceW(string drive,StringBuilder target,int length);

      [StructLayout(LayoutKind.Sequential)]
      struct Metadata {
        public uint Attributes,CreatedLo,CreatedHi,AccessedLo,AccessedHi,WrittenLo,WrittenHi,SizeHi,SizeLo;
      }

      [DllImport("kernel32.dll",CharSet=CharSet.Unicode,ExactSpelling=true)]
      static extern bool GetFileAttributesExW(string file,int level,out Metadata info);

      static bool LocalVolume(string drive) {
        var device=new StringBuilder(1024);
        if(QueryDosDeviceW(drive,device,device.Capacity)==0)return false;
        const string prefix=@"\Device\HarddiskVolume";
        string name=device.ToString();
        if(!name.StartsWith(prefix,StringComparison.OrdinalIgnoreCase)||name.Length==prefix.Length)return false;
        for(int i=prefix.Length;i<name.Length;i++)if(name[i]<'0'||name[i]>'9')return false;
        return true;
      }

      static readonly char[] Invalid=Path.GetInvalidFileNameChars();
      static string Normal(string raw) {
        if(String.IsNullOrEmpty(raw)||raw.Length<3||raw.Length>=260)return "";
        string path=raw.Replace('/','\\');
        char drive=Char.ToUpperInvariant(path[0]);
        if(drive<'A'||drive>'Z'||path[1]!=':'||path[2]!='\\')return "";
        return drive+path.Substring(1);
      }

      static bool InspectEntry(string path,bool directory,out long bytes) {
        bytes=0;
        Metadata info;
        // Reparse points, offline files and both cloud recall attributes.
        const uint avoid=0x400|0x1000|0x40000|0x400000;
        if(!GetFileAttributesExW(path,0,out info)||(info.Attributes&avoid)!=0 ||
           ((info.Attributes&0x10)!=0)!=directory)return false;
        bytes=((long)info.SizeHi<<32)|info.SizeLo;
        return directory||bytes>0;
      }

      // Check each ancestor first. Looking only at the final file would follow
      // junctions in PATH or in a hand-picked directory before seeing its flags.
      long Length(string path) {
        path=Normal(path);
        if(path=="")return 0;
        string prefix=path.Substring(0,2);
        bool ok;
        if(!folders.TryGetValue(prefix,out ok))folders[prefix]=ok=LocalVolume(prefix);
        if(!ok)return 0;
        long size;
        foreach(string part in path.Substring(3).Split('\\')) {
          if(part==""||part.EndsWith(".",StringComparison.Ordinal)||part.EndsWith(" ",StringComparison.Ordinal)||
             part.IndexOfAny(Invalid)>=0)return 0;
          prefix+="\\"+part;
          if(prefix.Length==path.Length)return InspectEntry(prefix,false,out size)?size:0;
          if(!folders.TryGetValue(prefix,out ok))folders[prefix]=ok=InspectEntry(prefix,true,out size);
          if(!ok)return 0;
        }
        return 0;
      }

      void AddDirectory(string value,string subfolder) {
        string root=Normal(value);
        if(root=="")return;
        string path=root.TrimEnd('\\')+subfolder;
        if(String.Equals(path,Normal(owner.home).TrimEnd('\\'),StringComparison.OrdinalIgnoreCase)||
           String.Equals(path,Normal(Environment.CurrentDirectory).TrimEnd('\\'),StringComparison.OrdinalIgnoreCase))return;
        if(!search.Exists(p=>String.Equals(p,path,StringComparison.OrdinalIgnoreCase)))search.Add(path);
      }

      void SearchPath() {
        foreach(string part in (Environment.GetEnvironmentVariable("PATH")??"").Split(';'))
          AddDirectory(part.Trim().Trim('"'),"");
        string program=Environment.GetEnvironmentVariable("ProgramFiles")??@"C:\Program Files";
        string local=Environment.GetEnvironmentVariable("LOCALAPPDATA");
        AddDirectory(program,@"\Tesseract-OCR");
        AddDirectory(program,@"\Pandoc");
        AddDirectory(local,@"\Pandoc");
        AddDirectory(local,@"\Microsoft\WinGet\Links");
      }

      static string Name(string path) {
        return path.Substring(path.LastIndexOf('\\')+1);
      }

      static bool Expected(Map spec,string file) {
        string name=Name(file);
        return Flag(spec,"model")
          ? name.Length>4&&name.EndsWith(".bin",StringComparison.OrdinalIgnoreCase)
          : String.Equals(name,Str(spec,"exe"),StringComparison.OrdinalIgnoreCase);
      }

      internal Map WithPath(Map input) {
        string id=Str(input,"id");
        object raw;
        Map spec;
        if(!files.TryGetValue(id,out raw)||(spec=raw as Map)==null||Str(spec,"exe")==""||
           !input.TryGetValue("path",out raw)||!(raw is string))throw new IOException("请选择可配置的本机组件");
        var next=new Map(custom);
        if((string)raw=="")next.Remove(id);
        else {
          string path=Normal((string)raw);
          if(path==""||!Expected(spec,path)||Length(path)==0)
            throw new IOException("请选择本地 "+(Flag(spec,"model")?"GGML .bin 模型":Str(spec,"exe"))+"，不支持网络位置或链接");
          next[id]=path;
        }
        return next;
      }

      string Installed(string root,string id) {
        string marker=root+@"\super-slime-component.json";
        long length=Length(marker);
        if(length==0||length>65536)return "";
        try {
          var json=new JavaScriptSerializer { MaxJsonLength=65536,RecursionLimit=12 };
          string text;
          using(var stream=File.OpenRead(marker))
          using(var reader=new BinaryReader(stream))text=Utf8.GetString(reader.ReadBytes((int)length));
          var info=json.Deserialize<Map>(text.TrimStart('\ufeff'));
          if(info!=null&&Str(info,"owner")=="super-slime"&&Str(info,"id")==id){
            string version=Str(info,"version");
            if(version.Length<=128)return version;
          }
        }catch(IOException){}catch(UnauthorizedAccessException){}catch(ArgumentException){}catch(InvalidOperationException){}
        return "";
      }

      static void Found(Map item,string path,string source,long size) {
        item["path"]=path;
        item["source"]=source;
        item["size"]=size;
      }

      void Probe(Map item,Map spec) {
        string id=Str(item,"id"), package=Str(item,"packageId"), exe=Str(spec,"exe");
        string root=owner.data.TrimEnd('\\','/')+@"\engines\"+package;
        string managed=Normal(root+"\\"+Str(spec,"entry"));
        long installed=Length(managed);
        string version=installed>0?Installed(root,package):"";
        if(version!=""){
          item["managed"]=true;
          item["packageVersion"]=version;
          item["hasUpdate"]=version!=Str(item,"available");
        }
        string chosen=Str(custom,id);
        if(exe!=""&&chosen!=""){
          string candidate=Normal(chosen);
          long size=Expected(spec,candidate)?Length(candidate):0;
          if(size==0)item["error"]="指定的本机文件不存在或无法直接读取，请重新选择";
          else {
            Found(item,candidate,"custom",size);
            if(Flag(spec,"model"))item["version"]=Name(candidate);
          }
          return;
        }
        if(version!=""){
          Found(item,managed,"managed",installed);
          item["version"]=version;
          return;
        }
        if(exe==""||Flag(spec,"model"))return;

        string other=id=="ffprobe"?"ffmpeg":id=="ffmpeg"?"ffprobe":"";
        if(other!=""){
          string peer=Normal(Str(custom,other));
          if(peer!=""&&Name(peer).Equals(other+".exe",StringComparison.OrdinalIgnoreCase)){
            string pair=peer.Substring(0,peer.LastIndexOf('\\')+1)+exe;
            long size=Length(pair);
            if(size>0){Found(item,pair,"system",size);return;}
          }
        }
        foreach(string dir in search) {
          string candidate=dir+"\\"+exe;
          long size=Length(candidate);
          if(size>0){Found(item,candidate,"system",size);return;}
        }
      }

      internal List<Map> Inspect() {
        SearchPath();
        var result=new List<Map>();
        foreach(Map meta in (IEnumerable)owner.shellConfig["engines"]){
          var item=new Map(meta);
          item["localCheck"]=true;
          object raw;
          if(files.TryGetValue(Str(item,"id"),out raw)&&raw is Map)Probe(item,(Map)raw);
          else item["error"]="本机组件清单缺少该项";
          result.Add(item);
        }
        return result;
      }
    }
  }
}
