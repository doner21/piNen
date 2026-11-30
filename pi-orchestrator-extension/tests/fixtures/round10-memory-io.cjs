'use strict';
// Test-only filesystem. Source reads fall through read-only; all mutation is
// restricted to one synthetic namespace and never reaches the actual disk.
const fs = require('node:fs'), path = require('node:path');
function memoryIo() {
  const root = path.resolve(path.parse(__dirname).root, 'round10-logical-io');
  const nodes = new Map(), descriptors = new Map();
  let serial = 0, fdSequence = 100;
  const key = file => path.resolve(String(file));
  const within = file => file === root || file.startsWith(root + path.sep);
  function error(code, file) { return Object.assign(Error(`${code}: ${file}`), { code }); }
  function mutable(file) { file = key(file); if (!within(file)) throw Error('MEMORY_IO_MUTATION_ESCAPE:' + file); return file; }
  function node(file) { const entry = nodes.get(key(file)); if (!entry) throw error('ENOENT', file); return entry; }
  function stat(file) {
    const entry = nodes.get(key(file));
    if (!entry) { if (!within(key(file))) return fs.lstatSync(file); throw error('ENOENT', file); }
    return { nlink: 1, dev: 1, ino: entry.id, size: entry.bytes?.length || 0, mtimeMs: entry.id,
      isFile: () => entry.type === 'file', isDirectory: () => entry.type === 'dir', isSymbolicLink: () => false };
  }
  function mkdirSync(file, options = {}) {
    file = mutable(file);
    if (nodes.has(file)) { if (options.recursive && node(file).type === 'dir') return; throw error('EEXIST', file); }
    if (file !== root && !nodes.has(path.dirname(file))) {
      if (!options.recursive) throw error('ENOENT', path.dirname(file));
      mkdirSync(path.dirname(file), options);
    }
    nodes.set(file, { type: 'dir', id: ++serial });
  }
  nodes.set(root, { type: 'dir', id: ++serial });
  function writeFileSync(file, bytes, options = {}) {
    file = mutable(file);
    if (options.flag === 'wx' && nodes.has(file)) throw error('EEXIST', file);
    if (!nodes.has(path.dirname(file))) throw error('ENOENT', path.dirname(file));
    nodes.set(file, { type: 'file', bytes: Buffer.from(bytes), id: ++serial });
  }
  function readFileSync(file, options) {
    if (typeof file === 'number') file = descriptors.get(file).file;
    const entry = nodes.get(key(file));
    if (!entry) { if (!within(key(file))) return fs.readFileSync(file, options); throw error('ENOENT', file); }
    if (entry.type !== 'file') throw error('EISDIR', file);
    const encoding = typeof options === 'string' ? options : options?.encoding;
    return encoding ? entry.bytes.toString(encoding) : Buffer.from(entry.bytes);
  }
  function readdirSync(file, options = {}) {
    file = key(file);
    if (!nodes.has(file)) { if (!within(file)) return fs.readdirSync(file, options); throw error('ENOENT', file); }
    const children = [...nodes.keys()].filter(name => name !== file && path.dirname(name) === file).sort();
    return children.map(name => options.withFileTypes ? { name: path.basename(name), isFile: () => node(name).type === 'file',
      isDirectory: () => node(name).type === 'dir', isSymbolicLink: () => false } : path.basename(name));
  }
  function rmSync(file, options = {}) {
    file = mutable(file);
    if (!nodes.has(file)) { if (options.force) return; throw error('ENOENT', file); }
    const descendants = [...nodes.keys()].filter(name => name.startsWith(file + path.sep));
    if (descendants.length && !options.recursive) throw error('ENOTEMPTY', file);
    for (const name of descendants) nodes.delete(name);
    nodes.delete(file);
  }
  function realpathSync(file) {
    file = key(file);
    if (nodes.has(file)) return file;
    if (!within(file)) return fs.realpathSync(file);
    throw error('ENOENT', file);
  }
  realpathSync.native = realpathSync;
  const api = {
    lstatSync: stat, statSync: stat, realpathSync, mkdirSync, readFileSync, writeFileSync, readdirSync, rmSync,
    existsSync(file) { return nodes.has(key(file)) || !within(key(file)) && fs.existsSync(file); },
    mkdtempSync(prefix) { const file = prefix + (++serial); mkdirSync(file); return file; },
    appendFileSync(file, bytes) { file = mutable(file); const before = nodes.has(file) ? readFileSync(file) : Buffer.alloc(0); writeFileSync(file, Buffer.concat([before, Buffer.from(bytes)])); },
    linkSync(from, to) { from = mutable(from); to = mutable(to); if (nodes.has(to)) throw error('EEXIST', to); nodes.set(to, node(from)); },
    unlinkSync(file) { rmSync(file); }, rmdirSync(file) { rmSync(file); },
    renameSync(from, to) { from = mutable(from); to = mutable(to); const entry = node(from); nodes.set(to, entry); nodes.delete(from); },
    openSync(file, flags) {
      file = key(file);
      if (flags.includes('w')) writeFileSync(file, Buffer.alloc(0), { flag: flags });
      else if (flags.includes('a') && !nodes.has(file)) writeFileSync(file, Buffer.alloc(0));
      else if (!nodes.has(file)) throw error('ENOENT', file);
      const fd = ++fdSequence; descriptors.set(fd, { file, position: flags.includes('a') ? readFileSync(file).length : 0 }); return fd;
    },
    closeSync(fd) { if (!descriptors.delete(fd)) throw error('EBADF', fd); },
    fsyncSync(fd) { if (!descriptors.has(fd)) throw error('EBADF', fd); },
    fstatSync(fd) { return stat(descriptors.get(fd).file); },
    writeSync(fd, bytes, offset, length, position) {
      const descriptor = descriptors.get(fd); if (!descriptor) throw error('EBADF', fd);
      bytes = Buffer.isBuffer(bytes) ? bytes.subarray(offset ?? 0, (offset ?? 0) + (length ?? bytes.length)) : Buffer.from(bytes);
      const before = readFileSync(descriptor.file), at = position ?? descriptor.position;
      const output = Buffer.alloc(Math.max(before.length, at + bytes.length)); before.copy(output); bytes.copy(output, at);
      writeFileSync(descriptor.file, output); descriptor.position = at + bytes.length; return bytes.length;
    },
    readSync(fd, buffer, offset, length, position) {
      const descriptor = descriptors.get(fd); if (!descriptor) throw error('EBADF', fd);
      const bytes = readFileSync(descriptor.file), at = position ?? descriptor.position;
      const count = Math.max(0, Math.min(length, bytes.length - at)); bytes.copy(buffer, offset, at, at + count);
      descriptor.position = at + count; return count;
    },
  };
  api.promises = Object.fromEntries(['mkdir', 'readFile', 'writeFile', 'appendFile', 'readdir', 'rm', 'rename', 'stat', 'lstat', 'realpath'].map(name => [name, async (...args) => api[name + 'Sync'](...args)]));
  return { root, api, nodes, assertClosed() { if (descriptors.size) throw Error('MEMORY_IO_DESCRIPTOR_LEAK'); } };
}
module.exports = { memoryIo };
