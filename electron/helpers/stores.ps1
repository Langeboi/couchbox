# Read-only discovery. Some EA app games still register under Origin Games.
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
$steam = (Get-ItemProperty 'HKCU:\Software\Valve\Steam' -ErrorAction SilentlyContinue).SteamPath
$ea = @(
  foreach ($root in 'HKLM:\SOFTWARE\WOW6432Node\Origin Games', 'HKLM:\SOFTWARE\Origin Games') {
    foreach ($key in Get-ChildItem -LiteralPath $root -ErrorAction SilentlyContinue) {
      $game = Get-ItemProperty -LiteralPath $key.PSPath
      $folder = $game.'Install Dir'
      if (!$folder) { continue }
      $name = $game.DisplayName
      if (!$name) { $name = Split-Path $folder.TrimEnd('\') -Leaf }
      $offer = $game.OfferId
      if (!$offer) { $offer = $key.PSChildName }
      @{ name = $name; folder = $folder; offerId = $offer }
    }
  }
)
# Installed EA titles also appear in Windows' installed programs, with their folder.
$eaFolders = @(
  foreach ($root in 'HKLM:\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall', 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall') {
    foreach ($key in Get-ChildItem -LiteralPath $root -ErrorAction SilentlyContinue) {
      $app = Get-ItemProperty -LiteralPath $key.PSPath -ErrorAction SilentlyContinue
      if ($app.InstallLocation -and $app.Publisher -match 'Electronic Arts|^EA\b|Respawn|BioWare|Criterion|Maxis|Codemasters') { $app.InstallLocation.Trim('"') }
    }
  }
)
$rockstar = @(
  foreach ($key in Get-ChildItem -LiteralPath 'HKLM:\SOFTWARE\WOW6432Node\Rockstar Games' -ErrorAction SilentlyContinue) {
    if ($key.PSChildName -match '^(Launcher|Rockstar Games Social Club|Social Club)$') { continue }
    $folder = (Get-ItemProperty -LiteralPath $key.PSPath -ErrorAction SilentlyContinue).InstallFolder
    if ($folder) { @{ name = $key.PSChildName; folder = $folder } }
  }
)
@{ steam = $steam; ea = $ea; eaFolders = $eaFolders; rockstar = $rockstar } | ConvertTo-Json -Compress -Depth 4
