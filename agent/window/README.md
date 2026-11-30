# Separate Pi windows (Windows)

## Job4 recovery candidate (not installed)

The forum router now uses its existing sweep and `routes.json` reservations.
Only registrations/reconnects actually observed by this router are supervised:
300000ms without heartbeat, or 180000ms after a validated received replacement
shutdown event without exact continuity, produces one own-topic notice.
Disconnect is not that event. Quit/logoff suppress; heartbeat, reconnect and
exact session/file/parent continuity cancel pending destructive follow-through.
Folder/name similarity never establishes a successor. Historical routes are not
mass-reopened. Existing retirement/production-bot/customer-email/uncertain-identity
exclusions are unchanged; protected targets are notification-only.

Reservation stages are spent even when the notice, close or open is uncertain.
Restart does not replay them. `status().supervision` exposes topic/stage, not
control capabilities. Pending effects are separate from `Router.tail` and
`windowJobs`. There is no new timer, retry loop or deadline. An unresponsive
control/open can remain pending; it never authorizes blind closure or a retry.
A failed recovery after a confirmed initial alert gets one stopped/no-retry
notice; an uncertain initial send is not resent. Router stop fences late effects
and writes, releases its observer inputs and joins their natural closure without
waiting for an unconfirmed opener.

A live owning TopicSession receives a control frame, never text input. It checks
its current managed generation/accounting, actual SDK idle/pending messages and
empty draft, uses existing public host admission, and immediately requests its
own normal `ctx.shutdown()`. Missing support, busy/accepted/unknown work or a
protected identity refuses. Shutdown writes only a best-effort bounded frame on
the current transport before the existing close-FIRST cleanup; no ACK, drain,
reconnect or delay precedes closure. Received shutdown-event evidence does not
claim runtime teardown/process exit.

`normal-tab-close.cjs` / `.py` use interpreted Python ctypes and PowerShell UI
Automation. They require an exposed console-owner-to-Terminal HWND association,
exact process creation identity, **one tab and one exposed TermControl pane**,
selected TabItem and its unique CloseButton RuntimeIds. An authenticated owning
generation must acknowledge capture while still alive, fencing capture of a
reused PID. A Python observer retains the original process handle until natural
exit; PID absence is never exit/tab proof. Only after positive exact process
exit does the helper revalidate the retained tab and invoke its normal exact
CloseButton once, or positively observe the exact Terminal disappearing.
Selection/identity/tree changes and unconfirmed disappearance stop. No typing,
force termination, title-only window closure, DLL or native build is used.

Requirements/limits: Windows, an existing Python 3 launcher (the OS user's
`AppData/Local/Programs/Python/Launcher/py.exe`, or `C:\\Windows\\py.exe`),
Windows PowerShell/UIAutomation, and that exposed owner/single-pane layout.
Legacy consoles, multi-tab/split-pane windows, inaccessible UIA, pseudoconsole
layouts without a provable owner mapping and delayed/unconfirmed UI removal
fail closed. Unsupported adapters do not start observers they cannot acknowledge.
An observer ends on captured-process exit or owning-router EOF; failed capture
also releases it. Closing its input releases handles without signalling the
target, force termination or a polling loop. Helper children use fresh canonical external scratch, exclusive output
handles and allowlisted NONAUTH environments. Real OS behavior is **unproven by
the source tests**; the parent owns the isolated owned-window check.

Recovery alone calls the normal `openWindow` pipeline in `open` mode, exact
folder and literal `read your RESUME and carry on`, with generation rechecks at
ordinary async admission boundaries. Its fresh profile reads only normal
settings and selected PUBLIC `models.json` metadata; writes only allowlisted
model/provider/thinking defaults and resource declarations; and requires the
existing shared login. It never copies auth, private settings, MCP/cache,
context/history or scheduler stores and never falls back to auth or another
route. Currently only explicit openai-codex defaults with complete supported
public per-model metadata are supported. Implicit/built-in-only defaults,
provider-wide overrides, model filters or custom thinking budgets refuse rather
than switch defaults. Existing installed-resource resolution remains required;
no install is added. Ordinary user `open_window` keeps its preexisting behavior
(including its preexisting copy policy described below).

Finite source regression, including unchanged `busy-bot.test.cjs`:

