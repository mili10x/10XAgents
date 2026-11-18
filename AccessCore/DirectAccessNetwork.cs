using System;
using System.IO;
using System.Linq;
using System.Net;
using System.Net.Http;
using System.Net.NetworkInformation;
using System.Net.Sockets;
using System.Threading;
using System.Threading.Tasks;
using System.Text.Json;

namespace TenXAccess.Core;

// Access traffic must not silently fall back to the Windows default route (which may be a VPN).
// This app is Windows-only. Selecting the physical adapter on each connection also handles DHCP changes.
public static class DirectAccessNetwork
{
    public sealed record Adapter(IPAddress Address, int Index, string Name, string Id);

    public static Adapter[] AvailableAdapters()
    {
        return NetworkInterface.GetAllNetworkInterfaces()
            .Where(n => n.OperationalStatus == OperationalStatus.Up &&
                        n.NetworkInterfaceType is NetworkInterfaceType.Wireless80211 or NetworkInterfaceType.Ethernet)
            .Select(n => (network: n, properties: n.GetIPProperties()))
            .Where(x => x.properties.GatewayAddresses.Any(g =>
                g.Address.AddressFamily == AddressFamily.InterNetwork && !g.Address.Equals(IPAddress.Any)))
            .SelectMany(x => x.properties.UnicastAddresses
                .Where(u => u.Address.AddressFamily == AddressFamily.InterNetwork &&
                            !IPAddress.IsLoopback(u.Address) && !u.Address.Equals(IPAddress.Any))
                .Select(u => new Adapter(u.Address, x.properties.GetIPv4Properties().Index, x.network.Name, x.network.Id)))
            .ToArray();
    }

    private static string SettingsPath => Path.Combine(ActivityLogger.DataRoot,"access","network.json");
    public static string? ConfiguredId()
    {
        if (!File.Exists(SettingsPath)) return null;
        using var doc=JsonDocument.Parse(File.ReadAllText(SettingsPath));
        return doc.RootElement.GetProperty("adapterId").GetString();
    }
    public static void ConfigureAdapter(string id)
    {
        if (String.IsNullOrWhiteSpace(id) || !AvailableAdapters().Any(a => String.Equals(a.Id,id,StringComparison.OrdinalIgnoreCase)))
            throw new IOException("کارت شبکهٔ انتخاب‌شده در فهرست مسیرهای مستقیم فعال نیست.");
        string file=SettingsPath, tmp=file+"."+Guid.NewGuid().ToString("N")+".tmp";
        Directory.CreateDirectory(Path.GetDirectoryName(file)!);
        try { File.WriteAllText(tmp,JsonSerializer.Serialize(new {adapterId=id})); File.Move(tmp,file,true); }
        finally { if(File.Exists(tmp))File.Delete(tmp); }
    }

    internal static Adapter SelectAdapter()
    {
        var candidates=AvailableAdapters();
        string? configured=ConfiguredId();
        if (!String.IsNullOrEmpty(configured))
        {
            var matches=candidates.Where(a=>String.Equals(a.Id,configured,StringComparison.OrdinalIgnoreCase)).ToArray();
            if (matches.Length!=1) throw new IOException("کارت شبکهٔ انتخاب‌شده در دسترس یا یکتا نیست؛ مسیر جایگزین خودکار انتخاب نمی‌شود.");
            return matches[0];
        }

        if (candidates.Length != 1)
            throw new IOException(candidates.Length == 0
                ? "کارت شبکهٔ فیزیکیِ متصل به اینترنت پیدا نشد؛ دسترسی‌ها برای جلوگیری از عبور از VPN متوقف شد."
                : "چند کارت شبکهٔ فیزیکی فعال‌اند؛ ابتدا کارت موردنظر را در تنظیمات دسترسی انتخاب کنید.");
        return candidates[0];
    }

    // WinSock IP_UNICAST_IF = 31. Its interface index is supplied in network byte order.
    internal static Socket CreateSocket(Adapter adapter)
    {
        var socket = new Socket(AddressFamily.InterNetwork, SocketType.Stream, ProtocolType.Tcp);
        try
        {
            socket.SetSocketOption(SocketOptionLevel.IP, (SocketOptionName)31,
                IPAddress.HostToNetworkOrder(adapter.Index));
            socket.Bind(new IPEndPoint(adapter.Address, 0));
            return socket;
        }
        catch
        {
            socket.Dispose();
            throw;
        }
    }

    internal static async Task<Socket> ConnectTcpAsync(string host, int port, CancellationToken cancellationToken)
    {
        var adapter = SelectAdapter();
        var addresses = (await Dns.GetHostAddressesAsync(host, cancellationToken))
            .Where(a => a.AddressFamily == AddressFamily.InterNetwork).ToArray();
        if (addresses.Length == 0)
            throw new IOException("نشانی IPv4 برای سرور دسترسی پیدا نشد؛ اتصال از VPN جایگزین نمی‌شود.");

        Exception? lastError = null;
        foreach (var address in addresses)
        {
            var socket = CreateSocket(adapter);
            try
            {
                await socket.ConnectAsync(new IPEndPoint(address, port), cancellationToken);
                return socket;
            }
            catch (Exception ex) when (ex is SocketException or IOException)
            {
                lastError = ex;
                socket.Dispose();
            }
            catch
            {
                socket.Dispose();
                throw;
            }
        }
        throw new IOException("اتصال مستقیم از کارت شبکهٔ فیزیکی برقرار نشد.", lastError);
    }

    internal static async ValueTask<Stream> ConnectHttpAsync(
        SocketsHttpConnectionContext context, CancellationToken cancellationToken) =>
        new NetworkStream(await ConnectTcpAsync(context.DnsEndPoint.Host, context.DnsEndPoint.Port, cancellationToken), ownsSocket: true);
}
