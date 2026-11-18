using System;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Threading;
using System.Threading.Tasks;

namespace TenXAccess.Core;

// SSH.NET does not expose an outbound interface binding. One loopback-only SSH
// connection is relayed to a socket pinned to the selected physical adapter.
internal sealed class DirectTcpRelay : IAsyncDisposable
{
    private readonly TcpListener _listener = new(IPAddress.Loopback, 0);
    private readonly CancellationTokenSource _stop = new();
    private readonly Task _run;
    internal Exception? Failure { get; private set; }
    internal int Port { get; }

    internal DirectTcpRelay(string host, int port)
    {
        DirectAccessNetwork.SelectAdapter(); // fail closed before SSH.NET opens a socket
        _listener.Start(1);
        Port = ((IPEndPoint)_listener.LocalEndpoint).Port;
        _run = RunAsync(host, port);
    }

    private async Task RunAsync(string host, int port)
    {
        try
        {
            using var local = await _listener.AcceptTcpClientAsync(_stop.Token);
            using var remote = await DirectAccessNetwork.ConnectTcpAsync(host, port, _stop.Token);
            using var remoteStream = new NetworkStream(remote, ownsSocket: false);
            using var localStream = local.GetStream();
            var toRemote = localStream.CopyToAsync(remoteStream, _stop.Token);
            var toLocal = remoteStream.CopyToAsync(localStream, _stop.Token);
            await Task.WhenAny(toRemote, toLocal);
            _stop.Cancel();
            try { await Task.WhenAll(toRemote, toLocal); }
            catch (OperationCanceledException) { }
            catch (IOException) { }
        }
        catch (OperationCanceledException) when (_stop.IsCancellationRequested) { }
        catch (Exception ex) { Failure = ex; }
        finally { _listener.Stop(); }
    }

    public async ValueTask DisposeAsync()
    {
        _stop.Cancel();
        _listener.Stop();
        try { await _run; }
        catch (OperationCanceledException) { }
        _stop.Dispose();
    }
}
