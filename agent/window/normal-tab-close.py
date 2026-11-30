"""Retain one exact process handle until natural exit; never terminate or type.

Input and initial observation are structured files in the caller's new external
scratch. Only an exposed console-owner -> single-tab Terminal association is
supported. Pseudoconsole/legacy layouts without that association fail closed.
"""
import ctypes
from ctypes import wintypes as W
import json
import os
import sys
import threading


def observe(input_file):
    with open(input_file, encoding='utf-8') as stream:
        data = json.load(stream)
    pid = data['pid']
    if type(pid) is not int or not 0 < pid <= 0xffffffff:
        raise ValueError('unsupported')
    k = ctypes.WinDLL('kernel32', use_last_error=True)
    u = ctypes.WinDLL('user32', use_last_error=True)
    k.OpenProcess.argtypes = [W.DWORD, W.BOOL, W.DWORD]
    k.OpenProcess.restype = W.HANDLE
    k.CloseHandle.argtypes = [W.HANDLE]
    k.GetProcessTimes.argtypes = [W.HANDLE] + [ctypes.POINTER(W.FILETIME)] * 4
    k.GetProcessTimes.restype = W.BOOL
    k.WaitForSingleObject.argtypes = [W.HANDLE, W.DWORD]
    k.WaitForSingleObject.restype = W.DWORD
    k.CreateEventW.argtypes = [W.LPVOID, W.BOOL, W.BOOL, W.LPCWSTR]
    k.CreateEventW.restype = W.HANDLE
    k.SetEvent.argtypes = [W.HANDLE]
    k.WaitForMultipleObjects.argtypes = [W.DWORD, ctypes.POINTER(W.HANDLE), W.BOOL, W.DWORD]
    k.WaitForMultipleObjects.restype = W.DWORD
    k.GetExitCodeProcess.argtypes = [W.HANDLE, ctypes.POINTER(W.DWORD)]
    k.GetConsoleWindow.restype = W.HWND
    k.AttachConsole.argtypes = [W.DWORD]
    k.AttachConsole.restype = W.BOOL
    u.GetWindow.argtypes = [W.HWND, W.UINT]
    u.GetWindow.restype = W.HWND
    u.IsWindowVisible.argtypes = [W.HWND]
    u.IsWindowVisible.restype = W.BOOL
    u.GetClassNameW.argtypes = [W.HWND, W.LPWSTR, ctypes.c_int]
    u.GetWindowThreadProcessId.argtypes = [W.HWND, ctypes.POINTER(W.DWORD)]

    def birth(handle):
        creation, end, kernel, user = W.FILETIME(), W.FILETIME(), W.FILETIME(), W.FILETIME()
        if not k.GetProcessTimes(handle, ctypes.byref(creation), ctypes.byref(end), ctypes.byref(kernel), ctypes.byref(user)):
            raise ValueError('unknown birth')
        return str((creation.dwHighDateTime << 32) | creation.dwLowDateTime)

    process = k.OpenProcess(0x101000, False, pid)  # SYNCHRONIZE | QUERY_LIMITED_INFORMATION
    if not process:
        raise ValueError('unknown process; PID absence is not exit evidence')
    terminal = None
    cancel = k.CreateEventW(None, True, False, None)
    if not cancel:
        k.CloseHandle(process)
        raise ValueError('observer cancellation unavailable')
    # EOF is our owning router releasing this observer, not a target signal.
    control = os.dup(sys.stdin.fileno())
    def owner_closed():
        try:
            while os.read(control, 4096):
                pass
        finally:
            os.close(control)
            k.SetEvent(cancel)
    threading.Thread(target=owner_closed, daemon=True).start()
    try:
        created = birth(process)
        k.FreeConsole()
        if not k.AttachConsole(pid):
            raise ValueError('console unsupported')
        try:
            console = k.GetConsoleWindow()
            hwnd = console
            visited = set()
            while hwnd and hwnd not in visited:
                visited.add(hwnd)
                class_name = ctypes.create_unicode_buffer(256)
                if not u.GetClassNameW(hwnd, class_name, 256):
                    raise ValueError('unknown console owner')
                if class_name.value == 'CASCADIA_HOSTING_WINDOW_CLASS' and u.IsWindowVisible(hwnd):
                    break
                hwnd = u.GetWindow(hwnd, 4)  # GW_OWNER, never title matching
            else:
                raise ValueError('Terminal owner association unsupported')
            terminal_pid = W.DWORD()
            if not u.GetWindowThreadProcessId(hwnd, ctypes.byref(terminal_pid)):
                raise ValueError('unknown Terminal identity')
            terminal = k.OpenProcess(0x101000, False, terminal_pid.value)
            if not terminal or k.WaitForSingleObject(process, 0) != 258:
                raise ValueError('capture requires live original process')
            capture = dict(pid=pid, birth=created, console=str(console), hwnd=str(hwnd),
                           terminalPid=terminal_pid.value, terminalBirth=birth(terminal))
            initial = data['captureFile']
            temporary = initial + '.tmp'
            with open(temporary, 'x', encoding='utf-8', newline='\n') as stream:
                json.dump(capture, stream)
            os.rename(temporary, initial)
        finally:
            k.FreeConsole()
        # A retained handle, NOT a later PID lookup, positively witnesses exit.
        # Wait for target exit OR owner EOF; no polling, deadline or force close.
        outcome = k.WaitForMultipleObjects(2, (W.HANDLE * 2)(process, cancel), False, 0xffffffff)
        if outcome == 1:
            return dict(status='cancelled', birth=created)
        if outcome != 0:
            raise ValueError('exit unknown')
        code = W.DWORD()
        if not k.GetExitCodeProcess(process, ctypes.byref(code)):
            raise ValueError('exit unknown')
        return dict(status='exited', birth=created)
    finally:
        if terminal:
            k.CloseHandle(terminal)
        k.CloseHandle(process)
        # The daemon reader may still be waiting for EOF on natural target exit.
        # Process termination releases the event, avoiding a thread/handle race.


if __name__ == '__main__':
    try:
        if os.name != 'nt' or len(sys.argv) != 2 or not os.path.isabs(sys.argv[1]):
            raise ValueError('unsupported arguments')
        result = observe(sys.argv[1])
    except Exception:
        result = dict(status='unknown')
    print(json.dumps(result), flush=True)
