"""Read-only Win32 metadata for ONE owned helper console; no polling/UI changes."""
import ctypes as c
from ctypes import wintypes as w
import json, sys
k=c.WinDLL('kernel32',use_last_error=True);u=c.WinDLL('user32',use_last_error=True)
k.AttachConsole.argtypes=[w.DWORD];k.AttachConsole.restype=w.BOOL
k.GetConsoleWindow.restype=w.HWND
k.GetConsoleProcessList.argtypes=[c.POINTER(w.DWORD),w.DWORD];k.GetConsoleProcessList.restype=w.DWORD
u.IsWindowVisible.argtypes=[w.HWND];u.IsWindowVisible.restype=w.BOOL
u.GetWindowThreadProcessId.argtypes=[w.HWND,c.POINTER(w.DWORD)];u.GetWindowThreadProcessId.restype=w.DWORD
u.GetClassNameW.argtypes=[w.HWND,w.LPWSTR,c.c_int];u.GetClassNameW.restype=c.c_int
if sys.argv[1]=='event-thread':
    # WinEvent's raw eventThread is the generating thread, unlike the console
    # HWND's queried owner PID/thread, which Windows can override to the client.
    k.OpenThread.argtypes=[w.DWORD,w.BOOL,w.DWORD];k.OpenThread.restype=w.HANDLE
    k.GetProcessIdOfThread.argtypes=[w.HANDLE];k.GetProcessIdOfThread.restype=w.DWORD
    k.CloseHandle.argtypes=[w.HANDLE]
    h=k.OpenThread(0x0800,False,int(sys.argv[2]))
    if not h:raise c.WinError(c.get_last_error())
    try:print(json.dumps({'eventThread':int(sys.argv[2]),'pid':k.GetProcessIdOfThread(h)}))
    finally:k.CloseHandle(h)
else:
    pid=int(sys.argv[1]);k.FreeConsole()
    attached=bool(k.AttachConsole(pid));error=c.get_last_error() if not attached else None
    hwnd=k.GetConsoleWindow() if attached else None
    ids=(w.DWORD*64)();count=k.GetConsoleProcessList(ids,64) if attached else 0
    host=w.DWORD();thread=u.GetWindowThreadProcessId(hwnd,c.byref(host)) if hwnd else 0
    cls=c.create_unicode_buffer(256);class_ok=u.GetClassNameW(hwnd,cls,256) if hwnd else 0
    print(json.dumps({'ownedPid':pid,'attached':attached,'attachError':error,'hwnd':str(hwnd) if hwnd else None,'visible':bool(u.IsWindowVisible(hwnd)) if hwnd else None,'consoleMembers':list(ids[:min(count,64)]),'consoleMemberCount':count,'queriedWindowOwnerPid':host.value if thread else None,'className':cls.value if class_ok else None}))
    if attached:k.FreeConsole()
