'use strict';
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const { scopedLoader, ManualClock, ProcessModel, deny } = require('./round10-ordinary-safety.cjs');
function createNextCommandBoundary() {
  const clock = new ManualClock(), model = new ProcessModel();
  const PENDING = '// ROUND10_LOGICAL_PENDING_COMMAND';
  function spawn(command, args, options) {
    assert.equal(command, process.execPath);
    const child = model.create();
    child.stdin.on = () => {};
    child.kill = () => { model.end(child.pid); return true; }; // simulated only
    let accepted = false;
    const execute = bytes => {
      if (accepted) return; accepted = true;
      queueMicrotask(() => {
        if (String(bytes).includes(PENDING)) { clock.advance(100); clock.advance(250); return; }
        const fakeProcess = { argv: [command, ...args], env: options.env, cwd: () => options.cwd, exitCode: 0, exit: deny('command forced exit') };
        const io = { ...fs, readFileSync: (file, ...rest) => fs.readFileSync(path.resolve(options.cwd, file), ...rest),
          writeFileSync: (file, ...rest) => fs.writeFileSync(path.resolve(options.cwd, file), ...rest) };
        try {
          vm.runInNewContext(String(bytes), { process: fakeProcess, Buffer,
            console: { log: value => child.stdout.emit('data', Buffer.from(String(value) + '\n')), error: value => child.stderr.emit('data', Buffer.from(String(value) + '\n')) },
            require: name => { if (name === 'node:fs') return io; throw Error('COMMAND_REQUIRE_DENIED'); } });
        } catch (error) { fakeProcess.exitCode = 1; child.stderr.emit('data', Buffer.from(error.message)); }
        model.end(child.pid, fakeProcess.exitCode);
      });
    };
    child.stdin.end = execute;
    if (options.stdio[0] === 'ignore') execute(fs.readFileSync(path.resolve(options.cwd, args[0]), 'utf8'));
    return child;
  }
  const next = scopedLoader({ globals: clock.globals(), dependencies: ['@earendil-works/pi-coding-agent', '@earendil-works/pi-ai', 'typebox'],
    mocks: { 'node:child_process': { spawn } }, process: { platform: process.platform, execPath: process.execPath },
  }).load(path.resolve(__dirname, '../../src/next/index.ts'));
  return { next, clock, model, PENDING };
}
module.exports = { createNextCommandBoundary };
