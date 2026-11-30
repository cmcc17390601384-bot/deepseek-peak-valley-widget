# Convert the deepseek-16bit assets into 1x pixel resources for this project.
# The 640x296 GIFs are 2x captures of a 320x148 canvas, so a nearest-neighbour
# 2x downsample restores the original pixels exactly.
param(
  [string]$Src = "C:\Users\qq129\Documents\Codex\2026-11-30\w\outputs\deepseek-16bit",
  [string]$Out = "assets"
)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing

$W = 320; $H = 148
New-Item -ItemType Directory -Force -Path (Join-Path $Out 'anim') | Out-Null

function Save-Frames([string]$gifPath, [string]$name) {
  $img = [System.Drawing.Image]::FromFile($gifPath)
  $fd = New-Object System.Drawing.Imaging.FrameDimension $img.FrameDimensionsList[0]
  $n = $img.GetFrameCount($fd)
  $dir = Join-Path (Join-Path $Out 'anim') $name
  New-Item -ItemType Directory -Force -Path $dir | Out-Null
  $delays = New-Object System.Collections.ArrayList
  for ($i = 0; $i -lt $n; $i++) {
    [void]$img.SelectActiveFrame($fd, $i)
    $d = 8
    try { $p = $img.GetPropertyItem(0x5100); $d = [BitConverter]::ToInt32($p.Value, 0) } catch { }
    [void]$delays.Add($d)
    $bmp = New-Object System.Drawing.Bitmap $W, $H
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::NearestNeighbor
    $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::Half
    $g.DrawImage($img, (New-Object System.Drawing.Rectangle 0, 0, $W, $H))
    $g.Dispose()
    $bmp.Save((Join-Path $dir ("f{0}.png" -f $i.ToString('000'))), [System.Drawing.Imaging.ImageFormat]::Png)
    $bmp.Dispose()
  }
  $img.Dispose()
  [pscustomobject]@{ name = $name; frames = $n; delays = @($delays) }
}

# static scene: first frame of refresh.gif
$first = [System.Drawing.Image]::FromFile((Join-Path $Src 'animations\refresh.gif'))
$bmp = New-Object System.Drawing.Bitmap $W, $H
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::NearestNeighbor
$g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::Half
$g.DrawImage($first, (New-Object System.Drawing.Rectangle 0, 0, $W, $H))
$g.Dispose()
$bmp.Save((Join-Path $Out 'scene.png'), [System.Drawing.Imaging.ImageFormat]::Png)
$bmp.Dispose()
$first.Dispose()

$list = @()
foreach ($n in @('refresh', 'switch', 'token', 'spend', 'low')) {
  $list += Save-Frames (Join-Path $Src "animations\$n.gif") $n
  Write-Host "ok: $n"
}

$manifest = [pscustomobject]@{ size = @($W, $H); anims = $list }
$manifest | ConvertTo-Json -Depth 5 | Set-Content -Encoding UTF8 (Join-Path $Out 'anim\manifest.json')

foreach ($a in @('liang.png', 'liang-flex.png')) {
  $p = Join-Path $Src "assets\$a"
  if (Test-Path $p) { Copy-Item $p (Join-Path $Out $a) -Force }
}
Write-Host "done -> $Out"
