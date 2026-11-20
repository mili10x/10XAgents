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
using TenXMultiSpace.Services;
using TenXAccess.Core;

namespace TenXMultiSpace
{
    public partial class MainWindow : Window
    {
        private readonly SemaphoreSlim _nativeInput = new(1,1);
        private NotifyIcon? _trayIcon;
        private Process? _runtime;
        private int _runtimePort;
        private readonly string _dataRoot;
        private readonly string _startupLog;
        private bool _closing;
        private Task<string>? _backendReady;
        private bool _webStarted;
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
                menu.Items.Add("باز کردن 10XAgents",null,(_,_)=>ShowAccessCenter());
                menu.Items.Add("خروج",null,(_,_)=>Close());
                _trayIcon.ContextMenuStrip=menu;
                _trayIcon.DoubleClick+=(_,_)=>ShowAccessCenter();
            }
            catch{ }
            Loaded+=MainWindow_Loaded;
            SourceInitialized+=(_,_)=>ApplyDarkTitleBar(new System.Windows.Interop.WindowInteropHelper(this).Handle);
            Closing+=MainWindow_Closing;
        }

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
        public void ShowAccessCenter()
        {
            if(_closing)return;
            Show();WindowState=WindowState.Maximized;Activate();
        }

        internal async void StartBackground()
        {
            try { await (_backendReady ??= StartRuntimeAsync()); }
            catch(Exception ex)
            {
                File.AppendAllText(_startupLog,"MCP backend startup failed: "+ex.GetType().Name+Environment.NewLine);
                if(!_closing)Close();
            }
        }

        private async Task<string> StartRuntimeAsync()
        {
            await Task.Run(()=>{SiteManager.Configure(_dataRoot);ApiVaultController.Configure(_dataRoot);});
            if(_closing)throw new OperationCanceledException();
            var node=Path.Combine(AppContext.BaseDirectory,"runtime","node.exe");
            if(!File.Exists(node)) node="node";
            var launch=Path.Combine(_dataRoot,$"host-launch-{Environment.ProcessId}.json");
            if(File.Exists(launch)) File.Delete(launch);
            var launcher=Path.Combine(AppContext.BaseDirectory,"10XAgents.Mcp.exe");
            bool useLauncher=File.Exists(launcher);
            var psi=new ProcessStartInfo(useLauncher ? launcher : node){WorkingDirectory=AppContext.BaseDirectory,UseShellExecute=false,CreateNoWindow=true,RedirectStandardInput=true,RedirectStandardOutput=true,RedirectStandardError=true};
            psi.ArgumentList.Add(useLauncher ? "--runtime" : Path.Combine(AppContext.BaseDirectory,"runtime","server.mjs"));
            foreach(var arg in new[]{"--port","0","--data-root",_dataRoot,"--launch-file",launch,"--native-access"}) psi.ArgumentList.Add(arg);
            _runtime=Process.Start(psi)??throw new InvalidOperationException("موتور 10XAgents شروع نشد.");
            _runtime.OutputDataReceived+=async(_,a)=>{if(a.Data!=null)await HandleNativeRequest(a.Data);};
            _runtime.ErrorDataReceived+=(_,a)=>{if(!string.IsNullOrWhiteSpace(a.Data)) File.AppendAllText(_startupLog,"Runtime: "+a.Data+Environment.NewLine);};
            _runtime.EnableRaisingEvents=true;
            _runtime.Exited+=(_,_)=>Dispatcher.BeginInvoke(new Action(()=>{if(!_closing)Close();}));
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
            return launchUrl;
        }

        private async void MainWindow_Loaded(object sender,RoutedEventArgs e)
        {
            if(_webStarted)return;
            _webStarted=true;
            try
            {
                var launchUrl=await (_backendReady ??= StartRuntimeAsync());
                if(_closing)return;
                var environment=await CoreWebView2Environment.CreateAsync(null,Path.Combine(_dataRoot,"WebView2Cache"));
                await MainWebView.EnsureCoreWebView2Async(environment);
                var web=MainWebView.CoreWebView2;
                web.Settings.IsStatusBarEnabled=false;
                web.Settings.AreDefaultContextMenusEnabled=false;
                web.Settings.AreDevToolsEnabled=false;
                web.WebMessageReceived+=CoreWebView2_WebMessageReceived;
                web.NavigationStarting+=(_,a)=>{if(!TrustedSource(a.Uri)){a.Cancel=true;OpenExternal(a.Uri);}};
                web.NewWindowRequested+=(_,a)=>{a.Handled=true;if(TrustedSource(a.Uri))web.Navigate(a.Uri);else OpenExternal(a.Uri);};
                web.NavigationCompleted+=(_,a)=>
                {
                    if(!a.IsSuccess){File.AppendAllText(_startupLog,"Navigation failed: "+a.WebErrorStatus+Environment.NewLine);return;}
                    File.AppendAllText(_startupLog,"Navigation ready 10XAgents "+DateTimeOffset.UtcNow.ToString("O")+Environment.NewLine);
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
        private async Task HandleNativeRequest(string line)
        {
            JObject request;
            try{request=JObject.Parse(line);}catch{return;}
            var requestType=request["type"]?.ToString();
            if((requestType!="tenx:access_request"&&requestType!="tenx:api_request")||!Guid.TryParse(request["id"]?.ToString(),out var requestId))return;
            using var measurement=requestType=="tenx:access_request" && Guid.TryParseExact(request["requestId"]?.ToString(),"D",out var traceId)
                ? new TenXAccess.Core.TransferMeasurement(traceId) : null;
            bool ok=false;object? data=null;string? error=null;
            try
            {
                var action=request["action"]?.ToString();
                var payload=request["payload"] as JObject ?? new JObject();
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

            }
            catch(Exception ex){error=ex.Message;}
            try
            {
                var response=JsonConvert.SerializeObject(new{type=requestType=="tenx:api_request"?"tenx:api_result":"tenx:access_result",id=requestId.ToString(),ok,data,error,metrics=measurement?.Snapshot()});
                await _nativeInput.WaitAsync();
                try{if(_runtime is {HasExited:false})await _runtime.StandardInput.WriteLineAsync(response);}
                finally{_nativeInput.Release();}
            }
            catch{ /* The runtime may already be closing. */ }
        }
        private async void MainWindow_Closing(object? sender,System.ComponentModel.CancelEventArgs e)
        {
            if(_closing)return;
            e.Cancel=true;_closing=true;
            await System.Windows.Threading.Dispatcher.Yield();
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
        private void CoreWebView2_WebMessageReceived(object? sender, CoreWebView2WebMessageReceivedEventArgs e)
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
                switch (action)
                {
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
