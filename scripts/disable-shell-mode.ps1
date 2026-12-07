# Restores the normal Windows desktop (Explorer) for the current user.
$key = 'HKCU:\Software\Microsoft\Windows NT\CurrentVersion\Winlogon'
Remove-ItemProperty -Path $key -Name Shell -ErrorAction SilentlyContinue
Write-Host 'Explorer is the shell again. Sign out and back in.'
