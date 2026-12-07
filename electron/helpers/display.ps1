# Couchbox display helper.
#   display.ps1 list               -> JSON array of {width,height,hz} for the primary display
#   display.ps1 current            -> JSON {width,height,hz}
#   display.ps1 set W H HZ         -> temporarily switch the primary display (not saved to registry)
#   display.ps1 reset              -> restore the saved desktop mode
param([string]$Cmd = 'list', [int]$W = 0, [int]$H = 0, [int]$Hz = 0)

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
  [DllImport("user32.dll", CharSet = CharSet.Unicode)]
  public static extern int ChangeDisplaySettings(ref DEVMODE dm, int flags);
  [DllImport("user32.dll", CharSet = CharSet.Unicode, EntryPoint = "ChangeDisplaySettings")]
  public static extern int ResetDisplaySettings(IntPtr dm, int flags);
  public static DEVMODE New() { var d = new DEVMODE(); d.dmSize = (short)Marshal.SizeOf(typeof(DEVMODE)); return d; }
}
"@

switch ($Cmd) {
  'list' {
    $seen = @{}; $out = @(); $i = 0; $dm = [CbDisplay]::New()
    while ([CbDisplay]::EnumDisplaySettings($null, $i, [ref]$dm)) {
      $k = "$($dm.dmPelsWidth)x$($dm.dmPelsHeight)@$($dm.dmDisplayFrequency)"
      if ($dm.dmBitsPerPel -eq 32 -and -not $seen[$k]) { $seen[$k] = 1; $out += [pscustomobject]@{ width = $dm.dmPelsWidth; height = $dm.dmPelsHeight; hz = $dm.dmDisplayFrequency } }
      $i++; $dm = [CbDisplay]::New()
    }
    ConvertTo-Json -Compress -InputObject @($out | Sort-Object -Property @{ Expression = 'width'; Descending = $true }, @{ Expression = 'height'; Descending = $true }, @{ Expression = 'hz'; Descending = $true })
  }
  'current' {
    $dm = [CbDisplay]::New(); [void][CbDisplay]::EnumDisplaySettings($null, -1, [ref]$dm)
    @{ width = $dm.dmPelsWidth; height = $dm.dmPelsHeight; hz = $dm.dmDisplayFrequency } | ConvertTo-Json -Compress
  }
  'set' {
    $dm = [CbDisplay]::New(); [void][CbDisplay]::EnumDisplaySettings($null, -1, [ref]$dm)
    $dm.dmPelsWidth = $W; $dm.dmPelsHeight = $H; $dm.dmDisplayFrequency = $Hz
    $dm.dmFields = 0x80000 -bor 0x100000 -bor 0x400000
    # CDS_FULLSCREEN (4): temporary change that is never written to the registry.
    $r = [CbDisplay]::ChangeDisplaySettings([ref]$dm, 4)
    @{ ok = ($r -eq 0); code = $r } | ConvertTo-Json -Compress
  }
  'reset' {
    $r = [CbDisplay]::ResetDisplaySettings([IntPtr]::Zero, 0)
    @{ ok = ($r -eq 0); code = $r } | ConvertTo-Json -Compress
  }
}
