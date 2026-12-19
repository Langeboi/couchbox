# Query or temporarily change the display containing the supplied physical point.
# Reset targets the exact Windows device returned by set, even after a screen move.
param([string]$Cmd, [string]$Target, [int]$W = 0, [int]$H = 0, [int]$Hz = 0)

$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class CbDisplay {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  public struct DEVMODE {
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string dmDeviceName;
    public short dmSpecVersion; public short dmDriverVersion; public short dmSize; public short dmDriverExtra; public int dmFields;
    public int dmPositionX; public int dmPositionY; public int dmDisplayOrientation; public int dmDisplayFixedOutput;
    public short dmColor; public short dmDuplex; public short dmYResolution; public short dmTTOption; public short dmCollate;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string dmFormName;
    public short dmLogPixels; public int dmBitsPerPel; public int dmPelsWidth; public int dmPelsHeight;
    public int dmDisplayFlags; public int dmDisplayFrequency; public int dmICMMethod; public int dmICMIntent;
    public int dmMediaType; public int dmDitherType; public int dmReserved1; public int dmReserved2;
    public int dmPanningWidth; public int dmPanningHeight;
  }
  [DllImport("user32.dll", CharSet = CharSet.Unicode)]
  public static extern bool EnumDisplaySettings(string dev, int mode, ref DEVMODE dm);
  [StructLayout(LayoutKind.Sequential)] public struct Point { public int x, y; }
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  public struct Monitor {
    public int size, l, t, r, b, wl, wt, wr, wb, flags;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst=32)] public string device;
  }
  [DllImport("user32.dll")] static extern IntPtr MonitorFromPoint(Point pt, uint flags);
  [DllImport("user32.dll")] static extern IntPtr SetThreadDpiAwarenessContext(IntPtr context);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern bool GetMonitorInfo(IntPtr handle, ref Monitor info);
  public static string Device(int x, int y) {
    SetThreadDpiAwarenessContext(new IntPtr(-4));
    var info = new Monitor(); info.size = Marshal.SizeOf(typeof(Monitor));
    var h = MonitorFromPoint(new Point { x=x, y=y }, 0);
    return h != IntPtr.Zero && GetMonitorInfo(h, ref info) ? info.device : null;
  }
  [DllImport("user32.dll", CharSet=CharSet.Unicode, EntryPoint="ChangeDisplaySettingsExW", ExactSpelling=true)]
  static extern int Change(string name, ref DEVMODE dm, IntPtr hwnd, int flags, IntPtr param);
  [DllImport("user32.dll", CharSet=CharSet.Unicode, EntryPoint="ChangeDisplaySettingsExW", ExactSpelling=true)]
  static extern int Restore(string name, IntPtr dm, IntPtr hwnd, int flags, IntPtr param);
  public static int Set(string device, DEVMODE dm) {
    return Change(device, ref dm, IntPtr.Zero, 4, IntPtr.Zero);
  }
  public static int Reset(string device) {
    return Restore(device, IntPtr.Zero, IntPtr.Zero, 0, IntPtr.Zero);
  }
  public static DEVMODE CreateMode() { var d = new DEVMODE(); d.dmSize = (short)Marshal.SizeOf(typeof(DEVMODE)); return d; }
}
"@

if ($Cmd -eq 'reset') {
  if (!$Target) { exit 1 }
  $r = [CbDisplay]::Reset($Target)
  @{ ok = ($r -eq 0); code = $r } | ConvertTo-Json -Compress
  exit
}
$x, $y = $Target.Substring(3).Split(',')
$device = [CbDisplay]::Device([int]$x, [int]$y)
if (!$device) { exit 1 }
switch ($Cmd) {
  'list' {
    $seen = @{}; $out = @(); $i = 0; $dm = [CbDisplay]::CreateMode()
    while ([CbDisplay]::EnumDisplaySettings($device, $i, [ref]$dm)) {
      $k = "$($dm.dmPelsWidth)x$($dm.dmPelsHeight)@$($dm.dmDisplayFrequency)"
      if ($dm.dmBitsPerPel -eq 32 -and -not $seen[$k]) { $seen[$k] = 1; $out += [pscustomobject]@{ width = $dm.dmPelsWidth; height = $dm.dmPelsHeight; hz = $dm.dmDisplayFrequency } }
      $i++; $dm = [CbDisplay]::CreateMode()
    }
    ConvertTo-Json -Compress -InputObject @($out | Sort-Object -Property @{ Expression = 'width'; Descending = $true }, @{ Expression = 'height'; Descending = $true }, @{ Expression = 'hz'; Descending = $true })
  }
  'current' {
    $dm = [CbDisplay]::CreateMode(); [void][CbDisplay]::EnumDisplaySettings($device, -1, [ref]$dm)
    @{ width = $dm.dmPelsWidth; height = $dm.dmPelsHeight; hz = $dm.dmDisplayFrequency } | ConvertTo-Json -Compress
  }
  'set' {
    $dm = [CbDisplay]::CreateMode(); [void][CbDisplay]::EnumDisplaySettings($device, -1, [ref]$dm)
    $dm.dmPelsWidth = $W; $dm.dmPelsHeight = $H; $dm.dmDisplayFrequency = $Hz
    $dm.dmFields = 0x80000 -bor 0x100000 -bor 0x400000
    # CDS_FULLSCREEN (4): temporary change that is never written to the registry.
    $r = [CbDisplay]::Set($device, $dm)
    @{ ok = ($r -eq 0); code = $r; device = $device } | ConvertTo-Json -Compress
  }
}
