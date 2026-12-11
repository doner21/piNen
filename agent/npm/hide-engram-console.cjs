'use strict';
// Patch the locked upstream tarball after npm install/ci. The Windows bridge
// leaves the server independent of the Pi process, with a real hidden console.
const fs = require('node:fs');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
const hash = text => createHash('sha256').update(text).digest('hex');
const before = '4e78f70f70f5263e4bf888cec7250f8dedeafff6bea2dba53ef38603c39bfe63';
const anchor = '  return new Promise((resolve) => {\n    let proc: ChildProcess;\n    try {\n      proc = spawn(command, [...args], {';
const hidden = `  if (process.platform === "win32") {
    // Engram starts Git after launch. A hidden inherited console, not a
    // consoleless DETACHED_PROCESS, keeps those Go child processes hidden too.
    const ps = resolve(process.env.SystemRoot || "C:/Windows", "System32/WindowsPowerShell/v1.0/powershell.exe");
    const quote = (value: string): string => "'" + value.replace(/'/g, "''") + "'";
    // The two version-pinned callers supply only ["serve"] or ["sync", "--import"].
    const script = "$ErrorActionPreference = 'Stop'; Start-Process -FilePath " + quote(command)
      + " -ArgumentList " + quote(args.join(" "))
      + " -WorkingDirectory ((Get-Location).ProviderPath) -WindowStyle Hidden";
    return new Promise((done) => {
      const launcher = spawn(ps, ["-NoProfile", "-NonInteractive", "-EncodedCommand", Buffer.from(script, "utf16le").toString("base64")], {
        cwd, windowsHide: true, shell: false, stdio: "ignore",
        // With no PATHEXT, PowerShell's initialization changes executable lookup.
        // Match Go's defaults so Engram still resolves git in a minimal env.
        env: process.env.PATHEXT ? process.env : { ...process.env, PATHEXT: ".COM;.EXE;.BAT;.CMD" },
      });
      launcher.once("error", () => done(false));
      launcher.once("close", (code) => done(code === 0));
    });
  }
` + anchor;

function hideEngramConsole(dir) {
  const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
  if (manifest.name !== 'gentle-engram' || manifest.version !== '0.1.8') throw Error('Unsupported gentle-engram package/version for Windows console fix');
  const filename = path.join(dir, 'index.ts');
  if (!fs.lstatSync(dir).isDirectory() || !fs.lstatSync(filename).isFile()) throw Error('Unsupported gentle-engram install path');
  const source = fs.readFileSync(filename, 'utf8');
  if (source.includes(hidden) && hash(source.replace(hidden, anchor)) === before) return false;
  if (hash(source) !== before || source.split(anchor).length !== 2) throw Error('Unsupported gentle-engram source for Windows console fix (index.ts unchanged)');
  const temporary = `${filename}.${randomUUID()}.tmp`;
  fs.writeFileSync(temporary, source.replace(anchor, hidden), { flag: 'wx' });
  try { fs.renameSync(temporary, filename); }
  finally { fs.rmSync(temporary, { force: true }); }
  return true;
}

if (require.main === module && process.platform === 'win32') hideEngramConsole(path.join(__dirname, 'node_modules', 'gentle-engram'));
module.exports = { hideEngramConsole };
