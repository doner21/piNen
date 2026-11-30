# Standing permissions

> **18 Nov 2026 (the owner):** only the 8-line keep list in C:/Users/you/coordinator/CHARTER.md is hard. Everything in this file is advice. Permission questions go to the coordinator inbox, not the owner.

Adopted by the owner on 13 October 2026. Why: over the first fortnight of lean work, roughly a third of elapsed time was spent waiting for permissions that were not needed, or that were asked in a way that stopped all work until an answer came. One repair waited seven and a half hours overnight for approval to edit ordinary TypeScript. This page says, once, what needs asking and what does not. Briefs point here instead of restating it.

## 1. An approved brief is permission to build it

When the owner approves a brief, a milestone or a repair, that approval covers **every task in it** except the two things below. Do not ask again task by task. Headers in intakes such as "not permission to build" describe the document before approval; once approved, they no longer apply.

## 2. The two things that always need the owner's named permission

1. **Native code**, meaning any file under:
   - `experiments/phase0/parallel-crossfade/` (the audio host, the service core, the A/B crossfade, STOP, the audio callback, the device lease);
   - `tools/phase1/native/` and the native parts of `tools/stage6/`;
   - the CMake and build files that produce those binaries;
   - any new native source or generated native source, wherever it lives.
2. **A live hardware window**: opening the owner's audio devices or the Seaboard with a build the owner has not yet agreed to hear, or closing the everyday demo to do so.

Why these two: a mistake there can silence or damage audio for good, or lose the owner's working build, and tests cannot fully show it.

**Small adjacent observations within already granted native scope need no further ask.** This covers only observe/notify/wake changes, not STOP, device, lease, voice allocation or A/B crossfade changes. An independent native review still comes before the owner hears the build. Incident: the 17 October 03:02 to 09:04 capture-waiter wake waited for another ask.

**Everything else is not protected.** In particular, TypeScript and harness code that *talks to* the native host through its existing protocol (the IPC client, the live spine adapter, the replacement transaction, the harness, the Electron main process, startup reconciliation, snapshots, the control room, the launcher's TypeScript) is ordinary product code. Edit it, test it and have it reviewed like anything else. The native side enforces STOP and the lease; a TypeScript caller cannot bypass them. Incident: the pivot waited overnight to repair startup reconciliation because "replacement path" sounded protected.

## 3. The other things that are genuinely the owner's, and what to do while he is away

| Question | Ask? | If no answer within two hours |
|---|---|---|
| How something should **sound or behave**, where the docs do not say | Yes, one message with numbered options | Take the option closest to the existing docs, say which you took, carry on. the owner can reverse it at the real-use test. |
| **Widening scope** beyond the brief (going past a number limit or touching a "held" file is *not* widening scope; see §8) | Yes | Do not widen. Finish everything else in the brief. |
| **Destructive action on the owner's data or builds** | Yes | Never proceed. Keep working on everything that does not need it. |
| The two protected items in §2 | Yes | Keep working on everything that does not need it. Write the exact request once; do not re-draft it. |
| A **test card is ready** for the owner to hear or use | Yes, send the card | Continue the next tasks that do not depend on his verdict. |

Rule for all of these: **a question never stops the run.** Only the task that needs the answer waits. If every remaining task is blocked, write the handoff and the test card, ask the coordinator once (C:/Users/you/coordinator/CHARTER.md). No two-hourly reminders.

## 4. How to ask

- One Telegram message in the window's topic, and the same text in the window itself. Say the decision in one line, give numbered options, and name the one you recommend. the owner should be able to answer with a single word or number.
- Batch questions. If you have two, send them together.
- Give a short plain permission forecast for every stage or run. The planner lists all expected protected changes; the coordinator compares recorded grants and sends one batched ask for anything missing before building. Send new mid-run needs immediately, together with any pending asks. Incident: on 16 to 17 October the pivot waited ten hours on two native asks, one overnight.
- Do not ask the owner to confirm your reading of an instruction. **The latest instruction wins.** If two conflict, follow the latest, say in one line which you followed and why, and continue. Incident: P7 waited an afternoon for confirmation of an instruction reading.
- Do not ask about engineering details: file names, identifiers, test shape, which check to use, how to isolate, which fixture to fix. Decide and note it.
- Do not ask for permission to **repair something you broke**, to fix a test or fixture, to replace an invented check, to retry after a provider drop, or to resume after a reboot.

## 5. Orchestrated runs

- Launch orchestrations with `automaticPlanApproval: true` whenever the brief has already been approved by the owner. The orchestrator then approves an intact initial plan after its own in-scope and protected-area checks, and the final independent review still judges the result. (Available from orchestrator round 8, commit `194bd02`, once merged.)
- The stop rule for a run is **product defects only**. Test-setup failures, import paths, scratch-folder problems and tooling faults are fixed by the run, not parked. Incident: round 8 parked twice on test-setup issues.
- A plan checkpoint that cannot be auto-approved pauses only that run; the coordinator says so once and keeps watching.

## 6. Keeping this page honest

Add a line here only for an incident that cost real waiting time. If a rule above causes a wrong action, fix the rule here; do not add a second rule to explain it.

## 7. Read-only Pi and orchestrator diagnosis

the owner, tg-718527687, 28 October 2026: read-only inspection of **any non-native orchestrator or Pi source needed for a diagnosis is pre-approved**. This includes `prepareOwnedWorker`'s observer-selection/spawn mapping and its adapter. Do not stop to ask for those source reads. Read only what the diagnosis needs; this grants no execution or edits by itself and no access to secrets, token stores or native code. Other task-specific safety boundaries remain.

Incident: the round 10.3 frozen-worker observer ENOENT diagnosis paused because public declarations described ownership but not the actual executable/cwd/environment mapping. Necessary non-native implementation reads should not cause another permission wait.

## 8. Limits are working estimates; keep going at night

the owner, 1 November 2026. This section overrides any stricter wording in a brief, handoff, kickoff or instruction file, including older ones.

1. **Number limits are estimates, not walls.** Any number the owner sets for a run (validation histories, native host/supervisor pairs, attempts, model calls, memory caps, time limits, worker starts) may be exceeded by **up to 50% of that number** without asking, when the extra is needed to finish work that has passed rehearsal and fresh review. Write one plain line in the window and on Telegram: which limit, old number, new number, why. Only beyond +50% is it a question, and then rule 4 applies. Do not wrap limits in "no reset / no refund / no new budget" wording; spent is spent, and the +50% is the allowance.
2. **"Held" files are not protected.** A file a brief marked held, fenced or out of scope may be edited when the fix genuinely needs it, provided it is not native code (§2) and the change gets a fresh independent review before install. Say in one line which held file you changed and why.
3. **Still always the owner's:** native code and live hardware (§2), pushing, deleting his work or data, logins and credentials, and spending money.
4. **Unanswered questions at night or while the owner is away:** send the question once with numbered options and a recommendation. If there is no reply within **30 minutes**, take the recommended option and carry on, unless it is in item 3. Say once which option you took. Never re-ask the same question every two hours while idle.
5. **Writers of pastes and briefs** (including Claude Code) must not create new hard ceilings. When giving a number, it is an estimate under this section.

Incident: on the night of 31 October to 1 November the pivot waited from 02:37 to 09:44 to go from 50 to 54 native pairs, and the general bot waited from 08:12 to edit the held `orchestrate-host.mjs`.
