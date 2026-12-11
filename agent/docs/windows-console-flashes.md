# Windows Pi startup and `@` autocomplete

The Windows one-click installer includes the bundled `@` autocomplete fix
in its hash-verified `agent/runtime` overlay. The default Engram MCP launcher
already runs hidden; fresh installs do not add the legacy gentle-engram companion.

`agent/setup.ps1` runs the scoped autocomplete patch on stock Pi 0.87.1 and
skips managed shared-login runtimes. For legacy setups where the successful
npm install leaves gentle-engram in `agent/npm/node_modules`, setup also runs
`hide-engram-console.cjs`. The helper accepts only the exact upstream 0.1.8
source and is idempotent. PC2's Standard modular CLI already hides its own
autocomplete `fd`. Unrecognized source is left unchanged. Neither console fix
upgrades the Engram binary or modifies its data.
On non-Windows the companion launch is unchanged.

Engram needs a real hidden console so its Git children inherit it. Hiding the
Node launch alone does not cover an already detached, console-less server.
The legacy companion uses a hidden PowerShell helper to start Engram with
`-WindowStyle Hidden`. Like upstream, the helper confirms launch, not command
completion (including `sync --import`). It preserves the caller's `PATHEXT` and supplies normal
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
