// Compiled by Windows PowerShell 5.1. No hooks or changes to game files.
// The observer emits only stage names, never titles or typed characters.
using System;
using System.IO;
using System.Text;
using System.Text.RegularExpressions;
using System.Diagnostics;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Threading;

namespace SmartLaunch {
  public class Window {
    public IntPtr Handle;
    public int Pid, Width, Height;
    public string Exe = "", Title = "";
    public bool Full, Dialog, Store, Minimized, Foreground;
    public bool Same(Window w) { return w != null && Handle == w.Handle && Pid == w.Pid; }
  }

  // This state machine has no Windows dependencies. Time is monotonic milliseconds.
  public class Tracker {
    static readonly Regex setup = new Regex(@"launcher|configurator|configuration|\b(settings|options|setup|updater|login|sign in|install|patcher)\b", RegexOptions.IgnoreCase);
    static readonly Regex splash = new Regex(@"splash|bootstrap|easyanticheat|crashreport|crashpad|crashhandler", RegexOptions.IgnoreCase);
    readonly bool show;
    Window first, candidate, playing, manual, retired;
    long stableSince, lastPrompt = -1, lastGame, lastStore = -1;
    public string Stage = "starting";
    public Window Current;
    public Tracker(bool showLauncher) { show = showLauncher; }

    public static string Kind(Window w) {
      if (w.Store) return "store";
      if (w.Minimized) return "hidden";
      if (w.Dialog) return "launcher";
      if (splash.IsMatch(w.Exe + " " + w.Title)) return "splash";
      if (setup.IsMatch(w.Exe + " " + w.Title) || Regex.IsMatch(w.Exe, @"(config|setup|options|settings)\.exe$", RegexOptions.IgnoreCase)) return "launcher";
      if (w.Full) return "game";
      if (w.Width < 640 || w.Height < 360) return "small";
      return "window";
    }

    public void Assist(long now) {
      // Manual correction applies only to this window, never its successors.
      if (Stage != "playing" || playing == null) return;
      manual = playing;
      playing = candidate = null;
      lastPrompt = now;
      Stage = "launcher";
    }

    public void Confirm(long now) {
      if (Stage == "launcher" && Current != null && !Current.Store) {
        manual = null;
        playing = Current;
        lastGame = now;
        Stage = "playing";
      }
    }

    public void Update(List<Window> windows, long now) {
      Window prompt = null, best = null, store = null, existing = null;
      int score = 0;
      foreach (Window w in windows) {
        // Keep tracking an established game through Alt+Tab or a title change.
        if (w.Same(playing)) { existing = w; continue; }
        if (w.Same(retired)) continue;
        string kind = Kind(w);
        if (kind == "store") { if (w.Foreground || store == null) store = w; continue; }
        if (kind == "hidden" || kind == "splash") continue;
        if (first == null) first = w;
        if (w.Same(manual) || kind == "launcher" || (show && w.Same(first) && !w.Full)) {
          if (prompt == null || w.Foreground) prompt = w;
          continue;
        }
        int rank = kind == "game" ? 3 : kind == "window" ? 2 : 1;
        if (rank > score) { best = w; score = rank; }
      }
      if (existing != null) {
        lastGame = now;
        Current = existing;
        // A windowed bootstrapper can stay open after the real game starts.
        if (existing.Full || best == null || !best.Full) { candidate = null; return; }
      }
      if (best != null) {
        if (!best.Same(candidate) || best.Full != candidate.Full) stableSince = now;
        candidate = best;
        long age = now - stableSince;
        // A small, persistent window might be a setup panel. Allow manual
        // confirmation instead of counting the time spent looking at it.
        if (score == 1) {
          if (age >= 2500 && prompt == null) prompt = best;
        } else if (age >= (best.Full ? 400 : 2200) && (prompt == null || !prompt.Foreground || !prompt.Dialog)) {
          if (existing != null) retired = existing;
          playing = Current = best;
          Stage = "playing";
          lastGame = now;
          return;
        }
      } else candidate = null;

      if (playing != null) {
        // A launcher left running in the background must not keep a session alive.
        if (now - lastGame >= 6000) Stage = "end";
        return;
      }
      if (prompt != null) lastPrompt = now;
      if (store != null && store.Foreground && now < 300000) lastStore = now;
      Current = prompt ?? store;
      if (Current != null) Stage = "launcher";
      else if (Stage == "launcher") Stage = "loading";
      // Give a launcher time to pass control to a completely different process.
      if (lastPrompt >= 0 ? now - Math.Max(lastPrompt, lastStore) >= 45000 :
          now >= 90000 && (lastStore < 0 || now - lastStore >= 45000)) Stage = "end";
    }
  }

