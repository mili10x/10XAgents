using System.ComponentModel;
using System.Runtime.InteropServices;
using System.Text;
using Microsoft.Win32.SafeHandles;

internal static class Program
{
    private const uint DetachedProcess = 0x00000008;
    private const uint ExtendedStartupInfo = 0x00080000;
    private const int UseStandardHandles = 0x00000100;
    private static readonly IntPtr HandleList = new(0x00020002);

    private static int Main(string[] args)
    {
        try
        {
            bool server = args.FirstOrDefault() == "--runtime";
            string root = AppContext.BaseDirectory;
            string script = Path.Combine(root, "runtime", server ? "server.mjs" : "access-mcp.mjs");
            string node = Path.Combine(root, "runtime", "node.exe");
            var command = new StringBuilder(string.Join(' ', new[] { node, script }
                .Concat(server ? args.Skip(1) : args).Select(Quote)));
            return RunDetached(node, command, root);
        }
        catch (Exception error)
        {
            Console.Error.WriteLine($"10XAgents MCP launcher: {error.Message}");
            return 1;
        }
    }

    private static int RunDetached(string executable, StringBuilder command, string directory)
    {
        using var input = InheritableStandardHandle(-10);
        using var output = InheritableStandardHandle(-11);
        using var error = InheritableStandardHandle(-12);

        // The detached runtime borrows only the three stream handles supplied by the harness.
        nuint bytes = 0;
        InitializeProcThreadAttributeList(IntPtr.Zero, 1, 0, ref bytes);
        if (bytes == 0) throw new Win32Exception(Marshal.GetLastWin32Error());
        IntPtr list = Marshal.AllocHGlobal((nint)bytes);
        try
        {
            if (!InitializeProcThreadAttributeList(list, 1, 0, ref bytes))
                throw new Win32Exception(Marshal.GetLastWin32Error());
            try
            {
                var handles = new[] { input.DangerousGetHandle(), output.DangerousGetHandle(), error.DangerousGetHandle() };
                var pinned = GCHandle.Alloc(handles, GCHandleType.Pinned);
                try
                {
                    if (!UpdateProcThreadAttribute(list, 0, HandleList, pinned.AddrOfPinnedObject(),
                            (nuint)(handles.Length * IntPtr.Size), IntPtr.Zero, IntPtr.Zero))
                        throw new Win32Exception(Marshal.GetLastWin32Error());
                    var startup = new StartupInfoEx
                    {
                        Info = new StartupInfo
                        {
                            Size = Marshal.SizeOf<StartupInfoEx>(),
                            Flags = UseStandardHandles,
                            Input = handles[0],
                            Output = handles[1],
                            Error = handles[2]
                        },
                        AttributeList = list
                    };
                    if (!CreateProcess(executable, command, IntPtr.Zero, IntPtr.Zero, true,
                            DetachedProcess | ExtendedStartupInfo, IntPtr.Zero, directory, ref startup, out var child))
                        throw new Win32Exception(Marshal.GetLastWin32Error());

                    using var childThread = new SafeFileHandle(child.Thread, ownsHandle: true);
                    using var childProcess = new SafeProcessHandle(child.Process, ownsHandle: true);
                    if (WaitForSingleObject(childProcess, uint.MaxValue) != 0 ||
                        !GetExitCodeProcess(childProcess, out int exitCode))
                        throw new Win32Exception(Marshal.GetLastWin32Error());
                    return exitCode;
                }
                finally { pinned.Free(); }
            }
            finally { DeleteProcThreadAttributeList(list); }
        }
        finally { Marshal.FreeHGlobal(list); }
    }

    private static SafeFileHandle InheritableStandardHandle(int number)
    {
        var standard = GetStdHandle(number);
        var current = GetCurrentProcess();
        if (!DuplicateHandle(current, standard, current, out var copy, 0, true, 2))
            throw new Win32Exception(Marshal.GetLastWin32Error());
        return copy;
    }

    private static string Quote(string argument)
    {
        var result = new StringBuilder("\"");
        int slashes = 0;
        foreach (char character in argument)
        {
            if (character == '\\')
            {
                slashes++;
                continue;
            }

            result.Append('\\', character == '"' ? slashes * 2 + 1 : slashes).Append(character);
            slashes = 0;
        }

        return result.Append('\\', slashes * 2).Append('"').ToString();
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct StartupInfo
    {
        public int Size;
        public IntPtr Reserved, Desktop, Title;
        public int X, Y, Width, Height, XChars, YChars, Fill, Flags;
        public short Show, ReservedSize;
        public IntPtr ReservedBytes, Input, Output, Error;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct StartupInfoEx
    {
        public StartupInfo Info;
        public IntPtr AttributeList;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct ProcessInformation
    {
        public IntPtr Process, Thread;
        public int ProcessId, ThreadId;
    }

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern IntPtr GetStdHandle(int number);

    [DllImport("kernel32.dll")]
    private static extern IntPtr GetCurrentProcess();

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool DuplicateHandle(IntPtr sourceProcess, IntPtr source, IntPtr targetProcess,
        out SafeFileHandle target, uint access, bool inherit, uint options);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool InitializeProcThreadAttributeList(IntPtr list, int count, int flags, ref nuint size);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool UpdateProcThreadAttribute(IntPtr list, uint flags, IntPtr attribute, IntPtr value,
        nuint size, IntPtr previous, IntPtr returnedSize);

    [DllImport("kernel32.dll")]
    private static extern void DeleteProcThreadAttributeList(IntPtr list);

    [DllImport("kernel32.dll", EntryPoint = "CreateProcessW", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern bool CreateProcess(string application, StringBuilder commandLine, IntPtr processAttributes,
        IntPtr threadAttributes, bool inheritHandles, uint flags, IntPtr environment, string directory,
        ref StartupInfoEx startup, out ProcessInformation child);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern uint WaitForSingleObject(SafeProcessHandle process, uint timeout);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool GetExitCodeProcess(SafeProcessHandle process, out int exitCode);
}
