# Exercise the exact window tracker used by the Windows helper, without
# loading user32 or controlling a desktop. Works with PowerShell 5.1 and 7.
$ErrorActionPreference = 'Stop'
Add-Type -Path (Join-Path $PSScriptRoot '../electron/helpers/SmartLaunch.cs')
function New-TestWindow([int]$id, [string]$name, [int]$width=1280) {
  $w = New-Object SmartLaunch.Window
  $w.Handle = [IntPtr]$id; $w.Pid = $id; $w.Exe = $name
  $w.Width = $width; $w.Height = 720
  return $w
}
function Assert-Stage([long]$time, [string]$expected, [array]$windows) {
  $list = New-Object 'System.Collections.Generic.List[SmartLaunch.Window]'
  foreach ($w in $windows) { $list.Add($w) }
  $tracker.Update($list, $time)
  if ($tracker.Stage -ne $expected) { throw "At $time ms expected $expected but saw $($tracker.Stage)" }
}
$setup = New-TestWindow 10 'RedLauncher.exe'
$splash = New-TestWindow 20 'Splash.exe'
$game = New-TestWindow 30 'Game.exe'
$game.Full = $true
$tracker = [SmartLaunch.Tracker]::new($false)
Assert-Stage 0 starting @($splash)
Assert-Stage 500 launcher @($setup)
Assert-Stage 130000 launcher @($setup)
Assert-Stage 131000 loading @()
Assert-Stage 156000 loading @($splash)
Assert-Stage 161000 loading @($game)
Assert-Stage 161500 playing @($game)
$game.Minimized = $true
Assert-Stage 181500 playing @($game)
Assert-Stage 187000 playing @($setup)
Assert-Stage 187600 end @($setup)

$tracker = [SmartLaunch.Tracker]::new($false)
$windowed = New-TestWindow 40 'Client.exe'
Assert-Stage 0 starting @($windowed)
Assert-Stage 2500 playing @($windowed)
$tracker = [SmartLaunch.Tracker]::new($true)
Assert-Stage 0 launcher @($windowed)
Assert-Stage 4000 launcher @($windowed)
$tracker.Confirm(4010)
Assert-Stage 4200 playing @($windowed)

$tracker = [SmartLaunch.Tracker]::new($false)
$dialog = New-TestWindow 50 'Options.exe'
$dialog.Dialog = $true
Assert-Stage 100 launcher @($dialog)
Assert-Stage 200 loading @()
Assert-Stage 45200 end @()
$tracker = [SmartLaunch.Tracker]::new($false)
Assert-Stage 90001 end @()
$tracker = [SmartLaunch.Tracker]::new($false)
$store = New-TestWindow 60 'Steam.exe'
$store.Store = $true; $store.Foreground = $true
Assert-Stage 200 launcher @($store)
$tracker.Confirm(500)
Assert-Stage 98000 launcher @($store)
$game.Minimized = $false
Assert-Stage 99000 launcher @($store, $game)
Assert-Stage 100000 playing @($store, $game)
Assert-Stage 107000 end @($store)

if ([SmartLaunch.Watcher]::Speed(6000) -ne 0 -or [SmartLaunch.Watcher]::Speed(-32768) -ge 0 -or [SmartLaunch.Watcher]::Speed(32767) -le 0) { throw 'Pointer dead zone or direction failed' }
Write-Host 'Smart Launch window tracker and pointer tests passed'
$tracker = [SmartLaunch.Tracker]::new($false)
Assert-Stage 0 starting @($windowed)
Assert-Stage 3000 playing @($windowed)
$tracker.Assist(3200)
Assert-Stage 3500 launcher @($windowed)
Assert-Stage 8200 launcher @($windowed)
Assert-Stage 8400 loading @()
Assert-Stage 40500 loading @($game)
Assert-Stage 41000 playing @($game)
Write-Host 'Manual correction and hand-off passed'
$tracker = [SmartLaunch.Tracker]::new($false)
Assert-Stage 0 starting @($windowed)
Assert-Stage 3000 playing @($windowed)
Assert-Stage 4000 playing @($windowed, $game)
Assert-Stage 4600 playing @($windowed, $game)
if ($tracker.Current.Pid -ne $game.Pid) { throw 'Fullscreen hand-off failed' }
Assert-Stage 5000 playing @($windowed)
Assert-Stage 8200 playing @($windowed)
Assert-Stage 10800 end @($windowed)
Write-Host 'Fullscreen hand-off passed'
