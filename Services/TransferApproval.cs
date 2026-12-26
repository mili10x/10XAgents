using System;
using System.Threading.Tasks;
using System.Windows;
using TenXAccess.Core;

namespace TenXMultiSpace.Services;

internal static class TransferApproval
{
    internal static async Task<bool> ConfirmAsync(TransferGuard.Intent binding, string observed)
    {
        var app = System.Windows.Application.Current;
        if (!Environment.UserInteractive || app == null || app.Dispatcher.HasShutdownStarted) return false;
        var text = $"سایت {binding.SiteId}   {binding.Endpoint}\n{binding.Kind}  {binding.RemotePath}\n" +
            $"عملیات  {binding.OperationId}\nقفل  {binding.LockId}\nوضعیت خوانده‌شده  {observed}\n\n" +
            (binding.SecondaryPath==null ? "" : $"مسیر دوم  {binding.SecondaryPath}\nوضعیت  {binding.SecondaryObservedSha256}\n\n") +
            "فقط رفع این قفل را تأیید می‌کنید؟ عملیات قبلی تکرار نمی‌شود و موفقیت آن هم تأیید نمی‌شود.";
        return await app.Dispatcher.InvokeAsync(() =>
            System.Windows.MessageBox.Show(text, "10XAgents | تأیید رفع قفل", MessageBoxButton.YesNo,
                MessageBoxImage.Warning, MessageBoxResult.No, System.Windows.MessageBoxOptions.RightAlign | System.Windows.MessageBoxOptions.RtlReading)
                == MessageBoxResult.Yes);
    }
}
