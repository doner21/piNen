// Exercise setup's control flow without npm, a live Pi or ENGRAM_BIN persistence.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { test } = require('node:test');

test('setup skips the optional legacy hook unless npm succeeds and the package is installed', { skip: process.platform !== 'win32' }, t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pinen-setup-test-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const ps = path.join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe');
  const script = path.join(root, 'setup.ps1');
  fs.copyFileSync(path.join(__dirname, '../setup.ps1'), script);
  for (const name of ['npm', 'extensions']) {
    fs.mkdirSync(path.join(root, name));
    fs.writeFileSync(path.join(root, name, 'package.json'), '{}');
  }
  const fixture = `
    function npm {
      if ((Split-Path -Leaf (Get-Location).Path) -eq 'npm') {
        $global:LASTEXITCODE = [int]$env:TEST_NPM_EXIT
      } else {
        Write-Host 'FIXTURE extensions npm ran'
        $global:LASTEXITCODE = 0
      }
    }
    function node {
      if ((Split-Path -Leaf $args[0]) -ne 'hide-engram-console.cjs') { throw 'Unexpected node invocation.' }
      Write-Host 'FIXTURE optional legacy patch ran'
      $global:LASTEXITCODE = 0
    }
    function Get-Command {
      param([string]$Name)
      if ($Name -ne 'pi') { throw 'Unexpected command discovery.' }
    }
    & $env:TEST_SETUP_SCRIPT
  `;
  function setup(exit) {
    const r = spawnSync(ps, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', fixture], {
      env: { ...process.env, TEST_SETUP_SCRIPT: script, TEST_NPM_EXIT: String(exit) },
      windowsHide: true, encoding: 'utf8',
    });
    assert.ifError(r.error);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.match(r.stdout, /FIXTURE extensions npm ran/);
    assert.match(r.stdout, /bootstrap complete/);
    return r.stdout;
  }
  assert.doesNotMatch(setup(0), /optional legacy patch ran/);
  fs.mkdirSync(path.join(root, 'npm/node_modules/gentle-engram'), { recursive: true });
  const failed = setup(21);
  assert.match(failed, /Pi npm dependency install failed \(exit 21\); skipping gentle-engram console maintenance/);
  assert.doesNotMatch(failed, /optional legacy patch ran/);
  assert.match(setup(0), /FIXTURE optional legacy patch ran/);
});
