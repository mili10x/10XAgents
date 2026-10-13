using System;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Windows;

namespace TenXMultiSpace
{
    public partial class App : System.Windows.Application
    {
        public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);

        [DllImport("user32.dll")]
        private static extern bool SetForegroundWindow(IntPtr hWnd);

        [DllImport("user32.dll")]
        private static extern bool ShowWindowAsync(IntPtr hWnd, int nCmdShow);

        [DllImport("user32.dll")]
        private static extern bool IsIconic(IntPtr hWnd);

        [DllImport("user32.dll")]
        private static extern bool IsWindowVisible(IntPtr hWnd);

        [DllImport("user32.dll")]
        private static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);

        [DllImport("user32.dll")]
        private static extern IntPtr GetThreadDesktop(uint dwThreadId);

        [DllImport("kernel32.dll")]
        private static extern uint GetCurrentThreadId();

        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        private static extern bool GetUserObjectInformation(IntPtr hObj, int nIndex, StringBuilder pvInfo, int nLength, out int lpnLengthNeeded);

        [DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
        private static extern IntPtr OpenDesktop(string lpszDesktop, uint dwFlags, bool fInherit, uint dwDesiredAccess);

        [DllImport("user32.dll", SetLastError = true)]
        private static extern bool EnumDesktopWindows(IntPtr hDesktop, EnumWindowsProc lpfn, IntPtr lParam);

        [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
        private struct STARTUPINFO
        {
            public int cb;
            public string lpReserved;
            public string lpDesktop;
            public string lpTitle;
            public int dwX, dwY, dwXSize, dwYSize, dwXCountChars, dwYCountChars, dwFillAttribute, dwFlags;
            public short wShowWindow, cbReserved2;
            public IntPtr lpReserved2, hStdInput, hStdOutput, hStdError;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct PROCESS_INFORMATION
        {
            public IntPtr hProcess, hThread;
            public int dwProcessId, dwThreadId;
        }

        [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
        private static extern bool CreateProcessW(
            string lpApplicationName,
            StringBuilder lpCommandLine,
            IntPtr lpProcessAttributes,
            IntPtr lpThreadAttributes,
            bool bInheritHandles,
            uint dwCreationFlags,
            IntPtr lpEnvironment,
            string lpCurrentDirectory,
            ref STARTUPINFO lpStartupInfo,
            out PROCESS_INFORMATION lpProcessInformation);

        private const int SW_SHOWNORMAL = 1;
        private const int SW_RESTORE = 9;
        private const int UOI_NAME = 2;

        protected override void OnStartup(StartupEventArgs e)
        {
            try
            {
                // 1. If launched on a hidden sandbox desktop (e.g. exebox-*), relaunch onto Winsta0\Default so the user sees the window
                string currentDesktop = GetCurrentDesktopName();
                if (!string.IsNullOrEmpty(currentDesktop) &&
                    !string.Equals(currentDesktop, "Default", StringComparison.OrdinalIgnoreCase) &&
                    Environment.GetEnvironmentVariable("TENX_SKIP_DESKTOP_RELAUNCH") != "1")
                {
                    string? exePath = Environment.ProcessPath;
                    if (!string.IsNullOrEmpty(exePath) && File.Exists(exePath))
                    {
                        var si = new STARTUPINFO();
                        si.cb = Marshal.SizeOf(si);
                        si.lpDesktop = @"Winsta0\Default";
                        si.dwFlags = 1; // STARTF_USESHOWWINDOW
                        si.wShowWindow = SW_SHOWNORMAL;

                        var cmd = new StringBuilder($"\"{exePath}\"");
                        string workDir = Path.GetDirectoryName(exePath) ?? AppDomain.CurrentDomain.BaseDirectory;
                        if (CreateProcessW(exePath, cmd, IntPtr.Zero, IntPtr.Zero, false, 0, IntPtr.Zero, workDir, ref si, out _))
                        {
                            Environment.Exit(0);
                            return;
                        }
                    }
                }

                // 2. Check existing 10XMultiSpace processes
                int currentPid = Environment.ProcessId;
                IntPtr hDefaultDesk = OpenDesktop("Default", 0, false, 0x01FF);
                var existing = Process.GetProcessesByName("10XMultiSpace");
                foreach (var proc in existing)
                {
                    if (proc.Id == currentPid)
                        continue;

                    try
                    {
                        IntPtr visibleHwnd = FindVisibleWindowOnDesktop(hDefaultDesk, proc.Id);
                        if (visibleHwnd != IntPtr.Zero)
                        {
                            // Existing visible window on user's Default desktop: bring to front and exit duplicate
                            ShowWindowAsync(visibleHwnd, IsIconic(visibleHwnd) ? SW_RESTORE : SW_SHOWNORMAL);
                            SetForegroundWindow(visibleHwnd);
                            Environment.Exit(0);
                            return;
                        }
                        else
                        {
                            // Headless/zombie instance: kill only that process (not child apps)
                            proc.Kill(false);
                            proc.WaitForExit(1500);
                        }
                    }
                    catch { }
                }
            }
            catch { }

            base.OnStartup(e);
        }

        private static string GetCurrentDesktopName()
        {
            try
            {
                IntPtr hDesk = GetThreadDesktop(GetCurrentThreadId());
                if (hDesk == IntPtr.Zero)
                    return string.Empty;

                var sb = new StringBuilder(256);
                if (GetUserObjectInformation(hDesk, UOI_NAME, sb, sb.Capacity, out _))
                    return sb.ToString();
            }
            catch { }
            return string.Empty;
        }

        private static IntPtr FindVisibleWindowOnDesktop(IntPtr hDesktop, int targetPid)
        {
            IntPtr found = IntPtr.Zero;
            if (hDesktop == IntPtr.Zero)
                return found;

            try
            {
                EnumDesktopWindows(hDesktop, (hWnd, _) =>
                {
                    GetWindowThreadProcessId(hWnd, out uint winPid);
                    if (winPid == (uint)targetPid && IsWindowVisible(hWnd))
                    {
                        found = hWnd;
                        return false;
                    }
                    return true;
                }, IntPtr.Zero);
            }
            catch { }
            return found;
        }
    }
}
