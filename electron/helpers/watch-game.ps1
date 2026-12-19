param(
  [Parameter(Mandatory=$true)][string]$Folder,
  [ValidateSet('steam','ea','epic','rockstar')][string]$Store,
  [string]$Target = 'none',
  [int]$ShowLauncher = 0, [int]$Mouse = 1, [int]$Borderless = 0
)
$ErrorActionPreference = 'Stop'
$root = [IO.Path]::GetFullPath($Folder).TrimEnd('\') + '\'
Add-Type -Path (Join-Path $PSScriptRoot 'SmartLaunch.cs')
[SmartLaunch.Watcher]::Run($root, $Store, $Target, ($ShowLauncher -eq 1), ($Mouse -eq 1), ($Borderless -eq 1))
