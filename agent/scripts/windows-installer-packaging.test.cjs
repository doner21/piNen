// Lock invariants for the Windows installer; no npm, subprocesses or writes.
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');

const root = resolve(__dirname, '../..');
const json = (file) => JSON.parse(readFileSync(resolve(root, file), 'utf8'));
const lock = (dir) => {
  const manifest = json(`${dir}/package.json`);
  const { lockfileVersion, packages } = json(`${dir}/package-lock.json`);
  assert.equal(lockfileVersion, 3, dir);
  for (const field of ['dependencies', 'devDependencies', 'optionalDependencies']) {
    assert.deepEqual(packages[''][field], manifest[field], `${dir}: locked ${field}`);
    for (const dep of Object.keys(manifest[field] ?? {})) {
      assert.ok(packages[`node_modules/${dep}`]?.integrity, `${dir}: locked tarball for ${dep}`);
    }
  }
  return packages;
};

lock('.');
lock('agent/spotify-mcp');
const runtimeDir = 'agent/runtime-package';
const runtime = lock(runtimeDir);
const pi = '@earendil-works/pi-coding-agent';
const piRoot = `node_modules/${pi}`;
const piAi = `${piRoot}/node_modules/@earendil-works/pi-ai`;
assert.deepEqual(runtime[''].dependencies, { [pi]: '0.87.1' });
assert.equal(runtime[piRoot].version, '0.87.1');
assert.equal(runtime[piRoot].bin.pi, 'dist/bundle/cli.js');
assert.equal(runtime[piAi]?.version, '0.87.1', 'overlay requires the nested pi-ai target');
// The published Pi shrinkwrap gives these nested packages exact registry URLs.
assert.equal(runtime[piAi].resolved, 'https://registry.npmjs.org/@earendil-works/pi-ai/-/pi-ai-0.87.1.tgz');
assert.equal(runtime[`${piRoot}/node_modules/@earendil-works/pi-tui`]?.version, '0.87.1');
assert.ok(!runtime['node_modules/@earendil-works/pi-ai']);

const npm = lock('agent/npm');
const extensions = lock('agent/extensions');
const disallowed = /(?:^|\/)(?:gentle-engram|pi-coding-agent)(?:$|\/)/;
for (const packages of [npm, extensions]) {
  assert.deepEqual(Object.keys(packages).filter((name) => disallowed.test(name)), []);
}
assert.ok(npm['node_modules/pi-mcp-adapter']);
assert.ok(extensions['node_modules/nodemailer']);
assert.ok(extensions['node_modules/imapflow']);
assert.ok(!json('agent/settings.json').packages.some((ref) => ref.includes('gentle-engram')));
assert.ok(json('agent/mcp.example.json').mcpServers.engram, 'Engram remains an MCP server');
