# Engram owner411 paired build — staged, not installed

Pair core `3.5.2-patched-windowshide` with patched `gentle-engram 0.5.0`.
Stage: `C:/Users/you/engram411-stage`. No live switch, setup execution or other-window reload
is authorized. Keep the accepted backup immutable. Never change security to run a candidate;
show the sanitized actual block and stop.

## Rebuild / reapply

Read `../skills/engram-windowshide-reapply/SKILL.md`. Official core v3.5.2 is commit
`d85c45701129d19c2a165266d279c5c195283726`; npm 0.5.0 has source commit
`fe897f66e964c58284bdc83e6e5447f9ba8364c0`. Retain verified archives and originals under
`upstream/` and `originals/`. Use `patches/reapply.cjs` only against exact private source copies;
it verifies every known source file, rejects unexpected files/drift, backs up changed originals,
and is a no-op when already patched. Retain `core.patch` and `companion.patch`.

Use the existing read-only Go executable (verified go1.26.4; module requires 1.25.10).
`run-go.cjs` supplies private caches, `GOENV=off`, `GOTOOLCHAIN=local`, removes inherited Engram
variables, and sets candidate-only absolute data/cwd. From the stage:

```text
node run-go.cjs build build -trimpath "-ldflags=-s -w -X main.version=3.5.2-patched-windowshide" -o C:/Users/you/engram411-stage/bin/engram.exe ./cmd/engram
node check-candidate.cjs
node run-go.cjs candidate-build-info version -m C:/Users/you/engram411-stage/bin/engram.exe
```

Environment: `CGO_ENABLED=0 GOOS=windows GOARCH=amd64 GOTOOLCHAIN=local`,
`GOCACHE=<stage>/go-cache GOMODCACHE=<stage>/go-mod-cache GOPATH=<stage>/go-path`.
Do not add `-H windowsgui`: the intended core TUI stays a console application.

## Package selection, later application and undo

Staged `settings.json` replaces only `npm:gentle-engram@0.1.8` with the absolute local patched
companion directory. Staged `npm/package.json` replaces only the old gentle range with
`file:C:/Users/you/engram411-stage/companion`. This is a local-path pin, **not** a claim that
published npm 0.5.0 contains our patch. A version-only npm pin would lose console hiding.
The companion's own package version remains upstream 0.5.0; patch hashes identify local bytes.

Do not run either broad setup script, `pi install/update`, or `npm install/ci` now. A later
reviewed packaging phase should select a durable patched-artifact location and generate the
matching isolated npm lock without upgrading unrelated packages. The current live lock is
unchanged; staged package.json is intentionally not advertised as `npm ci` ready. Verify that
only the staged gentle extension loads; `-e` alone does not replace installed 0.1.8.

`pi-baseline/` preserves current dirty working bytes, not HEAD. `patches/pi-files.patch` contains
only targeted changes plus the new skill/doc. Before later applying, compare each live target
with its baseline; refuse changed live bytes and merge deliberately, never overwrite unrelated
edits. `patches/pi-files-manifest.json` records baseline/target hashes, and `reapply.cjs pi-files`
implements this refusal on copies. Undo would restore only selected baseline files, not reset
the repo. No live rollback or data downgrade is performed here.

MaxPatch and the named SSI skills/index remain unchanged: their Engram mentions are generic
memory guidance or historical citations, not obsolete tool calls. No historical rewrite.
Production caller inventory is `production-inventory.json`; no actual old mem_update call was
found outside the companion itself. AGENTS now documents the required ownership assertion.

## Supported ownership recipe (retained from source-build phase)

Follow core `cmd/engram/serve_owned.go` and `main.go`'s owned serve branch, not gentle's
session-owned cleanup (which still has upstream timed termination fallbacks and forces autosync).

1. Copy only the accepted backup database into a new private absolute data directory. Check its
   hash/integrity/counts before opening it. Copy no cloud configuration or credentials. Let normal
   `store.NewWithContext` startup perform migrations; do not use `migrate-copy` on user_version 0.
2. Build a supervisor environment by **removing every inherited `ENGRAM_*` key**; set absolute
   candidate `ENGRAM_DATA_DIR`, fresh random 32-byte hex `ENGRAM_TOKEN`, and
   `ENGRAM_CLOUD_AUTOSYNC=0`. No URL/port/socket/server-mode override. Use an isolated absolute cwd.
