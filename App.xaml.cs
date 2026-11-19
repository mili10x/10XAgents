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
        private System.Threading.Mutex? _instance;
        private bool _ownsInstance;
        private System.Threading.EventWaitHandle? _showWindow;
        private System.Threading.RegisteredWaitHandle? _showRegistration;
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
        private const int SW_SHOWMAXIMIZED = 3;
        private const int SW_RESTORE = 9;
        private const int UOI_NAME = 2;

        protected override void OnStartup(StartupEventArgs e)
        {
            bool background=Array.Exists(e.Args,arg=>arg=="--mcp-background");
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
                        si.wShowWindow = background ? (short)0 : (short)SW_SHOWMAXIMIZED;

                        var cmd = new StringBuilder($"\"{exePath}\"");
                        foreach (var arg in e.Args) cmd.Append(' ').Append(QuoteArgument(arg));
                        string workDir = Path.GetDirectoryName(exePath) ?? AppDomain.CurrentDomain.BaseDirectory;
                        if (CreateProcessW(exePath, cmd, IntPtr.Zero, IntPtr.Zero, false, 0, IntPtr.Zero, workDir, ref si, out _))
                        {
                            Environment.Exit(0);
                            return;
                        }
                    }
                }

            }
            catch { }

            var argumentIndex=Array.IndexOf(e.Args,"--data-root");
            var dataRoot=argumentIndex>=0&&argumentIndex+1<e.Args.Length?Path.GetFullPath(e.Args[argumentIndex+1]):Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"10XAgents");
            var identity=Convert.ToHexString(System.Security.Cryptography.SHA256.HashData(Encoding.UTF8.GetBytes(Path.TrimEndingDirectorySeparator(dataRoot).ToLowerInvariant())));
            _showWindow=new System.Threading.EventWaitHandle(false,System.Threading.EventResetMode.AutoReset,"Local\\10XAgents-Show-"+identity);
            _instance=new System.Threading.Mutex(false,"Local\\10XAgents-"+identity);
            try{_ownsInstance=_instance.WaitOne(0);}
            catch(System.Threading.AbandonedMutexException){_ownsInstance=true;}
            if(!_ownsInstance)
            {
                if(!background)_showWindow.Set();
                Shutdown();return;
            }
            base.OnStartup(e);
            var window=new MainWindow();
            MainWindow=window;
            _showRegistration=System.Threading.ThreadPool.RegisterWaitForSingleObject(_showWindow,(_,_)=>{
                if(!Dispatcher.HasShutdownStarted)Dispatcher.BeginInvoke(new Action(window.ShowAccessCenter));
            },null,System.Threading.Timeout.Infinite,false);
            if(background)window.StartBackground();else window.ShowAccessCenter();
        }

        protected override void OnExit(ExitEventArgs e)
        {
            _showRegistration?.Unregister(null);
            _showWindow?.Dispose();
            if(_ownsInstance)_instance?.ReleaseMutex();
            _instance?.Dispose();
            base.OnExit(e);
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

        private static string QuoteArgument(string value)
        {
            var result=new StringBuilder("\"");
            var slashes=0;
            foreach(var c in value)
            {
                if(c=='\\'){slashes++;continue;}
                if(c=='"')result.Append('\\',slashes*2+1).Append(c);
                else result.Append('\\',slashes).Append(c);
                slashes=0;
            }
            return result.Append('\\',slashes*2).Append('"').ToString();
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
