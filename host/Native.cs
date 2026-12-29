using System;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Windows.Forms;

namespace SuperSlime {
  static class Native {
    [DllImport("user32.dll")] public static extern bool ReleaseCapture();
    [DllImport("user32.dll")] public static extern IntPtr SendMessage(IntPtr window, int msg, int wParam, int lParam);
    [DllImport("user32.dll")] public static extern bool RegisterHotKey(IntPtr window, int id, uint modifiers, uint key);
    [DllImport("user32.dll")] public static extern bool UnregisterHotKey(IntPtr window, int id);
    [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr window);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern IntPtr CreateJobObject(IntPtr attr, string name);
    [DllImport("kernel32.dll")] static extern bool SetInformationJobObject(IntPtr job, int info, IntPtr data, uint length);
    [DllImport("kernel32.dll")] static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);
    [DllImport("kernel32.dll")] public static extern bool CloseHandle(IntPtr handle);
    [DllImport("dwmapi.dll")] public static extern int DwmSetWindowAttribute(IntPtr handle, int attr, ref int value, int length);

    // JOBOBJECT_EXTENDED_LIMIT_INFORMATION, Windows x64. A host crash also reaps worker descendants.
    public static IntPtr AttachToJob(Process proc) {
      IntPtr job = CreateJobObject(IntPtr.Zero, null);
      if (job == IntPtr.Zero) return job;
      byte[] limits = new byte[144];
      Buffer.BlockCopy(BitConverter.GetBytes(0x2000), 0, limits, 16, 4);
      IntPtr ptr = Marshal.AllocHGlobal(limits.Length);
      try {
        Marshal.Copy(limits, 0, ptr, limits.Length);
        if (SetInformationJobObject(job, 9, ptr, (uint)limits.Length) && AssignProcessToJobObject(job, proc.Handle)) return job;
        CloseHandle(job);
        return IntPtr.Zero;
      } finally { Marshal.FreeHGlobal(ptr); }
    }

    [ComImport, Guid("DC1C5A9C-E88A-4DDE-A5A1-60F82A20AEF7")] class OpenDialog {}
    [ComImport, Guid("43826D1E-E718-42EE-BC55-A1E261C37BFE"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IShellItem {
      void BindToHandler(); void GetParent();
      void GetDisplayName(uint type, [MarshalAs(UnmanagedType.LPWStr)] out string name);
    }
    [ComImport, Guid("42f85136-db7e-439c-85f1-e4075d135fc8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IFileDialog {
      [PreserveSig] int Show(IntPtr parent);
      void SetFileTypes(); void SetFileTypeIndex(); void GetFileTypeIndex(); void Advise(); void Unadvise();
      void SetOptions(uint options); void GetOptions(out uint options); void SetDefaultFolder(); void SetFolder();
      void GetFolder(); void GetCurrentSelection(); void SetFileName(); void GetFileName();
      void SetTitle([MarshalAs(UnmanagedType.LPWStr)] string title);
      void SetOkButtonLabel(); void SetFileNameLabel(); void GetResult(out IShellItem item);
    }
    public static string PickFolder(IntPtr owner) {
      IFileDialog dialog = (IFileDialog)new OpenDialog();
      IShellItem item = null;
      try {
        uint flags;
        dialog.GetOptions(out flags);
        dialog.SetOptions(flags | 0x20 | 0x40 | 0x800 | 0x02000000);
        dialog.SetTitle("选择文件夹");
        if (dialog.Show(owner) != 0) return null;
        dialog.GetResult(out item);
        string path;
        item.GetDisplayName(0x80058000, out path);
        return path;
      } finally {
        if (item != null) Marshal.FinalReleaseComObject(item);
        Marshal.FinalReleaseComObject(dialog);
      }
    }
  }
}
