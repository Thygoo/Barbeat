// Copyright (c) 2024-2026 The FluentFlyout Authors
// SPDX-License-Identifier: GPL-3.0-or-later

using System.Runtime.InteropServices;
using System.Text;
using System.Windows.Threading;
using static FluentFlyout.Classes.NativeMethods;

namespace FluentFlyoutWPF.Classes;

/// <summary>
/// Reports mouse wheel movement over any taskbar. No window is involved, so focus never changes.
/// </summary>
public sealed class TaskbarScrollHook : IDisposable
{
    private static readonly NLog.Logger Logger = NLog.LogManager.GetCurrentClassLogger();

    private readonly Func<bool> _isEnabled;
    private readonly Action<int> _onScroll;
    private readonly LowLevelKeyboardProc _hookProc; // kept in a field so it isn't garbage collected
    private Dispatcher? _dispatcher;
    private IntPtr _hookId;

    /// <param name="isEnabled">Called on the hook thread for every wheel event over a taskbar.</param>
    /// <param name="onScroll">Called on the hook thread with the wheel delta (120 per notch). Must return quickly.</param>
    public TaskbarScrollHook(Func<bool> isEnabled, Action<int> onScroll)
    {
        _isEnabled = isEnabled;
        _onScroll = onScroll;
        _hookProc = HookCallback;
    }

    public void Start()
    {
        // Windows waits for the hook before it moves the cursor, so it gets a thread that's never busy with UI work
        var thread = new Thread(() =>
        {
            _dispatcher = Dispatcher.CurrentDispatcher;
            _hookId = SetWindowsHookEx(WH_MOUSE_LL, _hookProc, GetModuleHandle(null), 0);
            if (_hookId == IntPtr.Zero)
            {
                Logger.Error($"Failed to set the taskbar scroll hook, Win32Error={Marshal.GetLastWin32Error()}");
                return;
            }

            Dispatcher.Run();
            UnhookWindowsHookEx(_hookId);
        })
        {
            IsBackground = true,
            Name = "Taskbar scroll hook"
        };
        thread.SetApartmentState(ApartmentState.STA);
        thread.Start();
    }

    private IntPtr HookCallback(int nCode, IntPtr wParam, IntPtr lParam)
    {
        if (nCode >= 0 && wParam == WM_MOUSEWHEEL)
        {
            try
            {
                var info = Marshal.PtrToStructure<MSLLHOOKSTRUCT>(lParam);
                if (_isEnabled() && IsOverTaskbar(info.pt))
                {
                    _onScroll((short)(info.mouseData >> 16));
                    return 1; // handled, so Windows' own scrolling on the volume icon doesn't change it a second time
                }
            }
            catch (Exception ex)
            {
                Logger.Error(ex, "Failed to handle scrolling on the taskbar");
            }
        }

        return CallNextHookEx(_hookId, nCode, wParam, lParam);
    }

    private static bool IsOverTaskbar(POINT point)
    {
        IntPtr window = WindowFromPoint(point);
        if (window == IntPtr.Zero) return false;

        // the taskbar widget is a child of the taskbar, and has its own scroll setting
        GetWindowThreadProcessId(window, out uint processId);
        if (processId == Environment.ProcessId) return false;

        var className = new StringBuilder(64);
        GetClassName(GetAncestor(window, GA_ROOT), className, className.Capacity);
        return className.ToString() is "Shell_TrayWnd" or "Shell_SecondaryTrayWnd";
    }

    public void Dispose() => _dispatcher?.BeginInvokeShutdown(DispatcherPriority.Send);
}
