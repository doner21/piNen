// Private copied Windows inventory helper. Only local, already-validated PIDs.
// QUERY_LIMITED_INFORMATION and SYNCHRONIZE (zero-time liveness wait) only.
// The image path is never exported; no process result/handle survives a row.
export const inventoryIdentity = String.raw`
Add-Type -TypeDefinition @'
using System;
using System.Globalization;
using System.Runtime.InteropServices;
using System.Text;
using Microsoft.Win32.SafeHandles;
public static class PinenInventoryIdentity {
 [DllImport("kernel32.dll", SetLastError=true)] static extern SafeProcessHandle OpenProcess(uint access, bool inherit, int pid);
 [DllImport("kernel32.dll", SetLastError=true)] static extern uint WaitForSingleObject(SafeProcessHandle process, uint ms);
 [DllImport("kernel32.dll", SetLastError=true)] static extern bool GetProcessTimes(SafeProcessHandle process, out long born, out long exited, out long kernel, out long user);
 [DllImport("kernel32.dll", EntryPoint="QueryFullProcessImageNameW", CharSet=CharSet.Unicode, ExactSpelling=true, SetLastError=true)]
 static extern bool QueryFullProcessImageName(SafeProcessHandle process, uint flags, [Out] StringBuilder image, ref int length);
 const uint Running = 258;
 public static bool Live(SafeProcessHandle process) {
  return process != null && !process.IsInvalid && !process.IsClosed && WaitForSingleObject(process,0) == Running;
 }
 // Zero lifetime value means unknown, never a proof. No path leaves this method.
 static long NodeBirth(SafeProcessHandle process) {
  long fileTime, exit, kernel, user;
  if (!GetProcessTimes(process,out fileTime,out exit,out kernel,out user)) return 0;
  int size=32768;
  var image=new StringBuilder(size);
  if (!QueryFullProcessImageName(process,0,image,ref size) || size < 9) return 0;
  string path=image.ToString(0,size);
  int start=path.LastIndexOf('\\')+1;
  if (start <= 0 || path.Length-start != 8 || String.Compare(path,start,"node.exe",0,8,StringComparison.OrdinalIgnoreCase)!=0) return 0;
  try { return new DateTimeOffset(DateTime.FromFileTimeUtc(fileTime)).ToUnixTimeMilliseconds(); }
  catch(ArgumentOutOfRangeException) { return 0; }
 }
 public static string Observe(int pid) {
  using(var process=OpenProcess(0x00101000,false,pid)) {
   int error=Marshal.GetLastWin32Error();
   if(process.IsInvalid) return error==87 && pid>0 ? "gone" : "unknown";
   var state=WaitForSingleObject(process,0);
   if(state==0) return "gone";
   if(state!=Running) return "unknown";
   long birth=NodeBirth(process);
   state=WaitForSingleObject(process,0);
   if(state==0) return "gone";
   return state==Running && birth>0 ? birth.ToString(CultureInfo.InvariantCulture) : "unknown";
  }
 }
 public static SafeProcessHandle Match(int pid,long expectedBirth) {
  var process=OpenProcess(0x00101000,false,pid);
  bool keep=false;
  try {
   keep=expectedBirth>0 && Live(process) && NodeBirth(process)==expectedBirth && Live(process);
   return keep ? process : null;
  } finally { if(!keep) process.Dispose(); }
 }
}
'@
`;