3. Hidden spawn: candidate absolute binary, `['serve','--session-owned']`,
   `{windowsHide:true,detached:false,stdio:['pipe','pipe','pipe'],cwd,env}`. Retain its stdin and
   await its actual close event; do not unref it or add timers, signals, kills or deadlines.
   Core selects loopback port **0**, never 7437.
4. Consume its single bounded readiness JSON line. Require protocol `engram-session-owned-v1`,
   exact child PID, 32 lowercase-hex instance ID, and `http://127.0.0.1:<port>` with valid nonzero
   port (refuse 7437 for these tests). Authenticate `/health` with the private token and verify
   identity. Fail closed, with no ambient/live fallback.
5. Give isolated Pi only the exact readiness `ENGRAM_URL`, matching `ENGRAM_HTTP_TOKEN`,
   absolute candidate `ENGRAM_BIN` and data path; leave `ENGRAM_SERVER_MODE` absent. Override
   isolated config so installed gentle 0.1.8 cannot also load. Use exact owner-named model only.
6. Give MCP its own isolated **configuration snapshot** via `createMcpAdapter({config})`, not
   `configPath` plus ambient merge. Spawn the candidate `mcp --tools=agent` hidden with the same
   private data directory/cwd. MCP is direct SQLite, not the HTTP URL. Close its stdio naturally;
   do not invoke client timed-kill fallback or negotiation-probe siblings blindly.
7. Compare pre/post migration counts, stable old-row digests and old search/read equality without
   printing private contents. Exercise synthetic native/MCP save→compact search→full read→
   ownership-checked update and wrong-owner refusal; 51+ revisions/history continuation; summary,
   context, doctor binding, review/pin, consolidation preview/stale fingerprint refusal, ordered
   partial batch outcomes, and host-only finalization/retry identity. Reopen and check integrity.
8. After Pi/MCP naturally close, end only retained supervisor stdin and await candidate close.
   Check all owned descendants ended. No human-close click or timed cleanup fallback.

The separate `integration/actual-results.json` now records startup migration, functional native/MCP
checks and natural closure; `integration/post-finalize-*.json` retains the route-specific finalization
evidence. This maintenance preview does not replay that suite or touch the exclusive active
`visible-integration/` worker; physical no-flash evidence belongs to that worker, not these checks.
Fresh independent Astra HIGH source-pair review is still pending. Any live switch requires the
owner's selected time and a fresh online SQLite backup immediately before authorized replacement.
All open Pi windows share one live service; upgrade permission is not live cleanup permission.

## Session workflow: native versus direct MCP

Use `mem_session_summary` for ongoing progress: it writes a summary but does not end the host.
Finalize is a single store transaction (summary plus session end and local retry receipt), **not**
an immutable-history boundary. Native Pi then refuses later session-attributed host saves; ID-based
`mem_update` is a distinct ownership-checked operation, not permission to continue a closed host.
Direct/manual legacy MCP `mem_save` can still append to an explicitly supplied ended session ID,
without reopening it. Finish writes before finalize; start subsequent work in a new session and
use its acknowledged identity. Never use the MCP exception to bypass host lifecycle enforcement.

Native schemas accept no model `session_id` on save, summary or finalize:

```text
mem_session_summary({content:"Goal / Instructions / Discoveries / Accomplished / Next Steps / Relevant Files"})
mem_session_finalize({summary:"Goal / Instructions / Discoveries / Accomplished / Next Steps / Relevant Files"})
```

Optional native `project`/`cwd` assert the confirmed owner; they cannot redirect finalization.
`mem_session_end({id:"CURRENT-HOST-ID"})` accepts only the current host identity. Manual registration
does not replace it; do not end another window's session. Start a new Pi host session for new work.

Direct MCP has a different schema (placeholders below must be replaced by confirmed values):

```text
mem_session_start({id:"NEW-UNIQUE-ID",directory:"ABSOLUTE-WORKSPACE"})
// Await successful registration; use that exact acknowledged ID, never an invented writer ID.
mem_save({session_id:"ACKNOWLEDGED-ID",project:"confirmed-project",title:"New topic",content:"Facts"})
mem_session_summary({session_id:"ACKNOWLEDGED-ID",project:"confirmed-project",content:"Goal / Instructions / Discoveries / Accomplished / Next Steps / Relevant Files"})
mem_session_finalize({session_id:"ACKNOWLEDGED-ID",project:"confirmed-project",summary:"Goal / Instructions / Discoveries / Accomplished / Next Steps / Relevant Files"})
```

