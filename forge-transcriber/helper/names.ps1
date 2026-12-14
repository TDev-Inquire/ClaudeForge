# The Transcriber: read participant names from a meeting window, locally.
#   -List               JSON list of visible windows that look like a meeting (Teams, Zoom, Meet, Webex, Slack)
#   -Hwnd <n>           capture that window, OCR it with Windows' built-in OCR, print the text lines
#   -Image <path>       OCR a picture the person took instead (left in place: it is theirs)
#   -Keep <path>        with -Hwnd or -Screen: keep the capture at this path instead of deleting it
#   -Screen             one capture of every monitor; finds the call windows on it and reads only those
#   -Serve              stay running: each stdin line is a picture path, each answer one JSON line of
#                       text lines with their boxes (the Discord watcher's OCR, one process for all frames)
# Runs in Windows PowerShell 5.1 (WinRT OCR). Nothing is sent anywhere; the capture
# is written to %TEMP% and deleted as soon as the text is read, unless -Keep says otherwise.
param([switch]$List, [long]$Hwnd = 0, [string]$Image = '', [string]$Keep = '', [switch]$All, [switch]$Screen, [switch]$Serve)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.Encoding]::UTF8

Add-Type @'
using System;
using System.Text;
using System.Runtime.InteropServices;
using System.Collections.Generic;
public static class TxWin {
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc f, IntPtr l);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int L, T, R, B; }
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr h, IntPtr dc, uint flags);
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  public static List<object[]> Windows() {
    var list = new List<object[]>();
    EnumWindows((h, l) => {
      if (!IsWindowVisible(h)) return true;
      var sb = new StringBuilder(512); GetWindowText(h, sb, 512);
      if (sb.Length == 0) return true;
      uint pid; GetWindowThreadProcessId(h, out pid);
      list.Add(new object[] { h.ToInt64(), sb.ToString(), (int)pid, IsIconic(h) });
      return true;
    }, IntPtr.Zero);
    return list;
  }
}
'@
[void][TxWin]::SetProcessDPIAware()

$script:Meeting = 'Discord|Teams|Zoom|Meet|Webex|Slack|Huddle|GoTo|BlueJeans|Skype'

function Read-Ocr([string]$path, [switch]$Boxes, [double]$Scale = 1.0) {
  Add-Type -AssemblyName System.Runtime.WindowsRuntime
  $null = [Windows.Storage.StorageFile, Windows.Storage, ContentType = WindowsRuntime]
  $null = [Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType = WindowsRuntime]
  $null = [Windows.Graphics.Imaging.BitmapDecoder, Windows.Graphics, ContentType = WindowsRuntime]
  $asTask = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
      $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' })[0]
  function Wait-Op($op, [Type]$t) { $task = $asTask.MakeGenericMethod($t).Invoke($null, @($op)); $task.Wait(-1) | Out-Null; $task.Result }
  $file = Wait-Op ([Windows.Storage.StorageFile]::GetFileFromPathAsync((Resolve-Path $path).Path)) ([Windows.Storage.StorageFile])
  $stream = Wait-Op ($file.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
  $decoder = Wait-Op ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
  $bitmap = Wait-Op ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
  $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
  if ($null -eq $engine) { throw 'Windows has no OCR language installed.' }
  $result = Wait-Op ($engine.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])
  $stream.Dispose()
  if (-not $Boxes) { return @($result.Lines | ForEach-Object { $_.Text }) }
  @($result.Lines | ForEach-Object {
      $ws = @($_.Words)
      $x0 = ($ws | ForEach-Object { $_.BoundingRect.X } | Measure-Object -Minimum).Minimum
      $y0 = ($ws | ForEach-Object { $_.BoundingRect.Y } | Measure-Object -Minimum).Minimum
      $x1 = ($ws | ForEach-Object { $_.BoundingRect.X + $_.BoundingRect.Width } | Measure-Object -Maximum).Maximum
      $y1 = ($ws | ForEach-Object { $_.BoundingRect.Y + $_.BoundingRect.Height } | Measure-Object -Maximum).Maximum
      [pscustomobject]@{ text = $_.Text; x = [int]($x0 / $Scale); y = [int]($y0 / $Scale); w = [int](($x1 - $x0) / $Scale); h = [int](($y1 - $y0) / $Scale) }
    })
}

function Save-Doubled($bmp, [string]$path) {
  $big = New-Object System.Drawing.Bitmap ($bmp.Width * 2), ($bmp.Height * 2)
  $g2 = [System.Drawing.Graphics]::FromImage($big)
  $g2.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
  $g2.DrawImage($bmp, 0, 0, $bmp.Width * 2, $bmp.Height * 2); $g2.Dispose()
  $big.Save($path, [System.Drawing.Imaging.ImageFormat]::Png); $big.Dispose()
}

if ($Serve) {
  Add-Type -AssemblyName System.Drawing
  while ($null -ne ($line = [Console]::In.ReadLine())) {
    $src = $line.Trim()
    if ($src -eq '') { continue }
    $tmp = Join-Path $env:TEMP ("tx-ocr-" + [guid]::NewGuid().ToString('N') + '.png')
    try {
      $bmp = [System.Drawing.Bitmap]::FromFile($src)
      Save-Doubled $bmp $tmp; $bmp.Dispose()
      $out = @{ lines = @(Read-Ocr $tmp -Boxes -Scale 2.0) }
    } catch { $out = @{ lines = @(); error = "$_" } }
    finally { Remove-Item $tmp -Force -ErrorAction SilentlyContinue }
    [Console]::Out.WriteLine((ConvertTo-Json -Compress -Depth 4 -InputObject $out)); [Console]::Out.Flush()
  }
  exit 0
}

