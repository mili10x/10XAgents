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

// Keep access traffic on an explicitly bound direct route. Re-evaluate interfaces
// for each new connection so a saved preference does not pin the app to a dead link.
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

    private static Adapter[] OrderedAdapters()
    {
        var preferred = ConfiguredId();
        return AvailableAdapters()
            .OrderByDescending(adapter => String.Equals(adapter.Id, preferred, StringComparison.OrdinalIgnoreCase))
            .ThenBy(adapter => adapter.Index)
            .ThenBy(adapter => adapter.Address.ToString(), StringComparer.Ordinal)
            .ToArray();
    }

    internal static Adapter SelectAdapter() => OrderedAdapters().FirstOrDefault()
        ?? throw new IOException("اتصال مستقیم فعالی برای دسترسی به سرور پیدا نشد.");

    internal static async Task<T> ConnectOnAvailableAdapterAsync<T>(
        Func<Adapter, CancellationToken, Task<T>> connect, CancellationToken cancellationToken)
    {
        var candidates = OrderedAdapters();
        if (candidates.Length == 0) throw new IOException("اتصال مستقیم فعالی برای دسترسی به سرور پیدا نشد.");

        for (int i = 0; i < candidates.Length - 1; i++)
        {
            cancellationToken.ThrowIfCancellationRequested();
            using var attempt = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
            attempt.CancelAfter(TimeSpan.FromSeconds(15));
            try
            {
                return await connect(candidates[i], attempt.Token);
            }
            catch (Exception error) when (!cancellationToken.IsCancellationRequested &&
                (error is SocketException or IOException or TimeoutException ||
                 error is OperationCanceledException && attempt.IsCancellationRequested))
            {
                // Only restart connection setup. The callers start their remote
                // operation after this method returns a connected client.
            }
        }

        cancellationToken.ThrowIfCancellationRequested();
        return await connect(candidates[^1], cancellationToken);
    }

    // WinSock IP_UNICAST_IF = 31. Its interface index is supplied in network byte order.
    internal static Socket CreateSocket(Adapter adapter)
    {
        var socket = new Socket(AddressFamily.InterNetwork, SocketType.Stream, ProtocolType.Tcp);
        try
        {
            socket.NoDelay = true;
            socket.SetSocketOption(SocketOptionLevel.Socket, SocketOptionName.KeepAlive, true);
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
        var addresses = (await Dns.GetHostAddressesAsync(host, cancellationToken))
            .Where(a => a.AddressFamily == AddressFamily.InterNetwork).ToArray();
        if (addresses.Length == 0)
            throw new IOException("نشانی IPv4 برای سرور دسترسی پیدا نشد؛ اتصال از VPN جایگزین نمی‌شود.");

        return await ConnectOnAvailableAdapterAsync(async (adapter, token) =>
        {
            Exception? lastError = null;
            foreach (var address in addresses)
            {
                var socket = CreateSocket(adapter);
                try
                {
                    await socket.ConnectAsync(new IPEndPoint(address, port), token);
                    return socket;
                }
                catch (SocketException error)
                {
                    lastError = error;
                    socket.Dispose();
                }
                catch
                {
                    socket.Dispose();
                    throw;
                }
            }
            throw new IOException("اتصال مستقیم به سرور برقرار نشد.", lastError);
        }, cancellationToken);
    }

    internal static async ValueTask<Stream> ConnectHttpAsync(
        SocketsHttpConnectionContext context, CancellationToken cancellationToken) =>
        new NetworkStream(await ConnectTcpAsync(context.DnsEndPoint.Host, context.DnsEndPoint.Port, cancellationToken), ownsSocket: true);
}