MCP finalize requires an exact existing nonempty `session_id` plus nonempty `summary`; it never
implicitly creates the session. Save/summary `session_id` is optional, but explicit IDs must be
registered/authoritative; omission uses the documented resolver and can fail on ambiguity.
MCP-only `project_choice_reason`/`recovery_token` are for an actual ambiguous-project user choice,
not guessed routing. Successful finalize retries return the **original** summary ID/sync ID without
rewriting its body, even with different retry text or later MCP additions; they do not refresh the summary. A separately
ended session without the finalize receipt rejects finalization. Receipts are local-only, not synced/exported.

Sources: `companion/index.ts` MEMORY_TOOL_SCHEMAS and native finalize/lifecycle dispatch;
`core/internal/mcp/mcp.go` save/summary/start schemas and handlers;
`core/internal/mcp/session_finalize.go`; `core/internal/store/session_finalize.go`;
`core/docs/AGENT-SETUP.md` direct/manual ended-session write contract. No behavioral patch is implied.

## Doctor scope and copy-only maintenance

Native `mem_doctor` adds read-only `caller_binding` to the shared diagnostic report. This diagnoses
current host attribution, not all-history health or guaranteed future write success. Before any host
write/registration, this preview honestly returned `unknown` / `session_not_registered`; diagnosis
does not register a session. The earlier functional integration obtained `ok` after ordinary writes.
MCP doctor runs the same core checks directly on SQLite, without the native caller projection.
Some checks are global even when a project is supplied: foreign sync targets are not scoped to it.
Pre-existing sync inconsistency is not migration damage, and need not prevent healthy local operations;
never hide its findings or label an OK caller binding as generic green health.

The new disposable accepted-backup copy in `maintenance-preview/plan-results.json` used ordinary
candidate startup migration, then the candidate's own supported CLI (absolute binary below):

```text
C:/Users/you/engram411-stage/bin/engram.exe doctor repair --project general_bot --check sync_target_closed_space --plan
C:/Users/you/engram411-stage/bin/engram.exe doctor repair --project general_bot --check sync_target_closed_space --apply
```

`general_bot` was confirmed in that copy. `--project` is mandatory, but **this repair is global**.
Both commands used only its isolated data/cwd, no cloud credentials/config, autosync off, hidden
launches and no endpoint fallback. The immutable pre-repair DB was retained separately. Inspection
showed only 81 obsolete `sync_state` rows removable, zero enrolled projects and zero mutations to
retarget; apply removed exactly those 81 rows (83 → 2). All 7,199 observations, 2,978 sessions,
9,455 prompts and 21,574 journal rows/IDs/payloads survived unchanged; integrity OK, no FK violations.
No history was deleted, acknowledged or delivered to cloud. This is not enrollment or ownership repair.

Actual native HTTP, registered native tool and stdio MCP doctor returned **warning**, not all-green:
8 OK checks, 2 warnings, 0 errors; remaining `unowned_session_project` has 10 findings and
`ambiguous_active_runtime_sessions` has 1 finding. No ownership was inferred or assigned.
The initial harness wrongly required caller binding OK before any registration; its assertion failure
is retained in `maintenance-preview/apply-results.json`. Read-only completion in `verify-results.json`
proved MCP, preservation and closure without replaying apply or adding writes to force a green binding.

Owner live choices remain separate: leave historical findings explicit, or deliberately authorize the
same supported local-only bookkeeping cleanup after a fresh backup/plan. Cloud delivery would instead
require explicit selection/enrollment of intended projects and backlog review, never enrollment just
to turn doctor green. Ambiguous historical ownership stays untouched unless the owner confirms exact
attribution. Neither cleanup nor assignment is automatically authorized by a future live upgrade.
Repair sources: `core/cmd/engram/doctor.go` sync-target branch;
`core/internal/store/store.go` CleanupForeignSyncTargets;
`core/internal/store/sync_state_test.go` journal preservation/rollback tests.
