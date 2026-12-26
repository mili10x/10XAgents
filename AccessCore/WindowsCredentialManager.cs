using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;

namespace TenXAccess.Core;

public class CredentialInfo
{
    public string TargetName { get; set; } = string.Empty;
    public string UserName { get; set; } = string.Empty;
    public string? Comment { get; set; }
    public DateTime LastWritten { get; set; }
}

public static class WindowsCredentialManager
{
    private const uint CRED_TYPE_GENERIC = 1;
    private const uint CRED_PERSIST_LOCAL_MACHINE = 2;

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    private struct NativeCredential
    {
        public uint Flags;
        public uint Type;
        public IntPtr TargetName;
        public IntPtr Comment;
        public System.Runtime.InteropServices.ComTypes.FILETIME LastWritten;
        public uint CredentialBlobSize;
        public IntPtr CredentialBlob;
        public uint Persist;
        public uint AttributeCount;
        public IntPtr Attributes;
        public IntPtr TargetAlias;
        public IntPtr UserName;
    }

    [DllImport("advapi32.dll", EntryPoint = "CredWriteW", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern bool CredWrite(ref NativeCredential userCredential, uint flags);

    [DllImport("advapi32.dll", EntryPoint = "CredReadW", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern bool CredRead(string targetName, uint type, uint flags, out IntPtr credentialPtr);

    [DllImport("advapi32.dll", EntryPoint = "CredDeleteW", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern bool CredDelete(string targetName, uint type, uint flags);

    [DllImport("advapi32.dll", EntryPoint = "CredFree", SetLastError = false)]
    private static extern void CredFree(IntPtr buffer);

    [DllImport("advapi32.dll", EntryPoint = "CredEnumerateW", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern bool CredEnumerate(string? filter, uint flags, out uint count, out IntPtr credentialPtrs);

    public static bool SetCredential(string targetName, string userName, string secret, string? comment = "10xAccess Managed Credential")
    {
        if (string.IsNullOrWhiteSpace(targetName)) return false;

        byte[] secretBytes = Encoding.Unicode.GetBytes(secret ?? string.Empty);
        IntPtr blobPtr = Marshal.AllocHGlobal(secretBytes.Length);
        IntPtr targetPtr = Marshal.StringToHGlobalUni(targetName);
        IntPtr userPtr = Marshal.StringToHGlobalUni(userName ?? string.Empty);
        IntPtr commentPtr = Marshal.StringToHGlobalUni(comment ?? string.Empty);

        try
        {
            Marshal.Copy(secretBytes, 0, blobPtr, secretBytes.Length);

            var cred = new NativeCredential
            {
                Flags = 0,
                Type = CRED_TYPE_GENERIC,
                TargetName = targetPtr,
                Comment = commentPtr,
                CredentialBlobSize = (uint)secretBytes.Length,
                CredentialBlob = blobPtr,
                Persist = CRED_PERSIST_LOCAL_MACHINE,
                AttributeCount = 0,
                Attributes = IntPtr.Zero,
                TargetAlias = IntPtr.Zero,
                UserName = userPtr
            };

            return CredWrite(ref cred, 0);
        }
        catch
        {
            return false;
        }
        finally
        {
            if (blobPtr != IntPtr.Zero) Marshal.FreeHGlobal(blobPtr);
            if (targetPtr != IntPtr.Zero) Marshal.FreeHGlobal(targetPtr);
            if (userPtr != IntPtr.Zero) Marshal.FreeHGlobal(userPtr);
            if (commentPtr != IntPtr.Zero) Marshal.FreeHGlobal(commentPtr);
        }
    }

    public static (bool exists, string userName, string secret) GetCredential(string targetName)
    {
        if (string.IsNullOrWhiteSpace(targetName)) return (false, string.Empty, string.Empty);

        if (!CredRead(targetName, CRED_TYPE_GENERIC, 0, out IntPtr credPtr) || credPtr == IntPtr.Zero)
        {
            if (Marshal.GetLastWin32Error() != 1168) throw new System.IO.IOException("خواندن اعتبارنامه ناموفق بود.");
            return (false, string.Empty, string.Empty);
        }

        try
        {
            var cred = Marshal.PtrToStructure<NativeCredential>(credPtr);
            string userName = cred.UserName != IntPtr.Zero ? Marshal.PtrToStringUni(cred.UserName) ?? string.Empty : string.Empty;
            string secret = string.Empty;

            if (cred.CredentialBlob != IntPtr.Zero && cred.CredentialBlobSize > 0)
            {
                byte[] secretBytes = new byte[cred.CredentialBlobSize];
                Marshal.Copy(cred.CredentialBlob, secretBytes, 0, (int)cred.CredentialBlobSize);
                secret = Encoding.Unicode.GetString(secretBytes);
            }

            return (true, userName, secret);
        }
        finally
        {
            CredFree(credPtr);
        }
    }

    public static bool DeleteCredential(string targetName)
    {
        if (string.IsNullOrWhiteSpace(targetName)) return false;
        return CredDelete(targetName, CRED_TYPE_GENERIC, 0);
    }

    public static List<CredentialInfo> ListCredentials(string prefix = "10xAccess:")
    {
        var list = new List<CredentialInfo>();
        string filter = string.IsNullOrEmpty(prefix) ? "*" : prefix + "*";

        if (!CredEnumerate(filter, 0, out uint count, out IntPtr pArray) || pArray == IntPtr.Zero)
        {
            if (Marshal.GetLastWin32Error() != 1168) throw new System.IO.IOException("خواندن فهرست اعتبارنامه‌ها ناموفق بود.");
            return list;
        }

        try
        {
            for (int i = 0; i < count; i++)
            {
                IntPtr itemPtr = Marshal.ReadIntPtr(pArray, i * IntPtr.Size);
                if (itemPtr == IntPtr.Zero) continue;

                var cred = Marshal.PtrToStructure<NativeCredential>(itemPtr);
                string target = cred.TargetName != IntPtr.Zero ? Marshal.PtrToStringUni(cred.TargetName) ?? "" : "";
                string user = cred.UserName != IntPtr.Zero ? Marshal.PtrToStringUni(cred.UserName) ?? "" : "";
                string comment = cred.Comment != IntPtr.Zero ? Marshal.PtrToStringUni(cred.Comment) ?? "" : "";

                long fileTime = ((long)cred.LastWritten.dwHighDateTime << 32) + (uint)cred.LastWritten.dwLowDateTime;
                DateTime lastWritten = DateTime.FromFileTimeUtc(fileTime).ToLocalTime();

                list.Add(new CredentialInfo
                {
                    TargetName = target,
                    UserName = user,
                    Comment = comment,
                    LastWritten = lastWritten
                });
            }
        }
        finally
        {
            CredFree(pArray);
        }

        return list;
    }
}
