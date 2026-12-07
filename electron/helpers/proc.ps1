# Couchbox process helper, used for Quick Resume.
#   proc.ps1 suspend <pid>          minimize the game's windows, then freeze the whole process tree
#   proc.ps1 resume <pid>           unfreeze the tree and bring the game window to the front
#   proc.ps1 close <pid> [seconds]  ask the game to close (WM_CLOSE) so emulators can save, then force it
#   proc.ps1 waitgame <pid> [seconds]  wait until the game window is up and full screen
#   proc.ps1 front <pid>            bring the game window to the front
# Prints one JSON line: {"ok":true,...}
param([string]$Cmd, [int]$ProcId, [int]$Timeout = 10)

$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @"
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
public static class CbProc {
  [DllImport("ntdll.dll")] public static extern int NtSuspendProcess(IntPtr h);
  [DllImport("ntdll.dll")] public static extern int NtResumeProcess(IntPtr h);
  [DllImport("kernel32.dll")] public static extern IntPtr OpenProcess(uint access, bool inherit, int pid);
  [DllImport("kernel32.dll")] public static extern bool CloseHandle(IntPtr h);
  public delegate bool EnumProc(IntPtr hWnd, IntPtr lParam);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc cb, IntPtr lParam);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out int pid);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern IntPtr GetWindow(IntPtr hWnd, uint cmd);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int cmd);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr hWnd, uint msg, IntPtr w, IntPtr l);
  [DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
  [StructLayout(LayoutKind.Sequential)] public struct MONITORINFO { public int cbSize; public RECT rcMonitor; public RECT rcWork; public uint dwFlags; }
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT r);
  [DllImport("user32.dll")] public static extern IntPtr MonitorFromWindow(IntPtr hWnd, uint flags);
  [DllImport("user32.dll")] public static extern bool GetMonitorInfo(IntPtr hMon, ref MONITORINFO mi);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hWnd);

  /** True when the window covers its whole monitor (borderless or exclusive full screen). */
  public static bool IsFullscreen(IntPtr h) {
    RECT r; if (!GetWindowRect(h, out r) || IsIconic(h)) return false;
    var mi = new MONITORINFO(); mi.cbSize = Marshal.SizeOf(typeof(MONITORINFO));
    if (!GetMonitorInfo(MonitorFromWindow(h, 2), ref mi)) return false;
    return r.Left <= mi.rcMonitor.Left && r.Top <= mi.rcMonitor.Top && r.Right >= mi.rcMonitor.Right && r.Bottom >= mi.rcMonitor.Bottom;
  }

  public static List<IntPtr> Windows(HashSet<int> pids) {
    var list = new List<IntPtr>();
    EnumWindows((h, l) => {
      int pid; GetWindowThreadProcessId(h, out pid);
      if (pids.Contains(pid) && IsWindowVisible(h) && GetWindow(h, 4) == IntPtr.Zero) list.Add(h);
      return true;
    }, IntPtr.Zero);
    return list;
  }
  public static void Suspend(int pid) { var h = OpenProcess(0x0800, false, pid); if (h != IntPtr.Zero) { NtSuspendProcess(h); CloseHandle(h); } }
  public static void Resume(int pid) { var h = OpenProcess(0x0800, false, pid); if (h != IntPtr.Zero) { NtResumeProcess(h); CloseHandle(h); } }
  public static void Front(IntPtr h) {
    ShowWindow(h, 9);
    // Tapping Alt lets a background process take the foreground.
    keybd_event(0x12, 0, 0, UIntPtr.Zero); keybd_event(0x12, 0, 2, UIntPtr.Zero);
    SetForegroundWindow(h);
  }
}
"@

function Get-Tree([int]$root) {
  $all = Get-CimInstance Win32_Process -Property ProcessId, ParentProcessId
  $set = New-Object 'System.Collections.Generic.HashSet[int]'
  [void]$set.Add($root)
  do {
    $added = $false
    foreach ($p in $all) {
      if ($set.Contains([int]$p.ParentProcessId) -and -not $set.Contains([int]$p.ProcessId)) { [void]$set.Add([int]$p.ProcessId); $added = $true }
    }
  } while ($added)
  return , $set
}

$tree = Get-Tree $ProcId
switch ($Cmd) {
  'suspend' {
    foreach ($h in [CbProc]::Windows($tree)) { [void][CbProc]::ShowWindow($h, 6) }
    Start-Sleep -Milliseconds 350
    foreach ($p in $tree) { [CbProc]::Suspend($p) }
    @{ ok = $true; pids = @($tree) } | ConvertTo-Json -Compress
  }
  'resume' {
    foreach ($p in $tree) { [CbProc]::Resume($p) }
    Start-Sleep -Milliseconds 150
    $wins = [CbProc]::Windows($tree)
    foreach ($h in $wins) { [CbProc]::Front($h) }
    @{ ok = $true; windows = $wins.Count } | ConvertTo-Json -Compress
  }
  'waitgame' {
    # Couchbox keeps its loading screen on top until this returns, so the emulator's own UI is never seen.
    $deadline = (Get-Date).AddSeconds($Timeout)
    $firstSeen = $null; $stable = 0; $full = $false
    while ((Get-Date) -lt $deadline) {
      if (-not (Get-Process -Id $ProcId -ErrorAction SilentlyContinue)) { break }
      $wins = [CbProc]::Windows((Get-Tree $ProcId))
      if ($wins.Count -gt 0 -and -not $firstSeen) { $firstSeen = Get-Date }
      if (@($wins | Where-Object { [CbProc]::IsFullscreen($_) }).Count -gt 0) { $stable++ } else { $stable = 0 }
      if ($stable -ge 3) { $full = $true; break }
      # Some games render in a window: accept any window after a grace period.
      if ($firstSeen -and ((Get-Date) - $firstSeen).TotalSeconds -ge 12) { break }
      Start-Sleep -Milliseconds 250
    }
    @{ ok = $true; fullscreen = $full } | ConvertTo-Json -Compress
  }
  'front' {
    foreach ($h in [CbProc]::Windows($tree)) { [CbProc]::Front($h) }
    @{ ok = $true } | ConvertTo-Json -Compress
  }
  'close' {
    # A suspended game can't process WM_CLOSE, so wake it first.
    foreach ($p in $tree) { [CbProc]::Resume($p) }
    foreach ($h in [CbProc]::Windows($tree)) { [void][CbProc]::PostMessage($h, 0x0010, [IntPtr]::Zero, [IntPtr]::Zero) }
    $deadline = (Get-Date).AddSeconds($Timeout)
    while ((Get-Date) -lt $deadline -and (Get-Process -Id $ProcId -ErrorAction SilentlyContinue)) { Start-Sleep -Milliseconds 250 }
    $forced = $false
    if (Get-Process -Id $ProcId -ErrorAction SilentlyContinue) { & taskkill /PID $ProcId /T /F | Out-Null; $forced = $true }
    @{ ok = $true; forced = $forced } | ConvertTo-Json -Compress
  }
}
