using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;
using TenXMultiSpace.Models;
using TenXMultiSpace.Services;
using TenXAccess.Core;

namespace TenXMultiSpace
{
    public partial class MainWindow : Window
    {
        private IsolationEngine? _accountEngine;
        private IsolationEngine _engine => _accountEngine ??= new IsolationEngine(_dataRoot);
        private readonly SemaphoreSlim _accountInput = new(1,1);
        private NotifyIcon? _trayIcon;
        private Process? _runtime;
        private int _runtimePort;
        private readonly string _dataRoot;
        private readonly string _startupLog;
        private bool _closing;
        public MainWindow()
        {
            InitializeComponent();
            var args=Environment.GetCommandLineArgs();
            var i=Array.IndexOf(args,"--data-root");
            _dataRoot=i>=0&&i+1<args.Length ? Path.GetFullPath(args[i+1]) : Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"10XAgents");
            Directory.CreateDirectory(_dataRoot);
            _startupLog=Path.Combine(_dataRoot,"host.log");
            try
            {
                var icoPath=Path.Combine(AppContext.BaseDirectory,"app-icon.ico");
                if(File.Exists(icoPath)) Icon=System.Windows.Media.Imaging.BitmapFrame.Create(new Uri(icoPath));
                _trayIcon=new NotifyIcon{Text="10XAgents",Icon=File.Exists(icoPath)?new Icon(icoPath):SystemIcons.Application,Visible=true};
                var menu=new ContextMenuStrip();
                menu.Items.Add("باز کردن 10XAgents",null,(_,_)=>{Show();WindowState=WindowState.Maximized;Activate();});
                menu.Items.Add("خروج",null,(_,_)=>Close());
                _trayIcon.ContextMenuStrip=menu;
                _trayIcon.DoubleClick+=(_,_)=>{Show();WindowState=WindowState.Maximized;Activate();};
            }
            catch{ }
            Loaded+=MainWindow_Loaded;
            SourceInitialized+=(_,_)=>ApplyDarkTitleBar(new System.Windows.Interop.WindowInteropHelper(this).Handle);
            Closing+=MainWindow_Closing;
        }

