// tg-718527100: observation/accounting only. No job limits or process control.
// Membership is part of CreateProcessW itself (Windows 10 job-list attribute).
using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.IO;
using System.IO.Pipes;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;

internal static class Observer {
    [StructLayout(LayoutKind.Sequential)] struct Startup {
        public int cb; public IntPtr reserved, desktop, title; public int x,y,xSize,ySize,xChars,yChars,fill,flags;
        public short show, reservedSize; public IntPtr reserved2, input, output, error;
    }
    [StructLayout(LayoutKind.Sequential)] struct Extended { public Startup startup; public IntPtr attributes; }
    [StructLayout(LayoutKind.Sequential)] struct ProcessInfo { public IntPtr process, thread; public uint pid, tid; }
    [StructLayout(LayoutKind.Sequential)] struct Accounting {
        public long user, kernel, periodUser, periodKernel;
        public uint faults, total, active, terminated;
    }
    [StructLayout(LayoutKind.Sequential)] struct PortInfo { public IntPtr key, port; }
    [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)] static extern IntPtr CreateJobObjectW(IntPtr security, string name);
    [DllImport("kernel32.dll", SetLastError=true)] static extern bool QueryInformationJobObject(IntPtr job, int kind, IntPtr data, uint size, out uint returned);
    [DllImport("kernel32.dll", SetLastError=true)] static extern bool SetInformationJobObject(IntPtr job, int kind, ref PortInfo data, uint size);
    [DllImport("kernel32.dll", SetLastError=true)] static extern IntPtr CreateIoCompletionPort(IntPtr file, IntPtr port, IntPtr key, uint threads);
    [DllImport("kernel32.dll", SetLastError=true)] static extern bool GetQueuedCompletionStatus(IntPtr port, out uint message, out IntPtr key, out IntPtr value, uint milliseconds);
    [DllImport("kernel32.dll", SetLastError=true)] static extern bool PostQueuedCompletionStatus(IntPtr port, uint message, IntPtr key, IntPtr value);
    [DllImport("kernel32.dll", SetLastError=true)] static extern bool InitializeProcThreadAttributeList(IntPtr list, int count, int flags, ref IntPtr size);
    [DllImport("kernel32.dll", SetLastError=true)] static extern bool UpdateProcThreadAttribute(IntPtr list, uint flags, IntPtr attribute, IntPtr value, IntPtr size, IntPtr previous, IntPtr returned);
    [DllImport("kernel32.dll")] static extern void DeleteProcThreadAttributeList(IntPtr list);
    [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)] static extern bool CreateProcessW(string application, StringBuilder command, IntPtr processSecurity, IntPtr threadSecurity, bool inherit, uint flags, IntPtr environment, string cwd, ref Extended startup, out ProcessInfo process);
    [DllImport("kernel32.dll", SetLastError=true)] static extern bool GetProcessTimes(IntPtr process, out long creation, out long end, out long kernel, out long user);
    [DllImport("kernel32.dll", SetLastError=true)] static extern IntPtr OpenProcess(uint access, bool inherit, uint pid);
    [DllImport("kernel32.dll", SetLastError=true)] static extern bool IsProcessInJob(IntPtr process, IntPtr job, out bool member);
    [DllImport("kernel32.dll", SetLastError=true)] static extern uint WaitForSingleObject(IntPtr handle, uint milliseconds);
    [DllImport("kernel32.dll", SetLastError=true)] static extern bool GetExitCodeProcess(IntPtr process, out uint code);
    [DllImport("kernel32.dll")] static extern IntPtr GetStdHandle(int which);
    [DllImport("kernel32.dll", SetLastError=true)] static extern bool SetHandleInformation(IntPtr handle, uint mask, uint flags);
    [DllImport("kernel32.dll")] static extern bool SetStdHandle(int which, IntPtr handle);
    [DllImport("kernel32.dll")] static extern uint GetCurrentProcessId();
    [DllImport("kernel32.dll")] static extern IntPtr GetCurrentProcess();
    [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr handle);
    static readonly JavaScriptSerializer Json = new JavaScriptSerializer();
    static StreamWriter writer;
    static void Check(bool ok) { if (!ok) throw new Win32Exception(Marshal.GetLastWin32Error()); }
    static object Identity(uint pid, IntPtr handle, uint parent) {
        long born,end,kernel,user; Check(GetProcessTimes(handle,out born,out end,out kernel,out user));
        return new { pid=pid, parentPid=parent, born=DateTime.FromFileTimeUtc(born).ToString("yyyy-MM-ddTHH:mm:ss.fffffffZ",System.Globalization.CultureInfo.InvariantCulture) };
    }
    static void Send(object value) { writer.WriteLine(Json.Serialize(value)); writer.Flush(); }
    static Accounting Counts(IntPtr job) {
        int size=Marshal.SizeOf(typeof(Accounting)); IntPtr data=Marshal.AllocHGlobal(size);
        try { uint returned; Check(QueryInformationJobObject(job,1,data,(uint)size,out returned)); if(returned!=size)throw new InvalidDataException(); return (Accounting)Marshal.PtrToStructure(data,typeof(Accounting)); }
        finally { Marshal.FreeHGlobal(data); }
    }
