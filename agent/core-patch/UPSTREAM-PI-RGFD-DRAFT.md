# Draft for owner review only — Windows grep/find console flashes

Pi 0.87.1 on native Windows can create brief console/Terminal windows when a
console-less background SDK/CLI process calls the built-in grep or find tools.

Both `dist/core/tools/grep.js` and `find.js` spawn `rg`/`fd` with piped stdio,
but omit `windowsHide`. The active CLI (`package.json` → `dist/bundle/cli.js` →
its runtime chunk) contains the same omission; changing only modular files does
not fix the bundled CLI.

Minimal upstream fix in both tool sources (then regenerate the published bundle):

```js
spawn(rgPath, args, { stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
spawn(fdPath, args, { stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
```

Repro: on Windows, start a headless Node Pi SDK helper with
`detached:true`, redirected stdio and `windowsHide:true`; invoke the REAL grep
and find tools against a small synthetic directory. Node's Windows detached
launch requests DETACHED_PROCESS, leaving the helper without an inheritable
console. Its raw tool-child spawns can allocate new consoles despite the
helper's own hiding option. Avoid needlessly replaying visible flashes.

Host-side mitigation is separate: launch the helper with an actual hidden
console (e.g. PowerShell Start-Process -WindowStyle Hidden), not detached Node.
Simply removing detached is not proof of console inheritance: verify Win32
console membership and visibility. Tool-level windowsHide is still required for
other console-less embedding contexts.

Private validation: real modular AND active bundled tools returned expected
synthetic matches; four executable launches had windowsHide:true and closed
normally. A preinstalled WinEvent observer recorded no SHOW events from the
registered test actors. The helper had an attached, non-visible console, which
closed naturally. This is bounded metadata evidence, not a universal compositor
or physical no-flash guarantee. No live package was modified for these tests.

Not submitted; no issue/PR posted. Unrelated autocomplete fd calls are outside
this built-in grep/find fix.