if ($Screen) {
  Add-Type -AssemblyName System.Drawing, System.Windows.Forms
  $vs = [System.Windows.Forms.SystemInformation]::VirtualScreen
  $shot = New-Object System.Drawing.Bitmap $vs.Width, $vs.Height
  $g = [System.Drawing.Graphics]::FromImage($shot)
  $g.CopyFromScreen($vs.Left, $vs.Top, 0, 0, $shot.Size); $g.Dispose()
  if ($Keep -ne '') { New-Item -ItemType Directory -Force (Split-Path $Keep) | Out-Null; $shot.Save($Keep, [System.Drawing.Imaging.ImageFormat]::Png) }
  $found = @()
  foreach ($w in [TxWin]::Windows()) {
    if ($w[3]) { continue }
    $p = Get-Process -Id $w[2] -ErrorAction SilentlyContinue
    $proc = if ($p) { $p.ProcessName } else { '' }
    if ("$($w[1]) $proc" -notmatch $script:Meeting -or $proc -match '^(claude|Code|cursor|explorer|powershell|pwsh|WindowsTerminal)$') { continue }
    $r = New-Object TxWin+RECT
    if (-not [TxWin]::GetWindowRect([IntPtr]$w[0], [ref]$r)) { continue }
    # the part of the window that is on a screen
    $x0 = [Math]::Max($r.L, $vs.Left); $y0 = [Math]::Max($r.T, $vs.Top)
    $x1 = [Math]::Min($r.R, $vs.Right); $y1 = [Math]::Min($r.B, $vs.Bottom)
    if ($x1 - $x0 -lt 200 -or $y1 - $y0 -lt 150) { continue }
    $crop = $shot.Clone((New-Object System.Drawing.Rectangle ($x0 - $vs.Left), ($y0 - $vs.Top), ($x1 - $x0), ($y1 - $y0)), $shot.PixelFormat)
    $tmp = Join-Path $env:TEMP ("tx-screen-" + [guid]::NewGuid().ToString('N') + '.png')
    try { Save-Doubled $crop $tmp; $lines = @(Read-Ocr $tmp) } finally { $crop.Dispose(); Remove-Item $tmp -Force -ErrorAction SilentlyContinue }
    $found += [pscustomobject]@{ hwnd = $w[0]; title = $w[1]; process = $proc; lines = $lines }
  }
  $shot.Dispose()
  ConvertTo-Json -Compress -Depth 4 -InputObject @{ windows = @($found); monitors = [System.Windows.Forms.Screen]::AllScreens.Count; kept = $Keep }
  exit 0
}

if ($List) {
  $meeting = $script:Meeting
  $rows = foreach ($w in [TxWin]::Windows()) {
    $p = Get-Process -Id $w[2] -ErrorAction SilentlyContinue
    $proc = if ($p) { $p.ProcessName } else { '' }
    if ($All -or "$($w[1]) $proc" -match $meeting) {
      [pscustomobject]@{ hwnd = $w[0]; title = $w[1]; process = $proc; minimized = $w[3] }
    }
  }
  ConvertTo-Json -Compress -InputObject @($rows)
  exit 0
}

if ($Image -ne '') {
  ConvertTo-Json -Compress -InputObject @{ lines = @(Read-Ocr $Image); kept = $Image }
  exit 0
}

if ($Hwnd -ne 0) {
  Add-Type -AssemblyName System.Drawing
  $h = [IntPtr]$Hwnd
  $r = New-Object TxWin+RECT
  if (-not [TxWin]::GetWindowRect($h, [ref]$r)) { throw 'That window is gone.' }
  $wd = $r.R - $r.L; $ht = $r.B - $r.T
  if ($wd -le 0 -or $ht -le 0 -or [TxWin]::IsIconic($h)) { throw 'The window is minimized: restore it and try again.' }
  $bmp = New-Object System.Drawing.Bitmap $wd, $ht
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $dc = $g.GetHdc()
  $ok = [TxWin]::PrintWindow($h, $dc, 2)   # PW_RENDERFULLCONTENT: works for GPU-drawn apps
  $g.ReleaseHdc($dc); $g.Dispose()
  if (-not $ok) { $bmp.Dispose(); throw 'Windows would not capture that window.' }
  $path = if ($Keep -ne '') { $Keep } else { Join-Path $env:TEMP ("tx-names-" + [guid]::NewGuid().ToString('N') + '.png') }
  New-Item -ItemType Directory -Force (Split-Path $path) | Out-Null
  # OCR reads small text better at twice the size
  Save-Doubled $bmp $path; $bmp.Dispose()
  try { $lines = @(Read-Ocr $path) }
  finally { if ($Keep -eq '') { Remove-Item $path -Force -ErrorAction SilentlyContinue } }
  ConvertTo-Json -Compress -InputObject @{ lines = $lines; kept = $(if ($Keep -ne '') { $Keep } else { '' }) }
  exit 0
}
throw 'Use -List, -Hwnd or -Image.'