#if NATIVE_ACQUISITION_TEST
    // Compiled only into the separately named test executable. The host test
    // gates a single real enumeration -> OpenProcess boundary; no worker can
    // supply ownership facts, and production builds contain no such channel.
    static bool acquisitionGated;
    static uint AcquisitionBoundary(uint pid, uint root) {
        string pipe=Environment.GetEnvironmentVariable("ROUND10_ACQUISITION_PIPE");
        if(pid==root || acquisitionGated || String.IsNullOrEmpty(pipe))return pid;
        using(var channel=new NamedPipeClientStream(".",pipe,PipeDirection.InOut,PipeOptions.None)) {
            channel.Connect();
            using(var input=new StreamReader(channel))
            using(var output=new StreamWriter(channel)) {
                output.WriteLine(pid);output.Flush();
                string reply=input.ReadLine();
                if(reply=="skip")return pid;
                acquisitionGated=true;
                if(reply=="denied")throw new Win32Exception(5);
                return String.IsNullOrEmpty(reply)?pid:UInt32.Parse(reply);
            }
        }
    }
#endif
    static object[] Members(IntPtr job, uint count, uint root, IntPtr rootHandle) {
        // Buffer growth is driven only by a kernel ERROR_MORE_DATA result, not
        // by a clock, delay, deadline or whole-machine process enumeration.
        int capacity=(int)Math.Max(count,1)+16;
        for(;;) {
            int size=8+capacity*IntPtr.Size; IntPtr data=Marshal.AllocHGlobal(size);
            try {
                uint returned; bool ok=QueryInformationJobObject(job,3,data,(uint)size,out returned);
                if(!ok && Marshal.GetLastWin32Error()==234) { capacity=checked(capacity*2); continue; }
                Check(ok); int length=Marshal.ReadInt32(data,4); if(length<0||length>capacity)throw new InvalidDataException();
                var rows=new List<object>();
                for(int i=0;i<length;i++) {
                    uint pid=checked((uint)Marshal.ReadIntPtr(data,8+i*IntPtr.Size).ToInt64());
#if NATIVE_ACQUISITION_TEST
                    pid=AcquisitionBoundary(pid,root);
#endif
                    IntPtr handle=pid==root?rootHandle:OpenProcess(0x101000,false,pid);
                    if(handle==IntPtr.Zero) {
                        int error=Marshal.GetLastWin32Error();
                        // The enumerated generation can naturally disappear
                        // before OpenProcess. ERROR_INVALID_PARAMETER for this
                        // valid PID/access request means it no longer exists.
                        // Access denial and all other incomplete observations
                        // remain failures; they must never be treated as empty.
                        if(pid!=root && error==87)continue;
                        throw new Win32Exception(error);
                    }
                    try {
                        // Enumeration supplies a PID, not the identity of the
                        // later opened generation. Bind ownership to THAT handle
                        // before reading or attributing its creation identity.
                        bool member;Check(IsProcessInJob(handle,job,out member));
                        if(member)rows.Add(Identity(pid,handle,pid==root?GetCurrentProcessId():0));
                    }
                    finally { if(pid!=root)CloseHandle(handle); }
                }
                return rows.ToArray();
            } finally { Marshal.FreeHGlobal(data); }
        }
    }
    static string Quote(string arg) {
        var b=new StringBuilder("\""); int slashes=0;
        foreach(char c in arg) { if(c=='\\') { slashes++; continue; } if(c=='\"')b.Append('\\',slashes*2+1);else b.Append('\\',slashes); slashes=0;b.Append(c); }
        b.Append('\\',slashes*2);b.Append('"');return b.ToString();
    }
    static void Run(string pipe, string token) {
        using(var channel=new NamedPipeClientStream(".",pipe,PipeDirection.InOut,PipeOptions.None)) {
            channel.Connect();
            using(var reader=new StreamReader(channel,new UTF8Encoding(false),false,4096,true))
            using(writer=new StreamWriter(channel,new UTF8Encoding(false),4096,true)) {
                Send(new {type="hello",token=token,observer=Identity(GetCurrentProcessId(),GetCurrentProcess(),0)});
                var config=Json.Deserialize<Dictionary<string,object>>(reader.ReadLine());
                if((string)config["token"]!=token)throw new InvalidDataException();
                IntPtr job=IntPtr.Zero, port=IntPtr.Zero, attributes=IntPtr.Zero, jobValue=IntPtr.Zero, handlesValue=IntPtr.Zero, environment=IntPtr.Zero;
                ProcessInfo process=new ProcessInfo(); bool created=false, attributesReady=false; Thread rootWait=null;
                try {
                    job=CreateJobObjectW(IntPtr.Zero,null);Check(job!=IntPtr.Zero);
                    port=CreateIoCompletionPort(new IntPtr(-1),IntPtr.Zero,IntPtr.Zero,1);Check(port!=IntPtr.Zero);
                    var association=new PortInfo {key=new IntPtr(1),port=port};Check(SetInformationJobObject(job,7,ref association,(uint)Marshal.SizeOf(typeof(PortInfo))));
                    IntPtr size=IntPtr.Zero;InitializeProcThreadAttributeList(IntPtr.Zero,2,0,ref size);
                    attributes=Marshal.AllocHGlobal(size);Check(InitializeProcThreadAttributeList(attributes,2,0,ref size));attributesReady=true;
                    jobValue=Marshal.AllocHGlobal(IntPtr.Size);Marshal.WriteIntPtr(jobValue,job);
                    Check(UpdateProcThreadAttribute(attributes,0,new IntPtr(0x2000D),jobValue,new IntPtr(IntPtr.Size),IntPtr.Zero,IntPtr.Zero));
                    var startup=new Extended();startup.startup.cb=Marshal.SizeOf(typeof(Extended));startup.attributes=attributes;startup.startup.flags=0x100;
                    startup.startup.input=GetStdHandle(-10);startup.startup.output=GetStdHandle(-11);startup.startup.error=GetStdHandle(-12);
                    IntPtr[] handles={startup.startup.input,startup.startup.output,startup.startup.error};handlesValue=Marshal.AllocHGlobal(IntPtr.Size*3);
                    for(int i=0;i<3;i++){Check(SetHandleInformation(handles[i],1,1));Marshal.WriteIntPtr(handlesValue,i*IntPtr.Size,handles[i]);}
                    Check(UpdateProcThreadAttribute(attributes,0,new IntPtr(0x20002),handlesValue,new IntPtr(IntPtr.Size*3),IntPtr.Zero,IntPtr.Zero));
                    var args=(System.Collections.ArrayList)config["args"];string executable=(string)config["command"];
                    var command=new StringBuilder(Quote(executable));foreach(string arg in args)command.Append(" ").Append(Quote(arg));
                    var variables=(Dictionary<string,object>)config["env"];var names=new List<string>(variables.Keys);names.Sort(StringComparer.OrdinalIgnoreCase);
                    var block=new StringBuilder();foreach(string name in names)block.Append(name).Append('=').Append((string)variables[name]).Append('\0');block.Append('\0');
                    environment=Marshal.StringToHGlobalUni(block.ToString());
                    // No suspended fallback: failure here has executed no worker.
                    Check(CreateProcessW(executable,command,IntPtr.Zero,IntPtr.Zero,true,0x08080400,environment,(string)config["cwd"],ref startup,out process));created=true;
                    foreach(IntPtr h in handles)CloseHandle(h);SetStdHandle(-10,IntPtr.Zero);SetStdHandle(-11,IntPtr.Zero);SetStdHandle(-12,IntPtr.Zero);
                    object root=Identity(process.pid,process.process,GetCurrentProcessId());
                    Send(new {type="started",root=root});
                    bool rootClosed=false, uncertain=false;uint exitCode=0;long sequence=0;
                    // One blocking kernel wait, woken only by natural root completion.
                    bool rootWaitFailed=false;
                    rootWait=new Thread(delegate(){rootWaitFailed=WaitForSingleObject(process.process,0xFFFFFFFF)!=0;PostQueuedCompletionStatus(port,0,new IntPtr(2),IntPtr.Zero);});rootWait.Start();
                    for(;;) {
                        Accounting accounting=Counts(job);object[] members=new object[0];
                        try {members=Members(job,accounting.active,process.pid,process.process);}catch {uncertain=true;Send(new {type="failure",reason="member_identity_unavailable"});}
                        bool empty=rootClosed&&accounting.active==0;
                        Send(new {type="sample",sequence=++sequence,active=accounting.active,total=accounting.total,rootClosed=rootClosed,exitCode=exitCode,members=members,empty=empty,uncertain=uncertain});
                        if(empty){rootWait.Join();break;}
                        uint message;IntPtr key,value;Check(GetQueuedCompletionStatus(port,out message,out key,out value,0xFFFFFFFF));
                        if(key==new IntPtr(2)) {if(rootWaitFailed)throw new InvalidDataException();Check(GetExitCodeProcess(process.process,out exitCode));rootClosed=true;}
                    }
                } catch {Send(new {type="failure",reason=created?"accounting_failed":"creation_failed"});}
                finally {
                    // Resource handles only. The job has no limits; releasing
                    // these handles cannot close windows or affect any process.
                    if(rootWait!=null)rootWait.Join();
                    if(process.thread!=IntPtr.Zero)CloseHandle(process.thread);if(process.process!=IntPtr.Zero)CloseHandle(process.process);
                    if(attributes!=IntPtr.Zero){if(attributesReady)DeleteProcThreadAttributeList(attributes);Marshal.FreeHGlobal(attributes);}
                    if(jobValue!=IntPtr.Zero)Marshal.FreeHGlobal(jobValue);if(handlesValue!=IntPtr.Zero)Marshal.FreeHGlobal(handlesValue);if(environment!=IntPtr.Zero)Marshal.FreeHGlobal(environment);
                    if(job!=IntPtr.Zero)CloseHandle(job);if(port!=IntPtr.Zero)CloseHandle(port);
                }
            }
        }
    }
    public static void Main(string[] args) { try {if(args.Length==2)Run(args[0],args[1]);} catch { /* Broken observation remains UNKNOWN at the host. */ } }
}