```text
pi-test-node-file {"test":"C:/Users/you/runs/general_bot/2026-11-20-window-recovery/supervisor.test.cjs"}
```

Use only the bound adapter with `timeout:null`. Synthetic FS/clock/IPC/UI and
released promises exercise actual source methods/modules; no live services,
providers, processes, windows or real timers are used by the test. The test's
beforeExit completion guard rejects a suite stranded on a synthetic promise.
Adapter-created syntax/runner/test children are separate, naturally joined
execution records, not OS window qualification. Parent alone reconciles the
whole launch tree. No installation/reload/restart/push is performed here.

## Read-only known-topic inventory (Item15 first slice)

Pi or Claude Code can call this standalone, dependency-free command (no SDK/router/launcher import):

```text
node <installed-agent>/window/status.cjs list --runtime "C:\absolute\topics-runtime"
node <installed-agent>/window/status.cjs list --runtime "C:\absolute\topics-runtime" --json
```

Explicit canonical absolute local topics-runtime only; no discovery/config/credentials or Telegram output. Only `routes.json` is read through a checked, always-closed handle. Links/junctions, aliases, hard-linked files, network/device syntax and detected file/ancestor changes refuse. Atomic saves can require a later manual retry; no internal retries. Missing/unreadable/invalid/unsupported state yields static stderr and a nonzero normal status; valid empty state succeeds.

JSON `schemaVersion: 1` and the readable view show `source: persisted-registry`, **recorded/unverified** full session ID, sanitized label, PID/model/loggedOn and `lastTelegramActivityAt` (Unix milliseconds). Every row has `liveStatus: unknown` and `activity: unknown`: **not** online/offline/idle/free/stuck/safe-to-restart authority. Coverage is Telegram topic bindings, including historical records, not every Terminal/Claude process. Old/reused PIDs, timestamps and loggedOn never prove liveness.

`targetKey` is `tg-registry-v1:<SHA-256 namespace>:topic:<topic>` (namespace hashes canonical runtime location plus group identity). Topic continuity is separate from the session occupant: rotation can preserve the key but change session ID. Names/cwd/PID are not stable identity. Relocation changes the namespace; recreation at the same location/group can reuse it.

Private paths/history, cwd, chatId, tickets/leases/capabilities and raw registry fields are omitted. Bounds: 1 MiB registry, 1,000 bindings, 2 MiB output. Consumed types/ranges and unique topic/session IDs are validated; IDs use Pi's ASCII alphabet, alphanumeric ends, max 200 characters. Free text: max 4,000 input/160 displayed characters, escaped terminal/bidi controls, recognizable credential/path suppression. **Arbitrary labels are not universally public-safe; inspect before sharing.** No activity producer, process query, writes/pruning or send/open/close/reload/restart; messaging/recovery/rotation are separate. production-bot2/customer emails are untouched.

Focused no-argv, in-memory production-path regression (no subprocesses, sockets, windows or fixture writes):

```text
pi-test-node-file {"test":"C:/Users/you/runs/general_bot/2026-11-11-r105-item15-build01/agent/window/status.test.cjs"}
```

Writer/reviewer each invoke once through bound bash with `timeout:null`, after all edits. `reference/SOURCE-PROVENANCE.json` proves baseline absence, not historical execution; the regression checks the actual new CLI path. Source qualification is not installed-use proof. Existing launching commands below are unchanged.

One shared helper, `window.cjs`, serves the `open_window` tool, `/window`, and the forum router's General `/new`. Nothing here activates a live installation.

## Use

- Ask Pi: “open a new window for a new project called demo-project, and say hello.”
- `/window new demo-project Say hello.`
- `/window open "folder with spaces" Say hello.`
- Telegram **General**: `/new demo-project Say hello.` Existing names open; otherwise valid names create a new project. Quote paths with spaces. Project-topic `/new` is consumed without delivery. Existing pinned group/allowlist checks run before launch effects.

Only the first name/path uses quote syntax. All entrypoints preserve the remaining instruction, including trailing whitespace. In the TUI a narrow `CustomEditor` integration submits `/window` before core input trimming; ordinary input still follows the usual editor and application keybindings. Instruction quotes, shell punctuation, leading options, `@file` and slash-like text are not executed or expanded. The tool accepts `new`, `open`, or `auto` and a separate optional `instruction` field.

