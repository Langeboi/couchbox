# Makes Couchbox the Windows shell for the CURRENT user only, replacing the desktop and taskbar.
# Other accounts on the PC keep the normal desktop. Undo with disable-shell-mode.ps1.
#
#   powershell -ExecutionPolicy Bypass -File enable-shell-mode.ps1 -Exe "$env:LOCALAPPDATA\Couchbox\Couchbox.exe"
param([Parameter(Mandatory = $true)][string]$Exe)

if (-not (Test-Path $Exe)) { Write-Error "Couchbox.exe not found at $Exe"; exit 1 }
$key = 'HKCU:\Software\Microsoft\Windows NT\CurrentVersion\Winlogon'
New-ItemProperty -Path $key -Name Shell -Value "`"$Exe`"" -PropertyType String -Force | Out-Null
Write-Host "Shell for $env:USERNAME is now: $Exe"
Write-Host 'Sign out and back in to use it. If anything goes wrong: Ctrl+Alt+Del > Task Manager > Run new task > powershell, and run disable-shell-mode.ps1.'
