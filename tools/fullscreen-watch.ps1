# Fullscreen / game watcher: one long-lived process, polls the foreground window.
# Emits a single JSON line on state change:
#   {"fs":true,"wpid":1234,"proc":"game","title":"..."}
#   {"fs":false}
param(
  [int]$IntervalMs = 3000,
  [int]$ParentPid = 0
)

$ErrorActionPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

$src = @'
using System;
using System.Runtime.InteropServices;
using System.Text;

public static class FsWin {
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
  [StructLayout(LayoutKind.Sequential)] public struct MONITORINFO { public int cbSize; public RECT rcMonitor; public RECT rcWork; public uint dwFlags; }

  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern IntPtr GetDesktopWindow();
  [DllImport("user32.dll")] public static extern IntPtr GetShellWindow();
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT r);
  [DllImport("user32.dll")] public static extern IntPtr MonitorFromWindow(IntPtr hWnd, uint flags);
  [DllImport("user32.dll")] public static extern bool GetMonitorInfo(IntPtr hMon, ref MONITORINFO mi);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr hWnd, StringBuilder s, int n);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetClassName(IntPtr hWnd, StringBuilder s, int n);
}
'@

try { Add-Type -TypeDefinition $src -ErrorAction Stop } catch { exit 1 }

# desktop / taskbar / start menu / IME windows that pretend to be fullscreen
$classBlack = @(
  'Progman', 'WorkerW', 'Shell_TrayWnd', 'Shell_SecondaryTrayWnd',
  'Windows.UI.Core.CoreWindow', 'MultitaskingViewFrame', 'ForegroundStaging', 'SysShadow'
)
$procBlack = @(
  'explorer', 'dwm', 'SearchHost', 'StartMenuExperienceHost', 'ShellExperienceHost',
  'TextInputHost', 'LockApp', 'powershell', 'pwsh', 'conhost', 'electron'
)

function Get-FsState {
  $h = [FsWin]::GetForegroundWindow()
  if ($h -eq [IntPtr]::Zero) { return $null }
  if ($h -eq [FsWin]::GetDesktopWindow()) { return $null }
  if ($h -eq [FsWin]::GetShellWindow()) { return $null }

  $cls = New-Object System.Text.StringBuilder 256
  [void][FsWin]::GetClassName($h, $cls, 256)
  if ($classBlack -contains $cls.ToString()) { return $null }

  $r = New-Object FsWin+RECT
  if (-not [FsWin]::GetWindowRect($h, [ref]$r)) { return $null }

  $mon = [FsWin]::MonitorFromWindow($h, 2)
  $mi = New-Object FsWin+MONITORINFO
  $mi.cbSize = [System.Runtime.InteropServices.Marshal]::SizeOf($mi)
  if (-not [FsWin]::GetMonitorInfo($mon, [ref]$mi)) { return $null }

  $w = $r.Right - $r.Left
  $ht = $r.Bottom - $r.Top
  $mw = $mi.rcMonitor.Right - $mi.rcMonitor.Left
  $mh = $mi.rcMonitor.Bottom - $mi.rcMonitor.Top
  $full = ([math]::Abs($w - $mw) -le 2) -and ([math]::Abs($ht - $mh) -le 2) -and
          ([math]::Abs($r.Left - $mi.rcMonitor.Left) -le 2) -and ([math]::Abs($r.Top - $mi.rcMonitor.Top) -le 2)
  if (-not $full) { return $null }

  $wpid = 0
  [void][FsWin]::GetWindowThreadProcessId($h, [ref]$wpid)
  $sb = New-Object System.Text.StringBuilder 256
  [void][FsWin]::GetWindowText($h, $sb, 256)
  return [pscustomobject]@{ hwnd = $h.ToInt64(); wpid = $wpid; title = $sb.ToString() }
}

$prev = ''
$nameCache = @{}

while ($true) {
  if ($ParentPid -gt 0) {
    if (-not (Get-Process -Id $ParentPid -ErrorAction SilentlyContinue)) { break }
  }

  $st = Get-FsState
  $line = '{"fs":false}'
  if ($st) {
    $pname = $nameCache[$st.wpid]
    if (-not $pname) {
      $proc = Get-Process -Id $st.wpid -ErrorAction SilentlyContinue
      if ($proc) { $pname = $proc.ProcessName } else { $pname = 'unknown' }
      $nameCache[$st.wpid] = $pname
    }
    if (-not ($procBlack -contains $pname)) {
      $title = $st.title -replace '\\', '\\\\' -replace '"', '\"'
      $line = '{"fs":true,"wpid":' + $st.wpid + ',"proc":"' + $pname + '","title":"' + $title + '"}'
    }
  }

  if ($line -ne $prev) {
    $prev = $line
    [Console]::Out.WriteLine($line)
    [Console]::Out.Flush()
  }

  Start-Sleep -Milliseconds $IntervalMs
}
