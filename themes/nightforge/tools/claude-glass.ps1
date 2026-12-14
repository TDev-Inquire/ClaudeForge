<#
.SYNOPSIS
  Fades the Claude desktop app's windows so the desktop shows through, using
  Windows' own window transparency. Nothing in the app is patched; it resets
  when the app restarts, or with -Off.

.EXAMPLE
  .\claude-glass.ps1               # toggle: 85% if solid, solid if faded
  .\claude-glass.ps1 -Opacity 70   # set 70% opaque
  .\claude-glass.ps1 -Off          # back to solid
  .\claude-glass.ps1 -List         # the windows it would touch, and their state

.NOTES
  The whole window fades, text included. Claude's app draws with the GPU, so
  Windows' colour-key cutouts and acrylic blur-behind have no effect on it:
  a uniform fade is the one see-through effect that works.
#>
[CmdletBinding()]
param(
  [ValidateRange(20, 100)][int]$Opacity = 85,
  [switch]$Off,
  [switch]$List,
  [string]$ProcessName = 'Claude'
)

$ErrorActionPreference = 'Stop'

if (-not ('ClaudeGlass.Win3' -as [type])) {
  Add-Type -Namespace ClaudeGlass -Name Win3 -MemberDefinition @'
public delegate bool EnumProc(System.IntPtr hWnd, System.IntPtr lParam);
[System.Runtime.InteropServices.DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc cb, System.IntPtr lParam);
[System.Runtime.InteropServices.DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(System.IntPtr hWnd, out uint pid);
[System.Runtime.InteropServices.DllImport("user32.dll")] public static extern bool IsWindowVisible(System.IntPtr hWnd);
[System.Runtime.InteropServices.DllImport("user32.dll")] public static extern System.IntPtr GetWindow(System.IntPtr hWnd, uint cmd);
[System.Runtime.InteropServices.DllImport("user32.dll", CharSet = System.Runtime.InteropServices.CharSet.Unicode)] public static extern int GetWindowText(System.IntPtr hWnd, System.Text.StringBuilder s, int n);
[System.Runtime.InteropServices.DllImport("user32.dll", EntryPoint = "GetWindowLongPtrW")] public static extern System.IntPtr GetWindowLongPtr(System.IntPtr hWnd, int index);
[System.Runtime.InteropServices.DllImport("user32.dll", EntryPoint = "SetWindowLongPtrW")] public static extern System.IntPtr SetWindowLongPtr(System.IntPtr hWnd, int index, System.IntPtr value);
[System.Runtime.InteropServices.DllImport("user32.dll")] public static extern bool SetLayeredWindowAttributes(System.IntPtr hWnd, uint key, byte alpha, uint flags);
[System.Runtime.InteropServices.DllImport("user32.dll")] public static extern bool GetLayeredWindowAttributes(System.IntPtr hWnd, out uint key, out byte alpha, out uint flags);
'@
}
$Api = [ClaudeGlass.Win3]

$GWL_EXSTYLE = -20
$WS_EX_LAYERED = 0x80000
$LWA_ALPHA = 0x2
$GW_OWNER = 4

$pids = @(Get-Process -Name $ProcessName -ErrorAction SilentlyContinue | ForEach-Object Id)
if ($pids.Count -eq 0) { Write-Host "No '$ProcessName' process is running."; exit 1 }

# Visible, titled, unowned top-level windows of the app: its main windows, not tooltips or popups.
$windows = [System.Collections.Generic.List[object]]::new()
$cb = [ClaudeGlass.Win3+EnumProc]{
  param($hwnd, $l)
  $procId = [uint32]0
  [void]$Api::GetWindowThreadProcessId($hwnd, [ref]$procId)
  if ($pids -contains [int]$procId -and $Api::IsWindowVisible($hwnd) -and $Api::GetWindow($hwnd, $GW_OWNER) -eq [IntPtr]::Zero) {
    $sb = [System.Text.StringBuilder]::new(256)
    [void]$Api::GetWindowText($hwnd, $sb, 256)
    if ($sb.Length -gt 0) { $windows.Add([pscustomobject]@{ Handle = $hwnd; Title = $sb.ToString() }) }
  }
  $true
}
[void]$Api::EnumWindows($cb, [IntPtr]::Zero)
if ($windows.Count -eq 0) { Write-Host "No visible '$ProcessName' window found."; exit 1 }

function Get-Opacity([IntPtr]$hwnd) {
  $style = $Api::GetWindowLongPtr($hwnd, $GWL_EXSTYLE).ToInt64()
  if (($style -band $WS_EX_LAYERED) -eq 0) { return 100 }
  $k = [uint32]0; $a = [byte]0; $f = [uint32]0
  if ($Api::GetLayeredWindowAttributes($hwnd, [ref]$k, [ref]$a, [ref]$f) -and ($f -band $LWA_ALPHA)) { return [int][math]::Round($a * 100 / 255) }
  return 100
}

function Set-Opacity([IntPtr]$hwnd, [int]$percent) {
  $style = $Api::GetWindowLongPtr($hwnd, $GWL_EXSTYLE).ToInt64()
  if ($percent -ge 100) {
    # Solid again: drop the layered style so Windows composites it normally.
    [void]$Api::SetWindowLongPtr($hwnd, $GWL_EXSTYLE, [IntPtr]($style -band (-bnot $WS_EX_LAYERED)))
    return
  }
  [void]$Api::SetWindowLongPtr($hwnd, $GWL_EXSTYLE, [IntPtr]($style -bor $WS_EX_LAYERED))
  if (-not $Api::SetLayeredWindowAttributes($hwnd, 0, [byte][math]::Round(255 * $percent / 100), $LWA_ALPHA)) {
    throw "Windows refused the transparency for that window."
  }
}

if ($List) {
  $windows | ForEach-Object { '{0,4}%  {1}' -f (Get-Opacity $_.Handle), $_.Title }
  exit 0
}

# No switch and no -Opacity given: toggle on what the first window shows now.
$target = if ($Off) { 100 }
  elseif ($PSBoundParameters.ContainsKey('Opacity')) { $Opacity }
  elseif ((Get-Opacity $windows[0].Handle) -lt 100) { 100 }
  else { $Opacity }

foreach ($win in $windows) { Set-Opacity $win.Handle $target }
Write-Host ($(if ($target -ge 100) { "Claude is solid again ($($windows.Count) window(s))." } else { "Claude is now $target% opaque ($($windows.Count) window(s)). Run with -Off to undo." }))
