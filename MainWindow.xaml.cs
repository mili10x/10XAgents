using System;
using System.Drawing;
using System.IO;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;
using TenXMultiSpace.Models;
using TenXMultiSpace.Services;

namespace TenXMultiSpace
{
    public partial class MainWindow : Window
    {
        private readonly IsolationEngine _engine;
        private NotifyIcon? _trayIcon;
        private bool _forceExit;

        public MainWindow()
        {
            InitializeComponent();
            _engine = new IsolationEngine();
            try
            {
                string icoPath = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "app-icon.ico");
                if (File.Exists(icoPath))
                {
                    Icon = System.Windows.Media.Imaging.BitmapFrame.Create(new Uri(icoPath, UriKind.Absolute));
                }
            }
            catch { }
            InitializeSystemTray();
            Loaded += MainWindow_Loaded;
            Closing += MainWindow_Closing;
        }

        private void InitializeSystemTray()
        {
            try
            {
                string icoPath = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "app-icon.ico");
                Icon trayIco = File.Exists(icoPath) ? new Icon(icoPath) : SystemIcons.Shield;
                _trayIcon = new NotifyIcon
                {
                    Text = "10X MultiSpace — Codex & Antigravity Switchboard",
                    Icon = trayIco,
                    Visible = true
                };

                var menu = new ContextMenuStrip();
                menu.Items.Add("باز کردن داشبورد 10X MultiSpace", null, (_, _) => ShowMainWindow());
                menu.Items.Add(new ToolStripSeparator());

                foreach (var p in _engine.LoadProfiles())
                {
                    var profileCopy = p;
                    menu.Items.Add($"🚀 اجرای {profileCopy.Name}", null, (_, _) =>
                    {
                        _engine.LaunchProfile(profileCopy.Id);
                    });
                }

                menu.Items.Add(new ToolStripSeparator());
                menu.Items.Add("خروج کامل از برنامه", null, (_, _) =>
                {
                    _forceExit = true;
                    if (_trayIcon != null) _trayIcon.Visible = false;
                    System.Windows.Application.Current.Shutdown();
                });

                _trayIcon.ContextMenuStrip = menu;
                _trayIcon.DoubleClick += (_, _) => ShowMainWindow();
            }
            catch { }
        }

        private void ShowMainWindow()
        {
            Show();
            if (WindowState == WindowState.Minimized)
                WindowState = WindowState.Normal;
            Activate();
        }

        private void MainWindow_Closing(object? sender, System.ComponentModel.CancelEventArgs e)
        {
            if (!_forceExit)
            {
                // Allow normal close on Alt+F4 or X button, but dispose tray cleanly
                if (_trayIcon != null)
                {
                    _trayIcon.Visible = false;
                    _trayIcon.Dispose();
                    _trayIcon = null;
                }
            }
        }

        [System.Runtime.InteropServices.DllImport("user32.dll")]
        private static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);

        [System.Runtime.InteropServices.DllImport("user32.dll")]
        private static extern bool SetForegroundWindow(IntPtr hWnd);

        private const int SW_SHOWNORMAL = 1;

        private async void MainWindow_Loaded(object sender, RoutedEventArgs e)
        {
            string logFile = Path.Combine(_engine.StorageRoot, "startup.log");
            try
            {
                // Force window visibility even if parent shell passed SW_HIDE
                var hwnd = new System.Windows.Interop.WindowInteropHelper(this).Handle;
                if (hwnd != IntPtr.Zero)
                {
                    ShowWindow(hwnd, SW_SHOWNORMAL);
                    SetForegroundWindow(hwnd);
                }
                WindowState = WindowState.Normal;
                Activate();
                Topmost = true;
                Topmost = false;
                Focus();

                File.WriteAllText(logFile, $"[{DateTime.Now:HH:mm:ss}] MainWindow_Loaded started (HWND={hwnd})\n");
                string webViewDataDir = Path.Combine(
                    Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                    "10XMultiSpace",
                    "WebView2Cache");
                Directory.CreateDirectory(webViewDataDir);

                var env = await CoreWebView2Environment.CreateAsync(null, webViewDataDir);
                await MainWebView.EnsureCoreWebView2Async(env);
                File.AppendAllText(logFile, $"[{DateTime.Now:HH:mm:ss}] CoreWebView2 initialized\n");

                MainWebView.CoreWebView2.Settings.IsStatusBarEnabled = false;
                MainWebView.CoreWebView2.Settings.AreDefaultContextMenusEnabled = false;
                MainWebView.CoreWebView2.WebMessageReceived += CoreWebView2_WebMessageReceived;

                MainWebView.CoreWebView2.NavigationCompleted += async (_, navArgs) =>
                {
                    File.AppendAllText(logFile, $"[{DateTime.Now:HH:mm:ss}] NavigationCompleted Success={navArgs.IsSuccess}\n");
                    string? captureTarget = Environment.GetEnvironmentVariable("TENX_CAPTURE_PATH");
                    if (!string.IsNullOrWhiteSpace(captureTarget))
                    {
                        await Task.Delay(3500);
                        try
                        {
                            string? dir = Path.GetDirectoryName(captureTarget);
                            if (!string.IsNullOrEmpty(dir) && Directory.Exists(dir))
                            {
                                using var fs = new FileStream(captureTarget, FileMode.Create, FileAccess.Write);
                                await MainWebView.CoreWebView2.CapturePreviewAsync(CoreWebView2CapturePreviewImageFormat.Png, fs);
                                File.AppendAllText(logFile, $"[{DateTime.Now:HH:mm:ss}] Preview captured to {captureTarget}\n");
                            }
                        }
                        catch (Exception capEx)
                        {
                            File.AppendAllText(logFile, $"[{DateTime.Now:HH:mm:ss}] CapturePreview error: {capEx.Message}\n");
                        }
                    }
                };

                string uiPath = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "UI", "index.html");
                if (File.Exists(uiPath))
                {
                    MainWebView.CoreWebView2.Navigate(new Uri(uiPath).AbsoluteUri);
                }
                else
                {
                    MainWebView.NavigateToString("<h2 style='color:white;font-family:sans-serif;padding:24px;'>UI/index.html not found</h2>");
                }
            }
            catch (Exception ex)
            {
                File.AppendAllText(logFile, $"[{DateTime.Now:HH:mm:ss}] Error: {ex}\n");
            }
        }

        private async void CoreWebView2_WebMessageReceived(object? sender, CoreWebView2WebMessageReceivedEventArgs e)
        {
            try
            {
                string raw = e.TryGetWebMessageAsString();
                if (string.IsNullOrWhiteSpace(raw))
                    return;

                var req = JObject.Parse(raw);
                string action = req["action"]?.ToString() ?? string.Empty;
                string reqId = req["reqId"]?.ToString() ?? string.Empty;
                string profileId = req["profileId"]?.ToString() ?? string.Empty;
                string actionLog = Path.Combine(_engine.StorageRoot, "action.log");
                if (action != "get_overview")
                {
                    try { File.AppendAllText(actionLog, $"[{DateTime.Now:yyyy-MM-dd HH:mm:ss}] Action={action} ProfileId={profileId}\n"); } catch { }
                }

                switch (action)
                {
                    case "get_overview":
                    {
                        var overview = await Task.Run(() => _engine.GetSystemOverview());
                        SendResponse(reqId, true, "OK", overview);
                        break;
                    }

                    case "launch_profile":
                    {
                        var res = await Task.Run(() => _engine.LaunchProfile(profileId));
                        try { File.AppendAllText(actionLog, $"[{DateTime.Now:yyyy-MM-dd HH:mm:ss}] LaunchResult ProfileId={profileId} Ok={res.ok} Pid={res.pid} Msg={res.message}\n"); } catch { }
                        var overview = await Task.Run(() => _engine.GetSystemOverview());
                        SendResponse(reqId, res.ok, res.message, overview);
                        break;
                    }

                    case "stop_profile":
                    {
                        var res = await Task.Run(() => _engine.StopProfile(profileId));
                        var overview = await Task.Run(() => _engine.GetSystemOverview());
                        SendResponse(reqId, res.ok, res.message, overview);
                        break;
                    }

                    case "focus_profile":
                    {
                        var res = _engine.FocusProfileWindow(profileId);
                        SendResponse(reqId, res.ok, res.message, null);
                        break;
                    }

                    case "open_terminal":
                    {
                        var res = _engine.OpenIsolatedTerminal(profileId);
                        SendResponse(reqId, res.ok, res.message, null);
                        break;
                    }

                    case "open_browser":
                    {
                        string? url = req["url"]?.ToString();
                        var res = await Task.Run(() => _engine.OpenIsolatedBrowser(profileId, url));
                        var overview = await Task.Run(() => _engine.GetSystemOverview());
                        SendResponse(reqId, res.ok, res.message, overview);
                        break;
                    }

                    case "isolated_oauth_login":
                    {
                        var res = await Task.Run(() => _engine.StartDirectIsolatedOAuthLogin(profileId));
                        var overview = await Task.Run(() => _engine.GetSystemOverview());
                        SendResponse(reqId, res.ok, res.message, overview);
                        break;
                    }

                    case "clone_host_auth":
                    {
                        var res = await Task.Run(() => _engine.CloneHostAuthToProfile(profileId));
                        var overview = await Task.Run(() => _engine.GetSystemOverview());
                        SendResponse(reqId, res.ok, res.message, overview);
                        break;
                    }

                    case "clear_auth":
                    {
                        var res = await Task.Run(() => _engine.ClearProfileAuth(profileId));
                        var overview = await Task.Run(() => _engine.GetSystemOverview());
                        SendResponse(reqId, res.ok, res.message, overview);
                        break;
                    }

                    case "save_profile":
                    {
                        var profileObj = req["profile"]?.ToObject<IsolatedProfile>();
                        if (profileObj == null)
                        {
                            SendResponse(reqId, false, "اطلاعات پروفایل نامعتبر است.", null);
                            break;
                        }
                        var res = await Task.Run(() => _engine.SaveProfile(profileObj));
                        var overview = await Task.Run(() => _engine.GetSystemOverview());
                        SendResponse(reqId, res.ok, res.message, overview);
                        break;
                    }

                    case "delete_profile":
                    {
                        bool deleteDisk = req["deleteDisk"]?.Value<bool>() ?? false;
                        var res = await Task.Run(() => _engine.DeleteProfile(profileId, deleteDisk));
                        var overview = await Task.Run(() => _engine.GetSystemOverview());
                        SendResponse(reqId, res.ok, res.message, overview);
                        break;
                    }

                    case "open_folder":
                    {
                        _engine.OpenProfileFolder(profileId);
                        SendResponse(reqId, true, "پوشه پروفایل در Explorer باز شد.", null);
                        break;
                    }

                    case "pick_folder":
                    {
                        using var dialog = new FolderBrowserDialog
                        {
                            Description = "انتخاب پوشه پروژه پیش‌فرض (Workspace)",
                            UseDescriptionForTitle = true,
                            SelectedPath = @"E:\project-library-v1\projects"
                        };
                        var dr = dialog.ShowDialog();
                        string picked = dr == System.Windows.Forms.DialogResult.OK ? dialog.SelectedPath : string.Empty;
                        SendResponse(reqId, true, "OK", new { path = picked });
                        break;
                    }

                    case "unify_list_tasks":
                    {
                        var argsList = new System.Collections.Generic.List<string> { "tasks" };
                        if (!string.IsNullOrWhiteSpace(profileId))
                        {
                            argsList.Add("--profile");
                            argsList.Add(profileId);
                        }
                        var (ok, output) = await RunUnifyCliAsync(argsList.ToArray());
                        object? parsed = null;
                        try { parsed = JToken.Parse(output); } catch { parsed = output; }
                        SendResponse(reqId, ok, ok ? "OK" : output, new { tasks = parsed });
                        break;
                    }

                    case "unify_send_task":
                    {
                        string message = req["message"]?.ToString() ?? string.Empty;
                        string projectPath = req["projectPath"]?.ToString() ?? @"E:\project-library-v1\projects\21-10X-MultiSpace";
                        string? threadId = req["threadId"]?.ToString();

                        var argsList = new System.Collections.Generic.List<string>
                        {
                            "send",
                            "--profile", profileId,
                            "--project", projectPath,
                            "--message", message
                        };
                        if (!string.IsNullOrWhiteSpace(threadId))
                        {
                            argsList.Add("--thread");
                            argsList.Add(threadId);
                        }

                        var (ok, output) = await RunUnifyCliAsync(argsList.ToArray());
                        object? parsed = null;
                        try { parsed = JToken.Parse(output); } catch { parsed = output; }
                        SendResponse(reqId, ok, ok ? "تسک اجرا شد و پاسخ دریافت گردید." : output, new { task = parsed });
                        break;
                    }
                }
            }
            catch (Exception ex)
            {
                SendResponse("err", false, $"خطای داخلی: {ex.Message}", null);
            }
        }

        private async Task<(bool ok, string output)> RunUnifyCliAsync(string[] cliArgs)
        {
            return await Task.Run(() =>
            {
                try
                {
                    string scriptPath = Path.Combine(_engine.StorageRoot, "codebase", "unify", "multispace-unify.mjs");
                    var psi = new System.Diagnostics.ProcessStartInfo
                    {
                        FileName = "node",
                        UseShellExecute = false,
                        CreateNoWindow = true,
                        RedirectStandardOutput = true,
                        RedirectStandardError = true,
                        StandardOutputEncoding = System.Text.Encoding.UTF8,
                        StandardErrorEncoding = System.Text.Encoding.UTF8
                    };
                    psi.ArgumentList.Add(scriptPath);
                    foreach (var a in cliArgs)
                    {
                        psi.ArgumentList.Add(a);
                    }

                    using var proc = System.Diagnostics.Process.Start(psi);
                    if (proc == null)
                        return (false, "امکان اجرای Node.js برای Unify وجود ندارد.");

                    string stdout = proc.StandardOutput.ReadToEnd();
                    string stderr = proc.StandardError.ReadToEnd();
                    proc.WaitForExit(120000);
                    if (proc.ExitCode == 0 && !string.IsNullOrWhiteSpace(stdout))
                        return (true, stdout.Trim());

                    return (false, !string.IsNullOrWhiteSpace(stderr) ? stderr.Trim() : stdout.Trim());
                }
                catch (Exception ex)
                {
                    return (false, ex.Message);
                }
            });
        }

        private void SendResponse(string reqId, bool ok, string message, object? data)
        {
            Dispatcher.Invoke(() =>
            {
                if (MainWebView?.CoreWebView2 == null)
                    return;

                var payload = new
                {
                    reqId,
                    ok,
                    message,
                    data
                };
                string json = JsonConvert.SerializeObject(payload);
                MainWebView.CoreWebView2.PostWebMessageAsJson(json);
            });
        }
    }
}
