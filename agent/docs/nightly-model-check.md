# Nightly Codex model check (Windows)

PC1 runs at **02:20 local time** and is the only publisher. PC2 runs at **03:10 local time** and only reads released model-list bytes. Both tasks run as the signed-in user, with no password, elevation or overlap. If the user is not signed in, Task Scheduler can run the missed task after sign-in. No Pi installation, reload, route change or Telegram credential is involved.

From a dedicated checkout of released piNen `main`:

| Command | Effect |
| --- | --- |
| `powershell.exe -NoProfile -File agent/scripts/register-model-autocheck.ps1 -Role pc1` | Show the PC1 task definition. Change `pc1` to `pc2` for the consumer definition. |
| `powershell.exe -NoProfile -File agent/scripts/register-model-autocheck.ps1 -Role pc1 -Register` | Create/validate the local binding, register the task and read it back. Use `pc2` on PC2. Does not replace an existing task. |
| `node agent/scripts/model-autocheck-host.cjs --check-bindings` | Check the machine, role, binaries and physical paths; no task or network action. |
| `node agent/scripts/model-autocheck-host.cjs --nightly pc1` | Run the scheduled action once on PC1 (use `pc2` on PC2). This can write the live model list and PC1 can publish. |
| `node agent/scripts/model-autocheck-host.cjs --rollback` | Restore the exact saved model-list bytes if the current file still matches the recorded applied hash. Does not change GitHub. |

Both PCs use existing Node and Git. Only PC1 needs Gitleaks, GitHub CLI and installed Pi bindings `PI_CLI_PATH` and `PI_SHARED_LOGIN_DIR`. Only installed Pi opens its login. Bindings are non-secret paths at `%LOCALAPPDATA%\piNen\model-autocheck\config.json`. The default FYI inbox is the first physical directory at `~/coordinator/inbox` or `~/projects/coordinator/inbox`; junctions are skipped. `-Inbox <absolute-physical-path>` explicitly selects an inbox for the installer and is saved with `-Register`. An invalid override is refused rather than redirected. The read-only catalogue diagnostic is `node agent/scripts/model-autocheck.cjs --observe`; `--probe <id>` and `--stage` run real smoke probes in scratch without publishing or applying.

## Release and local replace

PC1 runs an exact-model smoke before publishing additions. The candidate and exact diff pass Gitleaks; focused tests run on local reviewed inputs matched to the fetched `main`. The script pushes one dedicated branch to `doner21/piNen`, opens a PR against `main`, and requests a merge pinned to the tested head. The receipt follows a fresh readback of `main`, both expected merge parents and exact model bytes. Public catalogue omissions are alerts, not retirement evidence; they do not remove models or routes.

Both PCs take only `agent/models.json` from `main` and append missing validated Codex entries to `~/.pi/agent/models.json`, preserving local-only entries. The script rechecks the exact current bytes immediately before a same-directory atomic rename; a reader sees an old or new complete file. It does not reload a window. A locked file or late base change returns a deferral and does not trigger an immediate retry. The old bytes are kept as `models.json.prev` plus a journaled copy for crash recovery. PC2's local backup guard refuses inline authentication fields while accepting public model configuration placeholders; PC1's Gitleaks gates are unchanged. Rollback holds that exact release instead of reapplying it on the next run.

Exit codes: `0` completed/no change, `2` local replace deferred, `1` failure. Each invocation writes one `FYI:` result file for the Coordinator, not directly to Telegram. The local `reports` directory has structured details. If a merge completed but the FYI was not confirmed, reconcile against `publish.json` and the inbox before sending anything again. `active.lock` and a non-verified `publish.json` stop automatic replay; compare GitHub branch, PR, merge and model bytes before clearing a hold. A local journal conflict calls for comparing current and saved hashes first.

## Fixture test

```text
node --test agent/scripts/model-autocheck-host.test.cjs agent/scripts/model-autocheck-rollout.test.cjs agent/scripts/model-autocheck.test.cjs agent/scripts/model-policy.test.cjs
```

The planted run exercises a fake RPC child through the real smoke verifier, local Git, real Gitleaks/tests, mock GitHub PR/merge, both scratch PC copies and one-line FYI. It also checks source drift, wrong replies, locked rename, base drift, exact rollback, and no replay after an uncertain remote mutation.
