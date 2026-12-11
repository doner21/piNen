---
name: pi-core-patch-reapply
description: Maintenance for modular compatibility and active bundled grep/find and @ autocomplete Windows hiding.
---

# Pi Core Patch Maintenance

## Important architecture change

Pi 0.84.2 added supported extension-command dispatch:

```ts
pi.sendUserMessage("/registered-extension-command", {
  expandPromptTemplates: true,
});
```

Pi 0.84.3+ changed the Node CLI entrypoint to:

```text
dist/bundle/cli.js
```

The compatibility edits target `dist/core/*`; they do **not** inject
`pi.executeCommand` into the active CLI. The 22 October 2026 owner-authorized
maintenance also follows the real `package.json` `bin.pi` dependency graph and
patches the bundled grep/rg and find/fd spawns with `windowsHide:true`.
Full legacy maintenance means **13/13**, not the modular-only 11/11.
The `@` file autocomplete spawn is separate: its layout does not affect full
`check`, `apply`, or `verify`. `/reload` reloads resources
and extensions but cannot rewrite already-imported core modules or inject the
modular patch into the bundle.

`agent_new_session` and `agent_reload_runtime` now keep their stable-idle polls
and dispatch their registered extension commands with
`expandPromptTemplates: true`. They no longer require the private core patch
and survive Pi npm updates.

## What the legacy patcher still does

`agent/core-patch/reapply-pi-core-patch.mjs` retains:

- modular-runtime `pi.executeCommand` compatibility edits
- modular Windows `windowsHide: true` edits
- active bundled grep/rg and find/fd hiding, discovered through the real bin graph
- separate `apply-autocomplete` action for stock bundled `@` autocomplete/fd
- backup-before-write (including the bundle), idempotency, static verification,
  uniqueness/semantic spawn assertions, and safe failure on source drift

The current supported bundle shape is Pi 0.87.1. Changed bindings/options or
ambiguous reachable definitions safely refuse; never guess a chunk filename.
New backups list their exact target paths, so rollback also restores the bundle.
Older backup sets still restore their original modular targets.

## Slash commands

Both command families call the same compatibility patcher:

```text
/pi-core-new-session-patch check|apply|verify
/pi-core-reload-patch check|apply|verify
```

Aliases remain available:

```text
/pi-core-new-session-patch-check
/pi-core-new-session-patch-apply
/pi-core-new-session-patch-verify
/pi-core-reload-patch-check
/pi-core-reload-patch-apply
/pi-core-reload-patch-verify
```

After a successful `apply`, the slash-command wrapper automatically calls
`ctx.reload()` and returns. That reload activates the durable public bridge
extension; it does not pretend to hot-load dist/core changes into the bundle.

## Script commands

```text
node agent/core-patch/reapply-pi-core-patch.mjs check
node agent/core-patch/reapply-pi-core-patch.mjs apply
node agent/core-patch/reapply-pi-core-patch.mjs apply-autocomplete
node agent/core-patch/reapply-pi-core-patch.mjs verify
node agent/core-patch/reapply-pi-core-patch.mjs status
node agent/core-patch/reapply-pi-core-patch.mjs list-backups
node agent/core-patch/reapply-pi-core-patch.mjs rollback [backupId]
```

Exit codes:

- `0`: success / fully applied
- `1`: edits needed
- `2`: safe failure due to source drift or unmatched target
- `3`: usage error

Windows `agent/setup.ps1` calls `apply-autocomplete`, which backs up and verifies
only the `@` spawn edit on stock Pi. Shared-login runtimes are skipped to
preserve their pinned SDK hashes; full `apply` and `rollback` refuse writes
there. Fresh one-click installs get the `@` edit from the verified runtime
overlay, not the standalone maintenance patcher. The standalone script
never reloads or restarts Pi. The slash-command wrapper performs an explicit extension reload.

## Recovery workflow

If an old loaded bridge says `pi.executeCommand is not available`:

1. Do **not** repeatedly reapply the compatibility patch.
2. Type `/reload` once or restart Pi to load the v4 bridge extension.
3. Retry `agent_new_session` or `agent_reload_runtime`.
4. Verify the canonical diagnostics.

If `/pi-core-new-session-patch apply` is run after v4 is loaded, it performs the
compatibility check/apply and automatically reloads extensions.

## Safety rules

- User-invoked only; no silent background patching.
- Safe-fail when anchors drift.
- Back up before mutation.
- No general minified rewrites. Owner authorization on 22 October 2026 permits
  the narrowly anchored current-bundle hiding edits, with backups, semantic/uniqueness
  checks and drift-safe refusal. This supersedes the former
  blanket bundle prohibition for this maintenance case only.
- Never omit `expandPromptTemplates: true` from public command dispatch.
- Dispatch bridge commands only after stable idle; expanded commands execute
  before Pi's streaming/follow-up queue logic.
- Do not call `process.exit()` from the patch extension.
- Treat `ctx.reload()` as terminal for the slash-command handler.

## Verification

Run:

```text
node agent/extensions/agent-new-session/public-command-dispatch.test.mjs
node agent/extensions/agent-reload/public-command-dispatch.test.mjs
node agent/extensions/agent-new-session/diagnostics-isolation.test.mjs
node agent/extensions/agent-reload/_verify-static.mjs
node agent/core-patch/verify-patch-command-registration.mjs
```

The registration verifier follows the real package `bin.pi` graph, confirms
public `expandPromptTemplates`, and does not confuse modular command sentinels
with bundled state. The patcher's check/verify/status includes active bundled
rg/fd hiding (not only the modular sentinels).

Private-target regression (never point an apply test at the installed package):

```text
node agent/core-patch/rgfd-maintenance.test.mjs <read-only-package-baseline>
```

This copies only patch targets and reachable JS sources into scratch, exercises
apply/verify/idempotence, missing/ambiguous anchors, modular-only false green,
and byte-exact rollback. See `agent/core-patch/RGFD-MAINTENANCE.md` for the real
tool/window check and future helper installation plan. Standalone commands do
not hot-load changes: no live reload/restart during this urgent maintenance.
