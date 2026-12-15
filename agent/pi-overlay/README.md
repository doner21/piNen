# piNen Pi 0.87.1 runtime overlay

The Windows installer installs the pinned npm runtime in piNen's own `agent/runtime`, not over a global Pi. The overlay combines the managed window/handover stack, shared-login runtime, and the existing core patch. It neither installs nor starts a Telegram Router or shared-login service, and it does not load or copy their live credentials. Configure those separately where needed.

The two base manifests hold UTF-8 source deltas, new source, and exact SHA-256 before/after hashes. They cover the reviewed PC2 inventory (73 Pi and `pi-ai` files, 16 `pi-tui` files, and five derived shared-login mirrors in nested `pi-ai`, 94 in all). The installer also pins the bundled `@` console-hiding edit and SDK terminal/refresh changes. The stock sources are the public Pi, `pi-ai`, and `pi-tui` npm releases at 0.87.1 (Pi upstream commit `f07218c4d4bbc12bef056a7058c3dd49dfe41abe`; see `LICENSE.upstream.txt`). The version, shrinkwrapped layout, and stock backup receipt format are unchanged.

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

### PC1 and PC2: upgrade the previous hand-patched global Pi

With the Pi windows using that installation and the Router stopped, run these from PowerShell in the updated piNen checkout. The `apply` command is identical on both PCs:

```powershell
$pi = Join-Path (npm root -g) '@earendil-works/pi-coding-agent'
node agent/pi-overlay/install.mjs check $pi
node agent/pi-overlay/install.mjs apply (Join-Path (npm root -g) '@earendil-works/pi-coding-agent')
node agent/pi-overlay/install.mjs verify $pi
# If needed, while still stopped: return to stock, not to the older overlay.
node agent/pi-overlay/install.mjs undo $pi
```

`check` is read-only, does not download anything, and reports when originals recovery is needed. `apply` normally uses the existing backup. If there is no backup directory and all 94 targets match the previous hand patch (with or without its autocomplete fix), `apply` downloads the three pinned public npm archives from `registry.npmjs.org`. It validates the SHA-512 archive pins, stock SHA-256 hashes and rebuilt overlay images without running npm or installing/updating Pi or its dependencies. It publishes the complete receipt at `.pinen-overlay-0.87.1/backup` under the installation fence before changing overlay files. A second `apply` is a no-op.

Unexpected bytes, linked targets, partial backups, and receiptless mixed overlays are refused. Keep an existing backup: `undo` uses it to restore each stock hash and remove overlay additions. After an interrupted write with known bytes and an intact receipt, run `undo` before reapplying. The permanent `lock/os-fence` marker is intentional; the OS lock is released on patcher exit. The patcher does not restore unrelated files or undo npm upgrades. Publishing the updated checkout before `apply` preserves fresh-window admission for already-running launchers on the original hand patch: the published JSON retains their single-profile schema and hand-patch hashes. The new binding also admits the complete hand patch with the autocomplete fix and the complete upgraded overlay. It refuses intermediate mixes and stock. Restart the stopped windows with the updated checkout after `verify`.

For a smoke test, set `npm_config_prefix` and `HOME`/`USERPROFILE` to disposable paths in the test shell, put the fixture package under the disposable `npm root -g`, and run the commands there.

To regenerate the manifest, use a clean npm install of the exact version and the original PC2 bundle (`SHA256SUMS.txt` and `files/`), then run:

```text
node agent/pi-overlay/build-manifest.mjs <stock-pi-package> <pc2-bundle> <new-output-directory>
node agent/pi-overlay/build-manifest.mjs <stock-pi-package> <pc2-bundle-2> <different-new-output-directory> tui
```

Review all deltas and hashes before replacing the committed manifests, and keep the hand-patch pins in `agent/shared-login/patches/runtime-policy.json` and the bound profile overrides in `agent/shared-login/runtime-binding.cjs` in sync. The generator uses Git to identify changed lines; the installer itself only requires Node and the platform installation fence helper. For tests, point `PI_STOCK_ROOT` to the clean Pi npm package and run `node --test agent/pi-overlay/install.test.mjs`. The receiptless CLI tests fetch the real pinned archives. For `agent/shared-login/tests/fresh-installed.test.mjs`, use that same stock package as `SHARED_LOGIN_TEST_SDK` and run with a private, disposable `SHARED_LOGIN_TEST_ROOT` and home (see `agent/shared-login/README.md`). The optional `--legacy-headless` checks also require separately provisioned public-source and headless-host fixtures.
