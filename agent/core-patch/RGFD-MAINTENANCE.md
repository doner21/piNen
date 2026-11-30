# Urgent rg/fd console fix — isolated candidate

22 October 2026, Level 1. No live install, reload, restart or commit by writer.

## Changes

- Existing modular rg/fd hiding definitions retained and checked for a single
  semantic spawn. Active bundle targets discovered from the real bin dependency
  graph, with exact current-call/binding checks and no unrelated minified edits.
- Fully applied means 13/13; modular-only 11/11 is not green. New backups record
  exact paths, including the active chunk; rollback restores those exact bytes.
- The existing compatibility types anchor was narrowed to the unique
  `getCommands(): SlashCommandInfo[];` declaration because 0.87.1 changed the
  adjacent setModel documentation. Compatibility behavior is unchanged.
- `round10.1-helper.mjs` retained here so the future local commit contains the
  entire helper fix. Windows uses the small `hidden-console-launch.mjs` bridge:
  Start-Process Hidden, real hidden console, no DETACHED_PROCESS. The bridge
  and helper are naturally awaited. Non-Windows retains detached:true.

## Focused tests

```text
node agent/core-patch/rgfd-maintenance.test.mjs <read-only-current-package>
node agent/core-patch/verify-patch-command-registration.mjs
node agent/extensions/agent-new-session/public-command-dispatch.test.mjs
node agent/extensions/agent-reload/public-command-dispatch.test.mjs
node agent/extensions/agent-new-session/diagnostics-isolation.test.mjs
node agent/extensions/agent-reload/_verify-static.mjs
```

For registration verification, set PI_CORE_ROOT to the PRIVATE green package
printed by the maintenance test. The maintenance test never applies to its
baseline; it copies only target sources/the JS graph, not dependencies/config.
It proves apply/verify/idempotence, false modular-only green, ambiguous/missing
anchor refusal with target bytes unchanged, and exact original rollback.

Actual tools/window check, Windows only:

```text
node agent/core-patch/real-tools.test.mjs <installed-read-only-package> <private-green-package> <existing-observer.cjs> <existing-precompiled-observer.exe> <python.exe>
```

The small runner uses the candidate hidden-console launcher and an explicit
known-actors observer (no WMI trace/elevation). Node load hooks substitute private
patched bytes at the original Pi module URLs: actual Pi tool implementations,
actual exports/dependencies, actual rg/fd executables; no mock/custom operations,
source extraction or model turn. Patcher fixtures do not contain node_modules.
Console metadata is queried read-only with Python ctypes AttachConsole,
GetConsoleWindow/GetConsoleProcessList/IsWindowVisible. The observer is reused
read-only from the separate existing stage; no native build or Engram replay.

Observed final run: four successful real tool calls, hidden console attached to
the worker, no owned or unresolved SHOW events, four hidden executable children
closed 0. The initial hidden conhost and its HWND also closed; eight exact watched
actors closed, plus the synchronous raw-thread metadata query and observer closed 0.
The host is identified by OpenThread/GetProcessIdOfThread on the raw WinEvent
CREATE eventThread while the worker waits, NOT the overridable HWND owner PID.
The observer unhooked/joined normally. CREATE/client ownership
PID transitions on that console remain an observer identity-conflict annotation,
not a fabricated attribution PASS. Outside registered actors is unknown; metadata
is not physical/compositor proof. New OpenConsole/Terminal windows attributable
to rg/fd were not observed. The accepted helper hidden conhost existed before
operations and is not a tool flash.

One setup attempt passed a source-only fixture instead of the installed runtime,
so it failed at the missing SDK index before any rg/fd call. Its worker/bridge
and observer were naturally awaited. A second completed tool run used an older
precompiled observer; the final bounded run used the existing final metadata
observer and retained the hidden console host's exact handle/closure too.
A later host-registration assertion caught Windows overriding the CREATE
callback's queried PID to Node. That test seam now queries the raw eventThread's
process and registers it before releasing tool dispatch. Final check passes;
no additional product launcher change or physical-window experiment was needed.

## Real orchestrator launch path (unchanged)

Both `pi-orchestrator-extension/src/index.ts` and `src/substrate.ts` build
windowsHide:true piped launch options, then call `spawnOwnedWorker`.
`src/worker-ownership.ts` rejects detached launches and starts the existing native
observer hidden. Native `windows-job-observer.cs` CreateProcessW uses
0x08080400 = CREATE_NO_WINDOW | EXTENDED_STARTUPINFO_PRESENT |
CREATE_UNICODE_ENVIRONMENT, not DETACHED_PROCESS. The mission RPC worker also
uses `detached: process.platform !== "win32"`. No same Windows-detached gap in
these real worker routes; no orchestrator edit was justified. The separate
legacy EPERM attempt builder is not changed or invoked by this task.

## Installation plan — AFTER coordinator review and owner's merge word

1. Coordinator reviews this candidate and commits locally only after fresh Astra
   HIGH review passes. No writer commit/push. Do not merge into live before the
   later owner merge word or explicit coordinator clarification.
2. Merge only the listed task files; preserve live unrelated dirty work.
3. Run standalone patcher check/apply/verify only when installation is authorized;
   it backs up modular files and the active bundle first. Never run the slash
   wrapper now (it reloads). Already imported core stays unchanged until a future
   separately approved fresh runtime; no global Pi reload/restart now.
4. If separately approved for FUTURE helper launches, back up
   `general_bot/round10.1-helper.mjs`, then copy this repo's reviewed helper AND
   `hidden-console-launch.mjs` beside it. Invoke the launcher from an owned hidden
   background process and retain/await its close. Never rewrite running helpers.
5. No Engram/Pivot runtime, final review or results are changed. rg/fd flashes are
   a separate source: those events neither blame nor clear Engram.

Round10.2 follow-up ONLY: the orchestrator whole-PC Get-CimInstance Win32_Process
~0.8s / 309 snapshots in four minutes from the SSI M2b-end host is wasteful bug9
class work. Do not fix its poller/snapshot loop or touch the running frozen copy
as part of this urgent fix.
