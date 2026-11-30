'use strict';
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const { EventEmitter } = require('node:events');
const { ManualClock, deny } = require('./round10-ordinary-safety.cjs');
function fakePiBoundary({ args = [], prompt = '', env = {}, cwd, filesystem, clock = new ManualClock(), onOutput = () => {}, onError = () => {}, pid = 73001 } = {}) {
  const stdin = new EventEmitter(), output = [], errors = [], pendingProviders = [];
  stdin.setEncoding = () => {};
  const fakeProcess = { execPath: process.execPath, platform: process.platform, argv: [process.execPath, 'fake-pi.cjs', ...args], env, cwd: () => cwd,
    stdin, stdout: { write(bytes) { output.push(String(bytes)); onOutput(bytes); } }, stderr: { write(bytes) { errors.push(String(bytes)); onError(bytes); } },
    exitCode: 0, pid, exit: deny('fake-pi forced exit') };
  const boundary = { defer: clock.setTimeout, pendingProvider: provider => pendingProviders.push(provider),
    reservedDiagnostic(directory, name) {
      if (!filesystem) throw Error('VIRTUAL_IO_REQUIRED');
      // This namespace is supplied by memoryIo; no reserved disk artifact.
      filesystem.writeFileSync(path.join(directory, name), 'simulated diagnostic');
    } };
  const context = vm.createContext({ process: fakeProcess, Buffer, ...clock.globals(),
    console: { log(bytes) { output.push(String(bytes) + '\n'); onOutput(String(bytes) + '\n'); } },
    [Symbol.for('round10.fixture.boundary')]: boundary,
    require(name) {
      if (name === 'node:fs') return filesystem || { ...fs, writeFileSync: deny('fake-pi disk mutation'), appendFileSync: deny('fake-pi disk mutation') };
      if (name === 'node:path') return path;
      if (name === 'node:child_process') return { spawnSync(command, argv, options) {
        if (command !== process.execPath || argv[0] !== '-e') throw Error('FAKE_PI_SUBPROCESS_DENIED');
        // Execute the actual fixture validator bytes with the same I/O seam.
        const validator = { exitCode: 0, cwd: () => options?.cwd || cwd, exit: deny('validator forced exit') };
        try {
          vm.runInNewContext(argv[1], { process: validator, Buffer,
            console: { log() {}, error() {} },
            require: id => { if (id === 'node:fs') return filesystem; if (id === 'node:path') return path; throw Error('FAKE_CHECK_REQUIRE_DENIED'); } });
          return { status: validator.exitCode, signal: null };
        } catch (error) { return { status: 1, signal: null, error }; }
      } };
      throw Error('FAKE_PI_REQUIRE_DENIED:' + name);
    } });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../fake-pi.cjs'), 'utf8'), context);
  stdin.emit('data', prompt); stdin.emit('end');
  return { clock, output, errors, pendingProviders, process: fakeProcess };
}
module.exports = { fakePiBoundary };