A confirmed response names the new session's **own** Telegram topic, not merely a successful `wt.exe` invocation. Its first instruction and the exactly correlated first reply are sent to that topic. Later local conversations, repeated instructions, combined prompts and locally steered answers are not mirrored by launch correlation. Ordinary Telegram ticket-based conversations remain unchanged.

## Local configuration

Copy `config.example.json` to the user's agent directory as **`window.json`**, or select an absolute local file with `PI_WINDOW_CONFIG`. The empty example uses defaults; never put deployment IDs, credentials or a personal configuration in this source tree.

Optional fields (absolute local paths):

| Field | Default / meaning |
| --- | --- |
| `home` | Current OS user's home |
| `projectsRoot` | `<home>/projects` |
| `runtimeRoot` | Dedicated `pi-window-runtime` under Windows user Temp |
| `piCli` | Current Pi CLI, or conventional user npm installation's `dist/cli.js`; configure for other installations |
| `agentDir` | Usual configuration/credential source (`PI_CODING_AGENT_DIR`, otherwise `<home>/.pi/agent`); mutable state is copied per launch |
| `resourceAgentDir` | Optional installed-resource source; defaults to `agentDir` (useful for isolated staging) |
| `telegramExtension` | `<agentDir>/extensions/telegram-pi/index.ts` |
| `telegramRuntime` | Optional existing topic router runtime; otherwise the Telegram deployment selects it |
| `leanMethod` | `<agentDir>/docs/lean-working-method.md` |

`projectsRoot` must be below `home`. A missing immediate child root is created exclusively; deeper custom roots must already exist. `runtimeRoot` must be a dedicated directory under Windows user Temp, with an existing canonical parent. Startup state/config, including the selected Telegram runtime, cannot overlap an opened folder: overlapping requests refuse before creating a project or writing there. Do not point runtime/config at an existing project.

Normal configured model defaults and catalog are retained; no worker model/provider/thinking or continuation/session flags are supplied. Inherited worker/session metadata is removed. A new process starts in `wt.exe -w new -d <folder> --title <label> --suppressApplicationTitle --inheritEnvironment ...`, without a command shell. The Terminal launch explicitly uses `windowsHide: false`: hiding `wt.exe` can forward hidden startup state to the requested window. Ordinary helper commands remain hidden. Bootstrap composes the installed SDK services/session runtime and the genuine `InteractiveMode` TUI. It does **not** call CLI `main`, whose unconditional migrations and pre-trust settings lookup can mutate an existing project.

The child explicitly loads the usual installed global/package extensions, skills, prompt templates and themes through `resources.cjs`, using the SDK's manifest and resource-filter rules. Required configured packages/paths must already exist; startup never installs or migrates. Managed npm and conventional Windows global npm installations are resolved without invoking npm. A missing package, incompatible installed npm version, invalid resource or unavailable configured model refuses instead of silently degrading. Telegram loads first and window last, with their auto-discovered entries replaced rather than registered twice. Project resource discovery and project settings remain untrusted/disabled; read-only context discovery remains normal.

Ordinary resource reload rediscovers both filesystem additions under installed roots and newly declared installed packages/resource paths. The launcher binds an internal `declarationOrigin` to the **original launch-selected `config.agentDir`**, independently of private `agentDir` and `resourceAgentDir`. Bootstrap captures that binding; discovery/factory/reload reads only `packages`, `extensions`, `skills`, `prompts`, and `themes` from its checked `settings.json`. Package filters/order are retained; relative resource paths still resolve against `resourceAgentDir`, not the declaration directory. No resource-root, private-state or project settings file is guessed as an origin.

The reader rechecks the canonical non-alias directory and regular settings file on each read, closes its file handle, and permits ordinary atomic file replacements between reads. A settings file absent at launch means empty declarations until first observed creation; once present (including at launch), disappearance refuses rather than retaining stale declarations. Malformed JSON/selected declarations, aliases, project overlap, missing installed packages/required paths and loader errors refuse. Unrelated settings are not reapplied: runtime proxy, auth, model/thinking, retry, session storage/admission and project trust stay on the private startup path. No downloads, project resource discovery or SDK-wide settings reload are added.

