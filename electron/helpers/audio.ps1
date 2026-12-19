# In-process Windows Core Audio endpoints. Read and change only playback devices.
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Collections.Generic;

[ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")] class Enumerator {}
[ComImport, Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IDevices {
  void EnumAudioEndpoints(int flow, int mask, out ICollection collection);
  void GetDefaultAudioEndpoint(int flow, int role, out IDevice endpoint);
}
[ComImport, Guid("0BD7A1BE-7A1A-44DB-8397-CC5392387B5E"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface ICollection { void GetCount(out int n); void Item(int index, out IDevice device); }
[ComImport, Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IDevice {
  void Activate(ref Guid iid, int ctx, IntPtr param, [MarshalAs(UnmanagedType.IUnknown)] out object obj);
  void OpenPropertyStore(int access, out IProps store);
  void GetId([MarshalAs(UnmanagedType.LPWStr)] out string id);
}
[StructLayout(LayoutKind.Sequential)] struct Key { public Guid fmt; public int id; }
[StructLayout(LayoutKind.Explicit, Size=24)] struct Value {
  [FieldOffset(0)] public ushort type;
  [FieldOffset(8)] public IntPtr ptr;
}
[ComImport, Guid("886D8EEB-8CF2-4446-8D02-CDBA1DBDCF99"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IProps { void Count(); void At(); void GetValue(ref Key key, out Value value); }
[ComImport, Guid("5CDF2C82-841E-4546-9722-0CF74078229A"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IVolume {
  void Register(); void Unregister(); void Channels(); void SetDb();
  void SetMasterVolumeLevelScalar(float v, IntPtr ctx);
  void GetDb(); void GetMasterVolumeLevelScalar(out float v);
  void SetChannelDb(); void SetChannel(); void GetChannelDb(); void GetChannel();
  void SetMute(bool muted, IntPtr ctx); void GetMute(out bool muted);
}
// Windows PolicyConfig is optional. Leave voice communications routing intact.
[ComImport, Guid("870AF99C-171D-4F9E-AF0D-E63DF40C2BC9")] class Policy {}
[ComImport, Guid("F8679F50-850A-41CF-9C72-430F290290C8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IPolicy {
  void Mix(); void Format(); void Reset(); void SetFormat(); void Period(); void SetPeriod();
  void Share(); void SetShare(); void GetValue(); void SetValue();
  void SetDefaultEndpoint([MarshalAs(UnmanagedType.LPWStr)] string id, int role);
}
public class OutputState {
  public string[] names;
  public int index;
  public int volume;
  public bool muted;
  [DllImport("ole32.dll")] static extern int PropVariantClear(ref Value val);
  public static OutputState Run(string command) {
    var devices = (IDevices)new Enumerator();
    ICollection collection; devices.EnumAudioEndpoints(0, 1, out collection);
    int count; collection.GetCount(out count);
    IDevice current; devices.GetDefaultAudioEndpoint(0, 1, out current);
    string selected; current.GetId(out selected);
    var ids = new List<string>();
    var names = new List<string>();
    for (int i=0; i<count; i++) {
      IDevice device; collection.Item(i, out device);
      string id; device.GetId(out id); ids.Add(id);
      IProps props; device.OpenPropertyStore(0, out props);
      var key = new Key { fmt = new Guid("A45C254E-DF1C-4EFD-8020-67D146A850E0"), id=14 };
      Value v; props.GetValue(ref key, out v);
      names.Add(v.type == 31 ? Marshal.PtrToStringUni(v.ptr) : "Output " + (i+1));
      PropVariantClear(ref v);
    }
    int index = ids.IndexOf(selected);
    if (index < 0) throw new Exception("No playback endpoint");
    if (command == "prev" || command == "next") {
      index = (index + (command == "next" ? 1 : -1) + count) % count;
      var policy = (IPolicy)new Policy();
      policy.SetDefaultEndpoint(ids[index], 0);
      policy.SetDefaultEndpoint(ids[index], 1);
      collection.Item(index, out current);
    }
    object obj; Guid guid = typeof(IVolume).GUID;
    current.Activate(ref guid, 23, IntPtr.Zero, out obj);
    var endpoint = (IVolume)obj;
    float level; bool mute;
    endpoint.GetMasterVolumeLevelScalar(out level); endpoint.GetMute(out mute);
    if (command == "mute") endpoint.SetMute(!mute, IntPtr.Zero);
    if (command == "up" || command == "down")
      endpoint.SetMasterVolumeLevelScalar(Math.Min(1f, Math.Max(0f, level + (command == "up" ? .05f : -.05f))), IntPtr.Zero);
    endpoint.GetMasterVolumeLevelScalar(out level); endpoint.GetMute(out mute);
    return new OutputState { names=names.ToArray(), index=index, volume=(int)Math.Round(level*100), muted=mute };
  }
}
'@
while ($null -ne ($cmd = [Console]::ReadLine())) {
  try { [Console]::WriteLine(([OutputState]::Run($cmd) | ConvertTo-Json -Compress)) }
  catch { [Console]::WriteLine('null') }
  [Console]::Out.Flush()
}
