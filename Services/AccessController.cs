using System;
using System.IO;
using System.Linq;
using System.Threading.Tasks;
using Newtonsoft.Json.Linq;
using TenXAccess.Core;

namespace TenXMultiSpace.Services;

// The private Node API asks the owning Windows host to use its in-process access core.
// Site summaries deliberately contain no password or token values.
public static class AccessController
{
    private static string Required(JObject payload, string name) =>
        payload[name]?.ToString() ?? throw new InvalidDataException("فیلد لازم موجود نیست.");

    private static object Summary(SiteProfile site) => new
    {
        id=site.Id,name=site.Name,domain=site.Domain,remotePath=site.RemotePath,protocol=site.Protocol,
        ftp=new {host=site.Ftp?.Host,port=site.Ftp?.Port,user=site.Ftp?.User,secure=site.Ftp?.Secure},
        cpanel=new {url=site.Cpanel?.Url,username=site.Cpanel?.Username},
        services=new {ftp=site.Ftp!=null,cpanel=site.Cpanel!=null,ssh=site.Ssh!=null,database=site.Database!=null},
        credentials=new {ftp=site.Ftp?.HasCredential==true,cpanel=site.Cpanel?.HasCredential==true,ssh=site.Ssh?.HasCredential==true,database=site.Database?.HasCredential==true}
    };

    public static async Task<object> HandleAsync(string? action, JObject payload)
    {
        if (action=="access_sites")
            return new {readAt=DateTimeOffset.UtcNow.ToString("O"),sites=SiteManager.GetAllSites().Values.OrderBy(s=>s.Id,StringComparer.OrdinalIgnoreCase).Select(Summary).ToArray()};

        string id=Required(payload,"siteId");
        if (SiteManager.GetSite(id)==null && action!="access_save_site")
            throw new InvalidDataException("سایت پیدا نشد.");

        if (action=="access_test")
        {
            string service=Required(payload,"service");
            if (service=="ftp")
            {
                var (ok,message,_) = await FtpService.TestConnectionAsync(id);
                return new {success=ok,message};
            }
            if (service=="cpanel")
            {
                var (ok,message)=await CpanelService.TestConnectionAsync(id);
                return new {success=ok,message};
            }
            throw new InvalidDataException("نوع اتصال معتبر نیست.");
        }
        if (action=="access_ftp_list")
        {
            string remotePath=payload["remotePath"]?.ToString()??"";
            if (remotePath.Length>512 || remotePath.Contains('\\') || remotePath.Split('/').Any(p=>p==".."||p=="."))
                throw new InvalidDataException("مسیر FTP معتبر نیست.");
            var (ok,message,items)=await FtpService.ListDirectoryAsync(id,remotePath);
            return new {success=ok,message,count=items?.Count??0,items=items?.Take(501).Select(item=>new {name=item.Name,path=item.FullPath,directory=item.IsDirectory,size=item.Size,modified=item.Modified}).ToArray()};
        }
        if (action=="access_save_site")
        {
            var input=payload["site"] as JObject ?? throw new InvalidDataException("اطلاعات سایت معتبر نیست.");
            string name=input["name"]?.ToString()?.Trim()??"";
            if (name.Length is < 1 or > 120) throw new InvalidDataException("نام سایت معتبر نیست.");
            var site=SiteManager.GetSite(id)??new SiteProfile { Id=id };
            site.Name=name;
            site.Domain=input["domain"]?.ToString()?.Trim()??"";
            site.RemotePath=input["remotePath"]?.ToString()?.Trim()??"public_html";
            var ftp=input["ftp"] as JObject ?? new JObject();
            string host=ftp["host"]?.ToString()?.Trim()??"";
            string user=ftp["user"]?.ToString()?.Trim()??"";
            int port=ftp["port"]?.Value<int>()??21;
            if (port<1||port>65535) throw new InvalidDataException("پورت FTP معتبر نیست.");
            if (host.Length>0 || user.Length>0)
            {
                if (host.Length==0||user.Length==0)throw new InvalidDataException("هاست و نام کاربری FTP باید با هم وارد شوند.");
                site.Ftp=new SiteFtpConfig {Host=host,User=user,Port=port,Secure=ftp["secure"]?.Value<bool>()==true,Password=ftp["password"]?.ToString()};
            }
            else site.Ftp=null;
            var cpanel=input["cpanel"] as JObject ?? new JObject();
            string url=cpanel["url"]?.ToString()?.Trim()??"";
            string cpUser=cpanel["username"]?.ToString()?.Trim()??"";
            if (url.Length>0 || cpUser.Length>0)
            {
                if (!Uri.TryCreate(url,UriKind.Absolute,out var uri)||uri.Scheme!=Uri.UriSchemeHttps||cpUser.Length==0)
                    throw new InvalidDataException("نشانی HTTPS و نام کاربری cPanel لازم است.");
                site.Cpanel=new SiteCpanelConfig {Url=url,Username=cpUser,ApiToken=cpanel["apiToken"]?.ToString()};
            }
            else site.Cpanel=null;
            SiteManager.SaveSite(id,site);
            return new {saved=true};
        }
        throw new InvalidDataException("عملیات دسترسی مجاز نیست.");
    }
}
