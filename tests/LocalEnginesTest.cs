using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Reflection;
using System.Runtime.Serialization;
using System.Text;
using System.Web.Script.Serialization;
using Map = System.Collections.Generic.Dictionary<string,object>;

namespace SuperSlime {
  // Link the actual host and exercise its pre-runtime dispatcher without
  // constructing a window, WebView profile, tray icon or processing service.
  sealed partial class Desktop {
    internal static int TestCatalog(string home,string data) {
      var app=(Desktop)FormatterServices.GetUninitializedObject(typeof(Desktop));
      GC.SuppressFinalize(app);
      var serializer=new JavaScriptSerializer {MaxJsonLength=4*1024*1024};
      foreach(var field in new Map{{"home",home},{"data",data},{"json",serializer}})
        typeof(Desktop).GetField(field.Key,BindingFlags.Instance|BindingFlags.NonPublic).SetValue(app,field.Value);
      app.OpenCatalog();
      string input;
      while((input=Console.ReadLine())!=null) {
        var request=serializer.Deserialize<Map>(input);
        object result=null;
        string error=null;
        bool handled;
        var elapsed=Stopwatch.StartNew();
        try {
          handled=app.CatalogCall(Str(request,"method"),(Map)request["params"],out result);
        } catch(IOException e){handled=true;error=e.Message;}
        if(!handled||app.input!=null||app.service!=null||app.runtimeStop!=null||app.startPending!=null)
          throw new InvalidOperationException("Dispatcher fell through to runtime preparation");
        Console.WriteLine(serializer.Serialize(new {result,error,ms=elapsed.Elapsed.TotalMilliseconds}));
      }
      return 0;
    }
  }

  static class LocalEnginesTest {
    public static int Main(string[] args) {
      if(args.Length!=2) {
        // The test installs copies as local sample CLIs. Even an attempt to
        // read their versions by launching them leaves evidence in the fixture.
        string marker=Environment.GetEnvironmentVariable("SUPER_SLIME_LOCAL_TEST_LAUNCHED");
        if(!String.IsNullOrEmpty(marker))File.WriteAllText(marker,"unexpected CLI invocation");
        return 1;
      }
      Console.InputEncoding=new UTF8Encoding(false);
      Console.OutputEncoding=new UTF8Encoding(false);
      return Desktop.TestCatalog(args[0],args[1]);
    }
  }
}
