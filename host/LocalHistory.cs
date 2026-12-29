using System;
using System.IO;
using System.Collections.Generic;
using Map = System.Collections.Generic.Dictionary<string,object>;

namespace SuperSlime {
  sealed partial class Desktop {
    // Only the service's compact summary is persisted between launches. Limit
    // fields defensively when reading older profiles. No text, logs or inputs.
    object[] LoadHistory(){
      var file=Path.Combine(data,"history.json");
      var result=new List<object>();
      try{
        if(!File.Exists(file)||new FileInfo(file).Length>4*1024*1024)return result.ToArray();
        var tasks=json.Deserialize<object[]>(File.ReadAllText(file,Utf8));
        foreach(var item in tasks??new object[0]){
          var task=item as Map;
          if(task==null)continue;
          Guid guid;
          if(!Guid.TryParseExact(Str(task,"id"),"D",out guid))continue;
          string status=Str(task,"status");
          if(status!="done"&&status!="error"&&status!="cancelled")continue;
          var row=new Map{
            {"id",guid.ToString("D")},{"status",status},{"retryable",false},
            {"name",Str(task,"name")},{"toolId",Str(task,"toolId")},
            {"logs",new object[0]},{"message",""}
          };
          if(status=="error")row["error"]="本次任务未成功，重新运行可查看详情";
          string folder=Str(task,"folder");
          if(SafeLocal(folder))row["folder"]=folder;
          foreach(string k in new[]{"created","started","ended","progress","inputCount"}){
            object v;
            if(task.TryGetValue(k,out v)&&(v is int||v is long||v is double||v is decimal))row[k]=v;
          }
          if(!row.ContainsKey("created"))continue;
          result.Add(row);
          if(result.Count>=60)break;
        }
      }catch(Exception){Log("无法读取部分历史任务，仍可使用本地工具。");}
      return result.ToArray();
    }
  }
}
