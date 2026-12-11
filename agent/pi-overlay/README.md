# piNen Pi 0.87.1 runtime overlay

The Windows installer installs the pinned npm runtime in piNen's own `agent/runtime`, not over a global Pi. The overlay combines the managed window/handover stack, shared-login runtime, and the existing core patch. It neither installs nor starts a Telegram Router or shared-login service, and it does not load or copy their live credentials. Configure those separately where needed.

The two manifests hold UTF-8 source deltas, new source, and exact SHA-256 before/after hashes. `manifest.json` covers the original 73-file PC2 inventory. `manifest-tui.json` covers the 16 additional `pi-tui` files in the second PC2 inventory. `install.mjs` derives that second inventory's five byte-identical shared-login support files in nested `pi-ai`, for 94 targets in all. Without those mirrors, the modular CLI/SDK cannot start. Pi, `pi-ai`, and `pi-tui` versions and the shrinkwrapped nested layout are checked. The manifest was built from the public `@earendil-works/pi-coding-agent@0.87.1` npm release (upstream commit `f07218c4d4bbc12bef056a7058c3dd49dfe41abe`; see `LICENSE.upstream.txt`) and the reviewed PC2 source inventory. The npm packages supply all unchanged files. The installer also derives one exact bundled `@` console-hiding edit on top of the reviewed CLI chunk. It does not change the SDK or the stock backup receipt.

## Check, apply and undo

With this install's Pi windows and Router stopped, from PowerShell in the piNen install:

```powershell
$pi = Join-Path $PWD 'agent/runtime/node_modules/@earendil-works/pi-coding-agent'
node agent/pi-overlay/install.mjs check $pi
node agent/pi-overlay/install.mjs apply $pi
node agent/pi-overlay/install.mjs verify $pi
# To restore the exact original target hashes:
node agent/pi-overlay/install.mjs undo $pi
```

`check` is read-only. On a complete previous overlay, `apply` can update just the CLI chunk if the original installer backup is intact. `apply` validates the whole plan and preserves exact originals in `.pinen-overlay-0.87.1/backup` before the first write. Known old/new mixtures can be undone with that backup. Unexpected bytes, missing backup, unsupported versions, and linked targets are refused. A process interruption may leave a transaction lock. If it does, confirm the patcher has exited, remove the empty `lock` directory under `.pinen-overlay-0.87.1`, and run `undo` before reapplying. The patcher does not restore deleted unrelated files or undo npm upgrades. A package already patched by hand may pass `verify` but, without installer originals, cannot be undone by this script.

To regenerate the manifest, use a clean npm install of the exact version and the original PC2 bundle (`SHA256SUMS.txt` and `files/`), then run:

```text
node agent/pi-overlay/build-manifest.mjs <stock-pi-package> <pc2-bundle> <new-output-directory>
node agent/pi-overlay/build-manifest.mjs <stock-pi-package> <pc2-bundle-2> <different-new-output-directory> tui
```

Review all deltas and hashes before replacing the committed manifest. The generator uses Git to identify changed lines; the installer itself only requires Node. For tests, point `PI_STOCK_ROOT` to the clean read-only Pi npm package and run `node --test agent/pi-overlay/install.test.mjs`.
