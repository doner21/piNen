# Windows Pi startup and `@` autocomplete

`agent/setup.ps1` installs the pinned gentle-engram 0.1.8 companion and its
Windows launch fix. It also runs the scoped bundled autocomplete patch for
the supported stock Pi 0.87.1 layout. Setup skips the bundled patch on a
shared-login runtime: that runtime verifies its existing bundle hashes. The
Engram fix still installs, and PC2's Standard modular CLI already hides its
own autocomplete `fd`. Unrecognized source is left unchanged. The Engram
executable and data are not upgraded by these fixes.
On non-Windows the companion launch is unchanged.

Engram needs a real hidden console so its Git children inherit it. Hiding the
Node launch alone does not cover an already detached, console-less server.
The companion uses a hidden PowerShell helper to start Engram with
`-WindowStyle Hidden`. It preserves the caller's `PATHEXT` and supplies normal
lookup defaults if missing, so Git-backed project resolution still works.
The bundled Pi autocomplete change hides its separate `fd` subprocess; it does
not change completion results.

## PC2 checks (isolated before/after)

| Scenario | Before | After |
| --- | --- | --- |
| Start Engram 1.17.0 in a fixture Git project and query project identity | 9 Git launches, 9 visible console/Terminal SHOW events | 9 Git launches, 0 SHOW events; same `git_remote` project identity |
| Type `@alp` in the stock bundled Pi 0.87.1 editor | 7 `fd` launches without hiding; 7 SHOW events | 8 hidden `fd` launches, 0 SHOW events; `alpha.txt` completion still offered |

The runs used actual executable children, PID ancestry, Git Trace2, and
Windows WinEvent SHOW notifications. Both editors submitted a local mock turn
and exited normally. Plain text keystrokes were a control and did not spawn
`fd`. PC2's Standard modular Pi CLI already hides its own autocomplete `fd`.

For the scoped patch, use `node agent/core-patch/reapply-pi-core-patch.mjs apply-autocomplete`.
It prints the backup path if it changes a chunk. `rollback <backup-id>` restores
that exact chunk; full `apply`/`verify` is a separate maintenance operation.

A companion reinstall does not move or stop an existing Engram service. For a
real-use check after a normal service restart, open a fresh Pi window in a Git
repo, type plain text then `@` and a filename prefix, and submit a prompt. No
extra window should appear; autocomplete and memory should still work.
