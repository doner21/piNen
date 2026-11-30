'use strict';
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const { ManualClock, deny } = require('./round10-ordinary-safety.cjs');
function createSchedulerBoundary() {
  const clock = new ManualClock(); clock.now = Date.now();
  const globals = clock.globals();
  // Promise-shaped, synchronously completed private I/O keeps every logical
  // scheduling turn explicit, without an OS I/O polling loop or real timer.
  const promises = {};
  for (const [name, sync] of Object.entries({ readFile: 'readFileSync', writeFile: 'writeFileSync', mkdir: 'mkdirSync',
    stat: 'statSync', lstat: 'lstatSync', readdir: 'readdirSync', rename: 'renameSync', unlink: 'unlinkSync', rm: 'rmSync', access: 'accessSync' })) {
    promises[name] = async (...args) => fs[sync](...args);
  }
  promises.open = async (file, flags) => {
    const fd = fs.openSync(file, flags);
    return { writeFile: async bytes => fs.writeFileSync(fd, bytes), close: async () => fs.closeSync(fd) };
  };
  async function advance(amount) {
    clock.advance(amount);
    for (let i = 0; i < 100; i++) { await Promise.resolve(); clock.advance(0); }
  }
  async function until(predicate, label) {
    for (let turn = 0; turn < 400; turn++) { if (predicate()) return; await advance(15); }
    throw Error('LOGICAL_SCHEDULE_NONQUIESCENT:' + label);
  }
  function load(file) {
    const ts = require('typescript'), mod = { exports: {} };
    const native = require('node:module').createRequire(file);
    const context = vm.createContext({ module: mod, exports: mod.exports, Buffer, console,
      process: { env: { ...process.env }, platform: process.platform, pid: process.pid,
        kill(pid, signal) { if (signal !== 0) return deny('scheduler signal')(); if (pid === process.pid) return true; throw Object.assign(Error('modeled absent lease owner'), { code: 'ESRCH' }); } },
      ...globals, require(name) {
        if (name === '@earendil-works/pi-ai') return { StringEnum: values => ({ values }) };
        if (name === '@earendil-works/pi-coding-agent') return { getAgentDir: () => process.env.PI_CODING_AGENT_DIR };
        if (name === 'typebox') return { Type: new Proxy({}, { get: () => (...args) => ({ args }) }) };
        if (name === 'node:fs') return { promises };
        if (!['node:crypto', 'node:path'].includes(name)) throw Error('SCHEDULER_CAPABILITY_DENIED:' + name);
        return native(name);
      } });
    vm.runInContext(ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText, context, { filename: file });
    return mod.exports;
  }
  return { clock, globals, advance, until, load };
}
module.exports = { createSchedulerBoundary };