The existing session/loader boundary publishes only a fully loaded, validated candidate; errors reject instead of advertising stale success. Normal SDK cache invalidation, extension shutdown, provider/tool rebuilding and extension-supplied resources remain SDK-owned. A rejected reload does not guarantee that an SDK-shut-down old extension runtime remains operational. Legacy/direct requests **without** `declarationOrigin` keep their startup declaration snapshot and can still discover new files under existing roots, but cannot acquire new settings declarations; they never guess an origin or refuse merely for absent metadata. Already-open windows need a normal reopen after separately authorized installation to acquire new bootstrap code; this source change does not hot-upgrade or reopen them.

Each launch copies settings, credentials, model catalogs, keybindings and usual global context into its own external agent directory (never links, session history, router operator authority or extension runtime state). Installed resource code remains read-only at its original source. In-memory settings discard discovery/session paths only **after** explicit resolution; configured model/thinking defaults are retained. A private window configuration preserves subsequent `open_window` launches against the same installed sources. OAuth refresh and extension state use the private agent directory; sessions are fresh and stored outside the project. Temporary/compiler caches and automatic catalog/package/version updates remain disabled or external. The launcher is **not an OS sandbox**: trusted user extensions and later explicit tool work retain normal user permissions.

## Filesystem safety

Names allow only ASCII letters/numbers/hyphens (1–80 characters), excluding Windows reserved devices. Existing targets resolve beneath configured home, trying projects before home for bare names. Network/device paths, symlinks, junctions and canonical aliases are refused. Paths containing semicolons also refuse before launch: Windows Terminal has its own command-delimiter grammar even without a shell. Instructions containing semicolons remain literal data. Existing projects are never initialized or populated.

A Windows current-directory holder at each protected **leaf** prevents rename/deletion of that directory and its ancestors before creation/writes; canonical paths and file identity are then revalidated. A real Windows ancestor-replacement regression checks this guarantee. Do not start a separate Node holder at every ancestor: that multiplied persistent helper processes by path depth and repeated shared ancestors. Creation is exclusive, including directories, git metadata and `AGENTS.md`. Git initializes an owned external seed with an empty template; its metadata is copied exclusively through pinned directories so git cannot follow an attacker-supplied `.git` or starter-file link. Inherited `GIT_*` overrides are discarded. Folder and runtime identity are rechecked after pinning; replacement interleavings refuse before launch writes. Replacement after pinning is denied by Windows. Bootstrap has exactly one Pi runtime and four lifetime holders: project, launch state, agent configuration and Telegram state (three if no separate Telegram state is configured). These counts are independent of path depth. Opening an existing folder uses one preparation holder, then two short-lived holders until readiness returns; at most six holders overlap a normal four-state startup. New-project preparation uses eleven finite holders cumulatively (project/root/runtime and exclusive git metadata leaves), all released before those three launcher holders. On Windows, a helper launched from a pseudoconsole may also own one hidden `conhost.exe`/`OpenConsole.exe`; these are counted separately, bounded to one per runtime/holder, and must also disappear on closure. Normal SDK runtime disposal closes holder stdin and awaits every helper's closure before the TUI completes its ordinary shutdown. Merely relying on bootstrap's `finally` is insufficient because the installed InteractiveMode exits after runtime disposal. This uses ordinary Node/Windows behavior, not a native addon or generated native source. Non-Windows creation fails closed.

This defends alias/replacement races, not a malicious same-account process that can terminate holders or tamper with the trusted installation/runtime. It is not a privilege boundary. Launch failures can leave an exclusively created new project; there is no automatic destructive rollback or retry.

Requests/readiness/session files stay in external runtime. Git-seed creation and cleanup also hold runtime ancestor pins, not only project pins. Readiness is atomically, exclusively published only after actual TUI-mode topic logon and, when requested, the first-instruction topic send plus the runtime's actual literal user-message event. Void dispatch alone is not confirmation; bootstrap observes asynchronous preflight failures and refuses. This does not wait for the model's whole reply. The launch instruction gates other startup input and inbound injection until accepted; competing local input is explicitly refused for resubmission, never persisted ahead of it. Known launch/logon failures refuse. There are no startup timers: if Windows Terminal never runs the bootstrap, confirmation remains pending rather than claiming success. Router registration/polling is not held by that wait. Do not blindly retry an uncertain launch. Runtime/session cleanup is an explicit local decision, never a timer.

