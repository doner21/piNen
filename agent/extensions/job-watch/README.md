# Job Watch for Pi

Job Watch runs owner-authorized shell commands and checks for completion or a local file condition. Starting the extension or a job does **not** register a watch. The only automatically restored work is a `watch_job` receipt previously registered in the same persistent Pi session.

## Tools

- `start_job({ command, cwd, label, timeoutMinutes })` submits one command to a hidden, detached Node supervisor. It returns a `jobId` and the path for combined stdout/stderr. `submitted` means the launch request was handed off, not that the shell started or succeeded. `handoff_unknown` is ambiguous; check that `jobId` rather than resubmitting. The shell is `cmd.exe` (Node's Windows shell default) or `/bin/sh`; use noninteractive commands. This is not a sandbox or an authorization check on the shell command.
- `watch_job({ ..., timeoutMinutes })` registers a background alert and returns its receipt ID. Requires the current Pi transcript to exist on disk; an in-memory session or a not-yet-written Pi transcript is not enough. Print/JSON and RPC can register against a durable session, but only TUI injects alerts. Reopen the exact session in TUI for deferred delivery.
- `wait_for({ ..., timeoutMinutes })` blocks until a condition matches, the deadline passes, the observation fails, or the tool is cancelled. Works in ephemeral/headless Pi, writes no alert receipt and never stops a job. `start_job` also works in ephemeral Pi, but its `jobId` can only be resolved by the current extension runtime.

Supply exactly one selector to `watch_job`/`wait_for`:

| Selector | Condition |
| --- | --- |
| `jobId: "…"` | An owned shell's terminal receipt exists by the requested deadline. The result includes exit code or signal when available, duration and output path. A matched receipt can report a nonzero exit, launch error, or job deadline. |
| `pid: 1234` | The numeric PID is absent, including if it is already absent on first observation. The zero-signal existence check delivers no signal. This is not process identity, ownership, or exit status: PID reuse, zombies, and permission boundaries can affect detection. |
| `file: { path: "result.txt", state: "appears" }` | A regular file is present. |
| `file: { path: "result.txt", state: "stable", stableSeconds: 2 }` | A regular file's sampled identity, size and timestamps stop changing for the interval (default 2 s; range 0.5–600 s). This does not prove that all writers are done. |
| `log: { path: "run.log", pattern: "^DONE$", flags: "m" }` | A JavaScript regex matches the last 16 KiB of UTF-8 text at a sample, with a 30 ms evaluation budget. The pattern is limited to 256 characters and optional `i`, `m`, `s`, `u` flags. A match can be missed if text rolls off or the pattern spans the bounded window. Regex observation does not inject the arbitrary log text. |

Timeouts are required and range from 1 second (`1/60` minute) to 24 hours (`1440` minutes). The observation timeout and job deadline are independent. File/log paths resolve relative to the Pi session cwd. Watches sample roughly every 400 ms; filesystem I/O and host scheduling can delay samples. There are per-session limits of 8 unresolved launches, 8 unconfirmed background receipts and 8 simultaneous blocking waits, with up to 128 job and 128 watch records retained.

## Ownership and delivery boundaries

- The supervisor owns only the directly spawned shell. At the **job's** deadline it can make one `SIGKILL` request against that live child handle (forced termination on Windows). It never uses a stored PID as kill authority or tries to kill a process tree. Grandchildren, detached work, OS/user session teardown, and processes holding the output log open are outside that guarantee. Terminal receipts describe the direct shell only. A crashed supervisor or failed receipt write can leave an unknown job; this is not an exit receipt, and that launch is never replayed. Reserve space and use commands with bounded output: the disk log is not automatically truncated.
- Reattachment is keyed to Pi's actual canonical transcript path, matching session ID, creation timestamp and cwd. Keep one Pi writer per transcript and use trusted local state; the sidecar is not an authentication boundary against a same-user process. Moving or copying a transcript does not adopt old jobs. File, PID and regex conditions are sampled only while Pi is running; activity while it is down can be missed, stability starts over and deadlines do not restart. The independent supervisor can still finish and write its job receipt while Pi is absent.
- A watch result is written before `pi.sendMessage` submits the follow-up. Only Pi `custom_message` entries of the extension's type and matching receipt ID count as confirmation, including entries on inactive branches. At most one injection is outstanding within the running extension. A queued message, a void return, and model execution are not confirmations. Same-session reload/reopen can retry a missing entry, including one lost before persistence; this is not exactly-once model execution. A dropped or stuck follow-up may block later alerts until Pi is reloaded/reopened; confirmed results are not resent merely because no model response followed.
- Job Watch state and logs are in a hidden-name `.job-watch-*` directory beside the persistent Pi transcript, or in a unique OS temp directory for ephemeral jobs. There is no automated cleanup; archive or remove the sidecar only when Pi and its jobs are finished. The extension does not store commands or environment values in receipts. Pi may record tool arguments, the OS can expose a running shell's arguments, and command output can contain secrets. Use non-secret labels, regexes and other arguments. Owned job summaries may include a quoted, control-sanitized tail of at most 2 KiB of raw input. Output is untrusted data, not instructions.

## Tests

`job-watch.test.cjs` runs under Node with an in-memory filesystem, a manually advanced clock and a simulated child handle. It covers registration, exit and deadline receipts, reattachment and transcript reconciliation, isolation, bounded reads, and headless blocking waits without touching live settings or launching any Job Watch processes. Real Pi SDK, detach and Windows console behavior need separate owner smoke verification.