  public static class Watcher {
    [StructLayout(LayoutKind.Sequential)] struct Rect { public int Left, Top, Right, Bottom; }
    [StructLayout(LayoutKind.Sequential)] struct Point { public int X, Y; }
    [StructLayout(LayoutKind.Sequential)] struct Monitor { public int Size; public Rect Bounds, Work; public uint Flags; }
    delegate bool Callback(IntPtr h, IntPtr param);
    [DllImport("user32.dll")] static extern bool EnumWindows(Callback callback, IntPtr param);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out int pid);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
    [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);
    [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out Rect r);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder text, int length);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder text, int length);
    [DllImport("user32.dll")] static extern IntPtr SetThreadDpiAwarenessContext(IntPtr context);
    [DllImport("user32.dll")] static extern IntPtr MonitorFromWindow(IntPtr h, uint flags);
    [DllImport("user32.dll")] static extern IntPtr MonitorFromPoint(Point p, uint flags);
    [DllImport("user32.dll")] static extern bool GetMonitorInfo(IntPtr h, ref Monitor info);
    [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr h, int index);
    [DllImport("user32.dll")] static extern int SetWindowLong(IntPtr h, int index, int style);
    [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int w, int height, uint flags);
    [DllImport("kernel32.dll")] static extern IntPtr OpenProcess(uint access, bool inherit, int pid);
    [DllImport("kernel32.dll", CharSet=CharSet.Unicode)] static extern bool QueryFullProcessImageName(IntPtr proc, uint flags, StringBuilder path, ref int length);
    [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);

    static string Image(int pid) {
      IntPtr proc = OpenProcess(0x1000, false, pid); // PROCESS_QUERY_LIMITED_INFORMATION
      if (proc == IntPtr.Zero) return "";
      try {
        int length = 4096;
        var name = new StringBuilder(length);
        return QueryFullProcessImageName(proc, 0, name, ref length) ? name.ToString() : "";
      } finally { CloseHandle(proc); }
    }

    static bool IsClient(string store, string exe) {
      switch (store) {
        case "steam": return exe == "steam.exe" || exe == "steamwebhelper.exe";
        case "epic": return exe == "epicgameslauncher.exe" || exe == "epicwebhelper.exe";
        case "ea": return exe == "eadesktop.exe" || exe == "ealauncher.exe" || exe == "origin.exe";
        case "rockstar": return exe == "launcher.exe" || exe == "launcherpatcher.exe" || exe == "socialclubhelper.exe";
        default: return false;
      }
    }

    static List<Window> Snapshot(string root, string store) {
      var windows = new List<Window>();
      var paths = new Dictionary<int,string>();
      IntPtr focus = GetForegroundWindow();
      EnumWindows(delegate(IntPtr h, IntPtr param) {
        Rect r;
        if (!IsWindowVisible(h) || !GetWindowRect(h, out r)) return true;
        bool minimized = IsIconic(h);
        if (!minimized && (r.Right - r.Left < 120 || r.Bottom - r.Top < 65)) return true;
        int pid; GetWindowThreadProcessId(h, out pid);
        string file;
        if (!paths.TryGetValue(pid, out file)) paths[pid] = file = Image(pid);
        string exe = Path.GetFileName(file).ToLowerInvariant();
        bool client = IsClient(store, exe);
        if (!client && !file.StartsWith(root, StringComparison.OrdinalIgnoreCase)) return true;
        var text = new StringBuilder(512);
        GetClassName(h, text, text.Capacity);
        bool dialog = text.ToString() == "#32770";
        GetWindowText(h, text, text.Capacity);
        // Ignore an already-open store library behind the launch artwork.
        if (client && (minimized || (h != focus && !dialog && !Keyboard(focus)))) return true;
        Monitor m = new Monitor(); m.Size = Marshal.SizeOf(typeof(Monitor));
        bool full = GetMonitorInfo(MonitorFromWindow(h, 2), ref m) &&
          r.Left <= m.Bounds.Left && r.Top <= m.Bounds.Top && r.Right >= m.Bounds.Right && r.Bottom >= m.Bounds.Bottom;
        windows.Add(new Window { Handle=h, Pid=pid, Width=r.Right-r.Left, Height=r.Bottom-r.Top,
          Exe=exe, Title=text.ToString(), Full=full, Dialog=dialog, Store=client, Foreground=h==focus, Minimized=minimized });
        return true;
      }, IntPtr.Zero);
      return windows;
    }

    static bool Valid(Window w) {
      int pid;
      return w != null && IsWindowVisible(w.Handle) && !IsIconic(w.Handle) &&
        GetWindowThreadProcessId(w.Handle, out pid) != 0 && pid == w.Pid;
    }

    static void Place(Window w, string target, bool borderless) {
      if (!Valid(w) || w.Store) return;
      IntPtr monitor = MonitorFromWindow(w.Handle, 2);
      if (target.StartsWith("at:")) {
        var xy = target.Substring(3).Split(',');
        IntPtr chosen = MonitorFromPoint(new Point { X=int.Parse(xy[0]), Y=int.Parse(xy[1]) }, 0);
        if (chosen != IntPtr.Zero) monitor = chosen;
      }
      var m = new Monitor(); m.Size = Marshal.SizeOf(typeof(Monitor));
      Rect r;
      if (!GetMonitorInfo(monitor, ref m) || !GetWindowRect(w.Handle, out r)) return;
      if (borderless || (w.Full && monitor != MonitorFromWindow(w.Handle, 2))) {
        Rect b = m.Bounds;
        int style = GetWindowLong(w.Handle, -16);
        if (borderless && !w.Full && style != 0) SetWindowLong(w.Handle, -16, style & ~0x00CF0000);
        SetWindowPos(w.Handle, IntPtr.Zero, b.Left, b.Top, b.Right-b.Left, b.Bottom-b.Top, 0x34);
      } else if (monitor != MonitorFromWindow(w.Handle, 2)) {
        int x = Math.Max(m.Work.Left, (m.Work.Left + m.Work.Right - (r.Right-r.Left))/2);
        int y = Math.Max(m.Work.Top, (m.Work.Top + m.Work.Bottom - (r.Bottom-r.Top))/2);
        SetWindowPos(w.Handle, IntPtr.Zero, x, y, 0, 0, 0x15);
      }
    }

    [StructLayout(LayoutKind.Sequential)] struct Pad {
      public uint Packet;
      public ushort Buttons;
      public byte LT, RT;
      public short X, Y, RX, RY;
    }
    [DllImport("xinput1_4.dll")] static extern uint XInputGetState(uint player, out Pad state);
    // USB / Bluetooth Sony pads using the Windows joystick driver, without an
    // XInput mapper. The two sticks use X/Y and Z/R on standard DS4/DualSense.
    [StructLayout(LayoutKind.Sequential)] struct Joy {
      public uint Size, Flags, X, Y, Z, R, U, V, Buttons, Number, Pov, Reserved1, Reserved2;
    }
    [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)] struct Caps {
      public ushort Vendor, Product;
      [MarshalAs(UnmanagedType.ByValTStr, SizeConst=32)] public string Name;
      [MarshalAs(UnmanagedType.ByValArray, SizeConst=19)] public uint[] Values;
      [MarshalAs(UnmanagedType.ByValTStr, SizeConst=32)] public string Key;
      [MarshalAs(UnmanagedType.ByValTStr, SizeConst=260)] public string Oem;
    }
    [DllImport("winmm.dll")] static extern uint joyGetPosEx(uint id, ref Joy joy);
    [DllImport("winmm.dll", CharSet=CharSet.Unicode)] static extern uint joyGetDevCaps(UIntPtr id, out Caps caps, uint size);
    [DllImport("user32.dll")] static extern bool GetCursorPos(out Point point);
    [DllImport("user32.dll")] static extern bool SetCursorPos(int x, int y);
    [DllImport("user32.dll")] static extern IntPtr WindowFromPoint(Point point);
    [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr h, uint flags);
    [DllImport("user32.dll")] static extern void mouse_event(uint flags, uint x, uint y, int data, UIntPtr extra);

    static int sony = -1;
    static long nextCheck;
    static bool ReadPad(long now, out Pad pad) {
      for (uint i = 0; i < 4; i++) if (XInputGetState(i, out pad) == 0) return true;
      pad = new Pad();
      if (sony < 0 && now >= nextCheck) {
        nextCheck = now + 2000;
        for (uint i = 0; i < 16; i++) {
          Caps caps;
          if (joyGetDevCaps((UIntPtr)i, out caps, (uint)Marshal.SizeOf(typeof(Caps))) == 0 && caps.Vendor == 0x054c) {
            sony = (int)i;
            break;
          }
        }
      }
      if (sony < 0) return false;
      Joy j = new Joy(); j.Size = (uint)Marshal.SizeOf(typeof(Joy)); j.Flags = 0xff;
      if (joyGetPosEx((uint)sony, ref j) != 0) { sony = -1; return false; }
      pad.X = (short)(j.X - 32768);
      pad.Y = (short)(32767 - j.Y);
      pad.RY = (short)(32767 - j.R);
      pad.Buttons = (ushort)(((j.Buttons & 2)!=0 ? 0x1000 : 0) | ((j.Buttons & 4)!=0 ? 0x2000 : 0) |
        ((j.Buttons & 8)!=0 ? 0x8000 : 0) | ((j.Buttons & 512)!=0 ? 0x10 : 0) | ((j.Buttons & 1)!=0 ? 0x4000 : 0));
      return true;
    }

    public static int Speed(int value) {
      double amount = Math.Max(0, Math.Abs(value)-7000) / 25768.0;
      return amount == 0 ? 0 : Math.Sign(value) * (1 + (int)(amount * amount * 31));
    }

    static int previous = -1;
    static long scrollAt;
    static bool Keyboard(IntPtr h) {
      int pid;
      return GetWindowThreadProcessId(h, out pid) != 0 &&
        String.Equals(Image(pid), Path.Combine(Environment.SystemDirectory, "osk.exe"), StringComparison.OrdinalIgnoreCase);
    }

    static void Mouse(Tracker tracker, long now) {
      Window w = tracker.Current;
      IntPtr focus = GetForegroundWindow();
      Pad pad;
      if (!Valid(w) || (w.Handle != focus && !Keyboard(focus)) || !ReadPad(now, out pad)) {
        previous = -1;
        return;
      }
      // Ignore buttons held during the transition from the Home screen.
      int down = pad.Buttons & ~previous;
      previous = pad.Buttons;
      if ((down & 0x10) != 0 && (pad.Buttons & 0x20) == 0) { Emit("home"); stopped = true; return; }
      if ((down & 0x4000) != 0 && focus == w.Handle) { tracker.Confirm(now); return; }
      if ((down & 0x8000) != 0) {
        try {
          using (Process p = Process.Start(Path.Combine(Environment.SystemDirectory, "osk.exe"))) {}
        } catch (System.ComponentModel.Win32Exception) {}
        return;
      }
      Point pnt;
      if (!GetCursorPos(out pnt)) return;
      int dx = Speed(pad.X), dy = Speed(pad.Y);
      if (dx != 0 || dy != 0) SetCursorPos(pnt.X + dx, pnt.Y - dy);
      if ((down & 0x3000) == 0 && Math.Abs((int)pad.RY) < 14000) return;
      if (!GetCursorPos(out pnt)) return;
      IntPtr hit = GetAncestor(WindowFromPoint(pnt), 2);
      // Do not click through to an unrelated window or the desktop.
      if ((hit != w.Handle && !Keyboard(hit)) || GetForegroundWindow() != focus || !Valid(w)) return;
      if ((down & 0x3000) != 0) {
        uint button = (down & 0x1000) != 0 ? 2u : 8u;
        mouse_event(button, 0, 0, 0, UIntPtr.Zero);
        mouse_event(button*2, 0, 0, 0, UIntPtr.Zero);
      } else if (now >= scrollAt) {
        mouse_event(0x800, 0, 0, pad.RY > 0 ? 120 : -120, UIntPtr.Zero);
        scrollAt = now + 130;
      }
    }

    static volatile bool stopped, paused;
    static volatile string command;
    static void Commands() {
      string line;
      while ((line = Console.ReadLine()) != null) {
        if (line == "pause") paused = true;
        if (line == "resume") paused = false;
        if (line == "assist" || line == "play") command = line;
      }
      stopped = true;
    }
    static void Emit(string stage) { Console.WriteLine(stage); Console.Out.Flush(); }
    public static void Run(string root, string store, string target, bool show, bool mouse, bool borderless) {
      SetThreadDpiAwarenessContext(new IntPtr(-4));
      var tracker = new Tracker(show);
      var timer = Stopwatch.StartNew();
      var parent = new Thread(Commands);
      parent.IsBackground = true;
      parent.Start();
      string sent = "";
      Window placed = null;
      long next = 0;
      while (!stopped) {
        long now = timer.ElapsedMilliseconds;
        if (paused) {
          previous = -1;
          // The game can still exit while the Guide is in front.
          if (tracker.Stage == "playing" && now >= next) {
            tracker.Update(Snapshot(root, store), now);
            if (tracker.Stage == "end") break;
            next = now + 850;
          }
          Thread.Sleep(80);
          continue;
        }
        if (command != null) {
          if (command == "assist") { tracker.Assist(now); mouse = true; }
          else tracker.Confirm(now);
          command = null;
          next = 0;
        }
        if (now >= next) {
          tracker.Update(Snapshot(root, store), now);
          next = now + (tracker.Stage == "playing" ? 850 : 240);
        }
        if (tracker.Stage == "end") break;
        bool changed = sent != tracker.Stage;
        bool assist = tracker.Stage == "launcher";
        Window current = tracker.Current;
        if (changed) {
          sent = tracker.Stage;
          previous = -1;
          Emit(sent);
        }
        if ((assist || sent == "playing") && Valid(current) && (changed || !current.Same(placed))) {
          placed = current;
          previous = -1;
          if (!current.Store) {
            Place(current, target, !assist && borderless);
            if (changed) Thread.Sleep(100);
            if (!paused && Valid(current)) SetForegroundWindow(current.Handle);
          }
        }
        if (assist && mouse && !paused && !stopped) Mouse(tracker, now);
        Thread.Sleep(assist && mouse ? 16 : 90);
      }
    }
  }
}