## Machine checks

Focused item13.4 source-layer regression (no dependencies, argv, subprocesses, sockets or windows):

```text
pi-test-node-file {"test":"C:/Users/you/runs/general_bot/2026-11-10-r104-item13-declarations-build01/agent/window/reload-declarations.test.cjs"}
```

Writer and fresh reviewer each invoke exactly once via the bound bash adapter, with `timeout:null`, after edits (no direct Node invocation or extra suites in this workflow). Required result: the provenance-bound frozen three-file baseline exhibits `EXPECTED_FAIL / missing-B`, and the final candidate passes that **same** assertion and controls within the same operation. Documentation is written before that single invocation; execution success is established only by its qualified returned result, not this prose.

The test evaluates actual launcher request construction, bootstrap factory/rediscover callback and candidate loader publication with finite in-memory FS/SDK seams. A starts working; B is already installed outside initial roots, is added only to original settings, then appears via ordinary same-session loader reload, without duplicates on repeat. Controls cover three distinct roots/decoys, all five selected keys, unchanged private runtime/model/thinking/retry/session state, installed-only resolution, project exclusion, order/filter/dedup preservation, atomic saves, absence/disappearance, aliases, directory replacement, required-resource/load refusals, legacy compatibility, factories and normal cache invalidation. It runs real unchanged retry-preparation source against synthetic FS; no fixture writes or children are started. Missing shared-login modules are replaced by an explicit no-shared-login boundary. The SDK resolver/filter/cache/session behavior is synthetic and bounded, not broad SDK, auth/admission, installed/native/model or installed-use qualification. See `IMPLEMENTATION.md` for limits.

The older integration/E2E checks below need separately authorized fixtures and execution; they are not prerequisites to run this finite source-layer test.

Set `PI_WINDOW_FROZEN_DEPS` to read-only frozen `node_modules`, `PI_WINDOW_USUAL_AGENT` to the supplied usual-agent inputs, and `PI_WINDOW_TEST_ROOT` to a newly owned absolute canonical external Temp scratch. Set `TEMP`, `TMP`, `TMPDIR`, `USERPROFILE` and `HOME` to that scratch for isolation, then:

```sh
node --test agent/window/bootstrap.test.cjs agent/window/window.test.cjs agent/window/adapter.test.cjs
# With permission for two actual visible throwaway windows:
node --test agent/window/visible.test.cjs
node --check agent/window/window.cjs
node --check agent/window/bootstrap.cjs
node --check agent/window/e2e.cjs
node --check agent/telegram-pi/forum-router.mjs
git diff --check
```

Tests use newly owned canonical external Temp children. They exercise actual Windows directory pins/junctions/replacements, exclusive initialization, auto-mode alias refusal, Telegram-state overlap refusal, and a causal production `openWindow` → request → bootstrap → installed SDK services/resource loader/session/extension lifecycle regression. That regression runs the production Telegram factory, real authenticated non-polling router IPC and actual persisted JSONL, while watching for transient project changes and checking file content/metadata with `.pi/settings.json` and legacy `.pi/commands` present. The original settings/privacy regression controls terminal presentation, model/auth and Bot API boundaries; readiness and persistence are not fabricated. A separate bounded topology regression runs the actual installed InteractiveMode and ProcessTerminal through the production launcher/request/bootstrap, production Telegram factory and real fixture IPC, controlling only the model/Bot API and substituting a piped terminal for `wt.exe`. Additive process-boundary observations reject a second bootstrap before execution, assert exactly one TUI runtime and four lifetime holders, account for every launcher helper, await natural closure and inspect OS processes for zero owned descendants. The fresh-staged new-project variant exercises the real E2E source copier, actual preparation/helper readiness and production `wt.exe` invocation options before substituting the piped terminal at that OS boundary; it must request a visible window. It also verifies the initialized git repository and lean starter file. No timer or forced termination is used. A competing startup submission must not precede the literal first instruction. Failed asynchronous auth preflight and unavailable configured defaults must refuse. They also exercise shared tool/command entrypoints through Pi's TS loader, literal prompt transport, one-use privacy and first-prompt priority, General authorization/deduplication/refusal, and real non-polling router IPC registration while `/new` is pending.

