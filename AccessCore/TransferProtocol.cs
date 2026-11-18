using System;

namespace TenXAccess.Core;

public static class TransferProtocol
{
    public const string Auto = "auto";
    public const string Ftp = "ftp";
    public const string FtpsExplicit = "ftps-explicit";
    public const string FtpsImplicit = "ftps-implicit";
    public const string Sftp = "sftp";

    public static bool IsValid(string? protocol) => protocol is Auto or Ftp or FtpsExplicit or FtpsImplicit or Sftp;

    public static string Resolve(SiteFtpConfig config) =>
        string.IsNullOrWhiteSpace(config.Protocol)
            ? config.Secure ? FtpsExplicit : Auto
            : IsValid(config.Protocol) ? config.Protocol : throw new ArgumentException("پروتکل انتقال معتبر نیست.");

    public static int DefaultPort(string protocol) => protocol switch
    {
        Sftp => 22,
        FtpsImplicit => 990,
        _ => 21
    };

    public static string Display(string protocol) => protocol switch
    {
        Ftp => "FTP",
        FtpsExplicit => "FTPS Explicit",
        FtpsImplicit => "FTPS Implicit",
        Sftp => "SFTP",
        _ => "FTP/FTPS Auto"
    };
}
