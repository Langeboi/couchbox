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
@{ steam = $steam; ea = $ea } | ConvertTo-Json -Compress -Depth 4