        [System.Runtime.InteropServices.DllImport("user32.dll")] private static extern bool ShowWindow(IntPtr handle,int command);
        [System.Runtime.InteropServices.DllImport("user32.dll")] private static extern bool SetForegroundWindow(IntPtr handle);
        [System.Runtime.InteropServices.DllImport("dwmapi.dll")] private static extern int DwmSetWindowAttribute(IntPtr handle,int attribute,ref int value,int size);
        [System.Runtime.InteropServices.DllImport("dwmapi.dll")] private static extern int DwmGetWindowAttribute(IntPtr handle,int attribute,out int value,int size);
        private void ApplyDarkTitleBar(IntPtr handle)
        {
            int dark=1,caption=0x001b1715,text=0x00f2f0f0;
            var darkResult=DwmSetWindowAttribute(handle,20,ref dark,sizeof(int));
            var captionResult=DwmSetWindowAttribute(handle,35,ref caption,sizeof(int));
            var textResult=DwmSetWindowAttribute(handle,36,ref text,sizeof(int));
            var readResult=DwmGetWindowAttribute(handle,35,out var actualCaption,sizeof(int));
            File.AppendAllText(_startupLog,$"Title bar dark: mode={darkResult}, caption={captionResult}, text={textResult}, read={readResult}, colorref={actualCaption:x8}"+Environment.NewLine);
        }
        private async void MainWindow_Loaded(object sender,RoutedEventArgs e)
        {
            try
            {
                await Task.Run(()=>{SiteManager.Configure(_dataRoot);ApiVaultController.Configure(_dataRoot);});
                var hwnd=new System.Windows.Interop.WindowInteropHelper(this).EnsureHandle();
                ShowWindow(hwnd,3);SetForegroundWindow(hwnd);WindowState=WindowState.Maximized;Activate();
                File.AppendAllText(_startupLog,"Native window ready "+hwnd+Environment.NewLine);
                var node=Path.Combine(AppContext.BaseDirectory,"runtime","node.exe");
                if(!File.Exists(node)) node="node";
                var launch=Path.Combine(_dataRoot,$"host-launch-{Environment.ProcessId}.json");
                if(File.Exists(launch)) File.Delete(launch);
                var psi=new ProcessStartInfo(node){WorkingDirectory=AppContext.BaseDirectory,UseShellExecute=false,CreateNoWindow=true,RedirectStandardInput=true,RedirectStandardOutput=true,RedirectStandardError=true};
                foreach(var arg in new[]{Path.Combine(AppContext.BaseDirectory,"runtime","server.mjs"),"--port","0","--data-root",_dataRoot,"--launch-file",launch,"--native-accounts"}) psi.ArgumentList.Add(arg);
                _runtime=Process.Start(psi)??throw new InvalidOperationException("موتور 10XAgents شروع نشد.");
                _runtime.OutputDataReceived+=async(_,a)=>{if(a.Data!=null)await HandleAccountRequest(a.Data);};
                _runtime.ErrorDataReceived+=(_,a)=>{if(!string.IsNullOrWhiteSpace(a.Data)) File.AppendAllText(_startupLog,"Runtime: "+a.Data+Environment.NewLine);};
                _runtime.BeginOutputReadLine();_runtime.BeginErrorReadLine();
                for(var n=0;n<200&&!File.Exists(launch);n++)
                {
                    if(_runtime.HasExited) throw new InvalidOperationException("موتور برنامه متوقف شد؛ host.log را بررسی کنید.");
                    await Task.Delay(100);
                }
                if(!File.Exists(launch)) throw new TimeoutException("موتور برنامه آماده نشد.");
                var info=JObject.Parse(await File.ReadAllTextAsync(launch));
                var launchUrl=info["url"]?.ToString()??throw new InvalidDataException("نشست برنامه دریافت نشد.");
                var uri=new Uri(launchUrl);
                _runtimePort=uri.Port;
                if(uri.Scheme!="http"||uri.Host!="127.0.0.1"||_runtimePort<=0) throw new InvalidDataException("نشست معتبر نیست.");
                var environment=await CoreWebView2Environment.CreateAsync(null,Path.Combine(_dataRoot,"WebView2Cache"));
                await MainWebView.EnsureCoreWebView2Async(environment);
                var web=MainWebView.CoreWebView2;
                web.Settings.IsStatusBarEnabled=false;
                web.Settings.AreDefaultContextMenusEnabled=false;
                web.Settings.AreDevToolsEnabled=false;
                web.PermissionRequested+=(_,a)=>
                {
                    if(a.PermissionKind==CoreWebView2PermissionKind.Microphone)
                    {
                        a.State=TrustedSource(a.Uri)&&a.IsUserInitiated?CoreWebView2PermissionState.Allow:CoreWebView2PermissionState.Deny;
                        a.Handled=true;
                    }
                };
                web.WebMessageReceived+=CoreWebView2_WebMessageReceived;
                web.NavigationStarting+=(_,a)=>{if(!TrustedSource(a.Uri)){a.Cancel=true;OpenExternal(a.Uri);}};
                web.NewWindowRequested+=(_,a)=>{a.Handled=true;if(TrustedSource(a.Uri))web.Navigate(a.Uri);else OpenExternal(a.Uri);};
                web.NavigationCompleted+=async(_,a)=>
                {
                    if(!a.IsSuccess){File.AppendAllText(_startupLog,"Navigation failed: "+a.WebErrorStatus+Environment.NewLine);return;}
                    File.AppendAllText(_startupLog,"Navigation ready 10XAgents "+DateTimeOffset.UtcNow.ToString("O")+Environment.NewLine);
                    if(TrustedSource(web.Source)&&new Uri(web.Source).AbsolutePath=="/legacy")
                        await web.ExecuteScriptAsync("if(!document.getElementById('tenx-return')){const b=document.createElement('a');b.id='tenx-return';b.href='/';b.textContent='بازگشت به 10XAgents';b.style.cssText='position:fixed;bottom:16px;left:16px;z-index:99999;background:#dea278;color:#111214;padding:12px 20px;border-radius:8px;font:14px Tahoma;text-decoration:none';document.body.appendChild(b);}");
                    var captureScript=Environment.GetEnvironmentVariable("TENX_CAPTURE_SCRIPT");
                    if(!string.IsNullOrWhiteSpace(captureScript))
                    {
                        await web.ExecuteScriptAsync(captureScript);
                        await Task.Delay(1500);
                    }
                    var capture=Environment.GetEnvironmentVariable("TENX_CAPTURE_PATH");
                    if(!string.IsNullOrWhiteSpace(capture))
                    {
                        await Task.Delay(2500);
                        using var stream=new FileStream(capture,FileMode.Create,FileAccess.Write);
                        await web.CapturePreviewAsync(CoreWebView2CapturePreviewImageFormat.Png,stream);
                    }
                };
                web.Navigate(launchUrl);
            }
            catch(Exception ex)
            {
                File.AppendAllText(_startupLog,"Startup failed: "+ex+Environment.NewLine);
                MainWebView.Visibility=Visibility.Collapsed;
                StartupError.Text="10XAgents شروع نشد."+Environment.NewLine+ex.Message+Environment.NewLine+_startupLog;
                StartupError.Visibility=Visibility.Visible;
            }
        }
        private bool TrustedSource(string value)=>Uri.TryCreate(value,UriKind.Absolute,out var uri)&&uri.Scheme=="http"&&uri.Host=="127.0.0.1"&&uri.Port==_runtimePort;
        private static void OpenExternal(string value)
        {
            if(Uri.TryCreate(value,UriKind.Absolute,out var uri)&&uri.Scheme=="https")
                try{Process.Start(new ProcessStartInfo(value){UseShellExecute=true});}catch{ }
        }
        private async Task HandleAccountRequest(string line)
        {
            JObject request;
            try{request=JObject.Parse(line);}catch{return;}
            var requestType=request["type"]?.ToString();
            if((requestType!="tenx:account_request"&&requestType!="tenx:access_request"&&requestType!="tenx:api_request")||!Guid.TryParse(request["id"]?.ToString(),out var requestId))return;
            bool ok=false;object? data=null;string? error=null;
            try
            {
                var action=request["action"]?.ToString();
                var payload=request["payload"] as JObject ?? new JObject();
                var profileId=payload["profileId"]?.ToString()??"";
                if(requestType=="tenx:api_request")
                {
                    data=await ApiVaultController.HandleAsync(action,payload);
                    ok=true;
                }
                else if(requestType=="tenx:access_request")
                {
                    data=await AccessController.HandleAsync(action,payload);
                    ok=true;
                }
                else switch(action)
                {
                    case "get_overview": data=await Task.Run(()=>_engine.GetSystemOverview());ok=true;break;
                    case "save_profile":
                    {
                        var profile=payload["profile"]?.ToObject<IsolatedProfile>()??throw new InvalidDataException("اطلاعات حساب نامعتبر است.");
                        var result=await Task.Run(()=>_engine.SaveProfile(profile));ok=result.ok;
                        data=new {message=result.message,profile=result.profile};error=ok?null:result.message;break;
                    }
                    case "isolated_oauth_login":
                    {
                        var result=await Task.Run(()=>_engine.StartDirectIsolatedOAuthLogin(profileId));ok=result.ok;
                        data=new {message=result.message};error=ok?null:result.message;break;
                    }
                    case "launch_profile":
                    {
                        var result=await Task.Run(()=>_engine.LaunchProfile(profileId));ok=result.ok;
                        data=new {message=result.message,pid=result.pid};error=ok?null:result.message;break;
                    }
                    case "focus_profile":
                    {
                        var result=_engine.FocusProfileWindow(profileId);ok=result.ok;
                        data=new {message=result.message};error=ok?null:result.message;break;
                    }
                    case "stop_profile":
                    {
                        var result=await Task.Run(()=>_engine.StopProfile(profileId));ok=result.ok;
                        data=new {message=result.message};error=ok?null:result.message;break;
                    }
                    case "open_folder": _engine.OpenProfileFolder(profileId);data=new {message="پوشهٔ حساب باز شد."};ok=true;break;
                    default: error="عملیات حساب مجاز نیست.";break;
                }
            }
            catch(Exception ex){error=ex.Message;}
            try
            {
                var response=JsonConvert.SerializeObject(new{type=requestType=="tenx:api_request"?"tenx:api_result":requestType=="tenx:access_request"?"tenx:access_result":"tenx:account_result",id=requestId.ToString(),ok,data,error});
                await _accountInput.WaitAsync();
                try{if(_runtime is {HasExited:false})await _runtime.StandardInput.WriteLineAsync(response);}
                finally{_accountInput.Release();}
            }
            catch{ /* The runtime may already be closing. */ }
        }
        private async void MainWindow_Closing(object? sender,System.ComponentModel.CancelEventArgs e)
        {
            if(_closing)return;
            e.Cancel=true;_closing=true;
            try
            {
                if(_runtime is {HasExited:false})
                {
                    await _runtime.StandardInput.WriteLineAsync("shutdown");
                    _runtime.StandardInput.Close();
                    var stopped=_runtime.WaitForExitAsync();
                    if(await Task.WhenAny(stopped,Task.Delay(5000))!=stopped) _runtime.Kill(entireProcessTree:true);
                }
            }catch{ }
            _trayIcon?.Dispose();_runtime?.Dispose();
            Close();
        }
        private async void CoreWebView2_WebMessageReceived(object? sender, CoreWebView2WebMessageReceivedEventArgs e)
        {
            try
            {
                if (!TrustedSource(e.Source)) return;
                string raw = e.TryGetWebMessageAsString();
                if (string.IsNullOrWhiteSpace(raw))
                    return;

                var req = JObject.Parse(raw);
                string action = req["action"]?.ToString() ?? string.Empty;
                string reqId = req["reqId"]?.ToString() ?? string.Empty;
                string profileId = req["profileId"]?.ToString() ?? string.Empty;
                if (action is not ("pick_folder" or "pick_file") && new Uri(e.Source).AbsolutePath != "/legacy") { SendResponse(reqId, false, "عملیات حساب فقط در بخش مدیریت حساب‌ها مجاز است.", null); return; }
                string actionLog = Path.Combine(_dataRoot, "account-actions.log");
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
                            SelectedPath = _dataRoot
                        };
                        var dr = dialog.ShowDialog();
                        string picked = dr == System.Windows.Forms.DialogResult.OK ? dialog.SelectedPath : string.Empty;
                        SendResponse(reqId, true, "OK", new { path = picked });
                        break;
                    }

                    case "pick_file":
                    {
                        using var dialog = new OpenFileDialog
                        {
                            Title = "انتخاب فایل برای آپلود امن در هاست",
                            CheckFileExists = true,
                            CheckPathExists = true,
                            Multiselect = false,
                            RestoreDirectory = true,
                            Filter = "همه فایل‌ها (*.*)|*.*"
                        };
                        var dr = dialog.ShowDialog();
                        string picked = dr == System.Windows.Forms.DialogResult.OK ? dialog.FileName : string.Empty;
                        SendResponse(reqId, true, "OK", new { path = picked });
                        break;
                    }

                    case "unify_list_tasks":
                    case "unify_send_task":
                        SendResponse(reqId, false, "مدیریت کارها در داشبورد 10XAgents انجام می‌شود؛ برای حفظ ایزولاسیون از پروژه و چرخهٔ جدید استفاده کنید.", null);
                        break;
                    default:
                        SendResponse(reqId, false, "عملیات ناشناخته", null);
                        break;
                }
            }
            catch (Exception ex)
            {
                SendResponse("err", false, $"خطای داخلی: {ex.Message}", null);
            }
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
