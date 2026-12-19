# Couchbox XInput helper.
# Polls up to four XInput controllers and writes JSON lines to stdout:
#   {"type":"pads", ...}   connection + battery state, whenever it changes
#   {"type":"combo","name":"quit","slot":N}   Back+Start held for $HoldMs
#   {"type":"guide","slot":N}   Guide button pressed
param([int]$HoldMs = 1500)

$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class CbXInput {
  [StructLayout(LayoutKind.Sequential)]
  public struct GAMEPAD { public ushort wButtons; public byte bLeftTrigger; public byte bRightTrigger; public short sThumbLX; public short sThumbLY; public short sThumbRX; public short sThumbRY; }
  [StructLayout(LayoutKind.Sequential)]
  public struct STATE { public uint dwPacketNumber; public GAMEPAD Gamepad; }
  [StructLayout(LayoutKind.Sequential)]
  public struct BATTERY { public byte BatteryType; public byte BatteryLevel; }
  // Ordinal 100 is XInputGetStateEx, which also reports the Guide button.
  [DllImport("xinput1_4.dll", EntryPoint = "#100")]
  public static extern uint GetStateEx(uint user, ref STATE state);
  [DllImport("xinput1_4.dll", EntryPoint = "XInputGetBatteryInformation")]
  public static extern uint GetBattery(uint user, byte devType, ref BATTERY info);
}
"@

$BACK = 0x0020; $START = 0x0010; $GUIDE = 0x0400
$typeNames = @{ 0 = 'disconnected'; 1 = 'wired'; 2 = 'alkaline'; 3 = 'nimh'; 255 = 'unknown' }
$levelNames = @{ 0 = 'empty'; 1 = 'low'; 2 = 'medium'; 3 = 'full' }

$comboSince = @{}; $comboFired = @{}; $guideDown = @{}
$last = ''; $lastBattery = [DateTime]::MinValue
$pads = @(0..3 | ForEach-Object { [ordered]@{ slot = $_; connected = $false; battery = 'unknown'; level = 'unknown' } })

while ($true) {
  $now = [DateTime]::UtcNow
  $checkBattery = ($now - $lastBattery).TotalSeconds -ge 5
  for ($i = 0; $i -lt 4; $i++) {
    $s = New-Object CbXInput+STATE
    $ok = [CbXInput]::GetStateEx([uint32]$i, [ref]$s) -eq 0
    $pads[$i].connected = $ok
    if (-not $ok) {
      $comboSince.Remove($i)
      $guideDown.Remove($i)
      $pads[$i].battery = 'unknown'
      $pads[$i].level = 'unknown'
      continue
    }
    $b = $s.Gamepad.wButtons
    if ((($b -band $BACK) -ne 0) -and (($b -band $START) -ne 0)) {
      if (-not $comboSince.ContainsKey($i)) { $comboSince[$i] = $now; $comboFired[$i] = $false }
      elseif (-not $comboFired[$i] -and ($now - $comboSince[$i]).TotalMilliseconds -ge $HoldMs) {
        $comboFired[$i] = $true
        [Console]::Out.WriteLine((@{ type = 'combo'; name = 'quit'; slot = $i } | ConvertTo-Json -Compress))
      }
    } else { $comboSince.Remove($i) }
    $g = ($b -band $GUIDE) -ne 0
    if ($g -and -not $guideDown[$i]) { [Console]::Out.WriteLine((@{ type = 'guide'; slot = $i } | ConvertTo-Json -Compress)) }
    $guideDown[$i] = $g
    if ($checkBattery) {
      $pads[$i].battery = 'unknown'
      $pads[$i].level = 'unknown'
      $bi = New-Object CbXInput+BATTERY
      if ([CbXInput]::GetBattery([uint32]$i, 0, [ref]$bi) -eq 0) {
        $pads[$i].battery = $typeNames[[int]$bi.BatteryType]
        if ($pads[$i].battery -in 'alkaline', 'nimh') { $pads[$i].level = $levelNames[[int]$bi.BatteryLevel] }
      }
    }
  }
  if ($checkBattery) { $lastBattery = $now }
  $json = @{ type = 'pads'; pads = $pads } | ConvertTo-Json -Compress -Depth 4
  if ($json -ne $last) { [Console]::Out.WriteLine($json); $last = $json }
  [Console]::Out.Flush()
  Start-Sleep -Milliseconds 50
}
