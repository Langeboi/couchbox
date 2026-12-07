# Couchbox process helper, used for Quick Resume.
#   proc.ps1 suspend <pid>          minimize the game's windows, then freeze the whole process tree
#   proc.ps1 resume <pid>           unfreeze the tree and bring the game window to the front
#   proc.ps1 close <pid> [seconds]  ask the game to close (WM_CLOSE) so emulators can save, then force it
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
