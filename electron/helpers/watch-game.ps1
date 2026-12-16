# Store URLs return immediately. Follow windows in the install directory across
# bootstrapper hand-offs, without suspending or terminating a launcher or game.
param([Parameter(Mandatory=$true)][string]$Folder)
$root = [IO.Path]::GetFullPath($Folder).TrimEnd('\') + '\'
$deadline = [DateTime]::UtcNow.AddSeconds(90)
$seen = $false
while ([DateTime]::UtcNow -lt $deadline) {
  $game = Get-Process -ErrorAction SilentlyContinue | Where-Object {
    $_.MainWindowHandle -ne 0 -and $_.Path -and $_.Path.StartsWith($root, [StringComparison]::OrdinalIgnoreCase)
  } | Select-Object -First 1
  if ($game) {
    if (!$seen) {
      [Console]::Out.WriteLine('ready')
      [Console]::Out.Flush()
      $seen = $true
    }
    $deadline = [DateTime]::UtcNow.AddSeconds(5)
  }
  Start-Sleep -Milliseconds 1000
}