`bootstrap.test.cjs` inventories actual registered commands/tools and loaded resource bodies in a controlled installed-package fixture, plus configured model/thinking level and missing-package refusal against supplied settings. This is not a full-usual parity claim: a source inventory is not an implementation, and unavailable usual skills/packages must be supplied before full piNen parity and authenticated usual-model inference can be proven.

## Purpose-owned E2E harness

Run only with permission for its real TUI and throwaway project. Set `PI_WINDOW_E2E_ROOT` to owned canonical external Temp, `PI_WINDOW_FROZEN_DEPS` to frozen dependencies, `PI_WINDOW_USER_AGENT` explicitly to an approved config source, and `PI_WINDOW_ROUTER_RUNTIME` to an isolated non-polling router under that same scratch. There are no live-agent/router defaults. No bot token or Telegram network access is needed. `visible.test.cjs` composes this harness with a local model and Bot API fixture, real authenticated IPC and two real visible Windows Terminal windows through Router.update and the actual open_window tool.

`node agent/window/e2e.cjs stage` creates a fresh owned child and prints its path. It copies candidate sources, full settings, catalogs, keybindings and local credential/model configuration into that external child (never hardlinks or live writes), retaining the explicit original installed-resource root. A private copy of the isolated router's session capability is used; no operator shutdown capability or live route/state files are copied. Launch `node agent/window/e2e.cjs launch <owned-child>` in the background with output in that owned child. `observe <owned-child>` checks its own topic, exact response marker, external session storage and graceful closure. After hello, an OS snapshot records owned bootstrap/Pi/helper processes and their parentage plus creation identities. Observation after closure checks all remembered identities and owned-path descendants, including orphans, rather than only the top PID; it reports startup counts (including positively parent-owned Windows console hosts) and requires zero owned survivors. The external observer excludes only its own process and temporary OS query, never an arbitrary helper. The literal E2E instruction includes suffix whitespace, which must survive in the first persisted user message. The temporary OS observer is explicitly excluded, not mistaken for an extra Pi runtime. Its additive observer delegates to the unchanged production Telegram entrypoint and records real authenticated IPC acknowledgements. After settlement it observes the actual terminal by its unique project label (Pi changes its full title during startup), then requests `ctx.shutdown()` only for this owned TUI. The launcher explicitly sets the owned label as the Terminal title and suppresses application title updates so startup cannot erase that label. If the Terminal profile retains an exited process, the positively identified owned window must also be closed via its normal UI before observation/cleanup can pass. Native window handles are useful but not mandatory: a positive unique-title UI observation followed by its disappearance, and absence of every owned runtime/helper process, is required. Missing visibility observation fails validation but still requests normal shutdown of this positively owned test session. `cleanup <owned-child>` requires successful observations, then removes only its new project and its owned staging child. If observation/closure fails, report it; coordinator cleanup may finish only the owned test artifacts/window. A mocked transport test is not E2E. No sibling evidence directory is created; ordinary runtime observations remain in the owned child until cleanup.

## Owner card

In Telegram General: `/new demo-project say hello`. Or ask: “Open a new Pi window in my existing folder <folder>, and say hello.” Expect a separate Windows Terminal TUI and its newly labelled Telegram topic containing the instruction and hello. Send a later local-only message: it must not appear there. Existing-folder launch must leave its files/config untouched. A refusal or pending startup must never be described as success.

## Reversible cutover — separate owner word required

After the independent review, the coordinator alone may commit; no worker commit/push. Merge/install only after the owner's separate word. Copy only the reviewed `window/`, `extensions/window/`, Telegram adapter/core and router sources; keep existing local deployment/auth/config intact. Configure local `window.json` if needed. Keep previous source versions for rollback.

Perform **one orderly router-only restart** via its existing authenticated operator stop/drain and usual start procedure. Do not stop, reload or restart Pi windows. Already-loaded windows keep their current adapters until their normal future start; do not hot-upgrade them. Undo: restore the previous source files, leaving projects, sessions and credentials untouched. If a live transition was separately approved, reverse only that same router transition; otherwise no running process needs changing. No cutover is performed by this build.
