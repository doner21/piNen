'use strict';

const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { createHash, randomUUID } = require('node:crypto');

const ID = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const OWNER = /^[a-f0-9]{64}$/;
const RECORD_BYTES = 16 * 1024;
const LIMIT = 128;
const missing = e => e?.code === 'ENOENT' || e?.code === 'ENOTDIR';
const idOK = id => typeof id === 'string' && ID.test(id);
const digest = text => createHash('sha256').update(text).digest('hex');

function regular(file) {
  try {
    const stat = fs.lstatSync(file, { bigint: true });
    if (!stat.isFile()) throw new Error('Job Watch requires a regular file (not a link or device).');
    return stat;
  } catch (e) {
    if (missing(e)) return null;
    throw e;
  }
}

function sample(file, bytes, tail = false) {
  if (!regular(file)) return null;
  let fd;
  try {
    fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0) | (fs.constants.O_NONBLOCK || 0));
    const stat = fs.fstatSync(fd);
    if (!stat.isFile()) throw new Error('Job Watch requires a regular file.');
    const buf = Buffer.allocUnsafe(bytes);
    const size = fs.readSync(fd, buf, 0, bytes, tail ? Math.max(0, stat.size - bytes) : 0);
    return { text: buf.toString('utf8', 0, size), truncated: stat.size > bytes };
  } catch (e) {
    if (missing(e)) return null;
    throw e;
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

function observedPath(value, cwd) {
  if (typeof value !== 'string' || value.length === 0 || value.length > 1024 || /[\x00-\x1f\x7f]/.test(value)) {
    throw new Error('Use a non-empty local file path (up to 1024 characters).');
  }
  const full = path.resolve(cwd, value);
  if (full.length > 1024) throw new Error('Resolved local path exceeds 1024 characters.');
  if (process.platform === 'win32' && (!/^[A-Za-z]:\\/.test(full) || /[:<>"|?*]/.test(full.slice(2)) ||
      full.slice(3).split('\\').some(part => /[ .]$|^(?:CON|PRN|AUX|NUL|COM[0-9¹²³]|LPT[0-9¹²³]|CONIN\$|CONOUT\$)(?:\.|$)/i.test(part)))) {
    throw new Error('Use a local Windows file path, not a device, stream, or UNC path.');
  }
  return full;
}

// Only Pi's current, verified transcript can select a durable namespace. A
// getSessionFile() path allocated by Pi but not yet written is not durable.
function binding(ctx) {
  const sm = ctx.sessionManager;
  const selected = sm.getSessionFile();
  const header = sm.getHeader();
  if (!selected || !path.isAbsolute(selected) || !header || !header.id || !header.cwd || !header.timestamp) return null;
  try {
    const file = fs.realpathSync.native(selected);
    const prefix = sample(file, RECORD_BYTES)?.text;
    const newline = prefix?.indexOf('\n') ?? -1;
    if (newline < 1) return null;
    const disk = JSON.parse(prefix.slice(0, newline));
    const cwd = fs.realpathSync.native(ctx.cwd);
    if (disk.type !== 'session' || disk.id !== header.id || disk.id !== sm.getSessionId() ||
        disk.timestamp !== header.timestamp || disk.cwd !== header.cwd || !path.isAbsolute(disk.cwd) ||
        fs.realpathSync.native(disk.cwd) !== cwd || fs.realpathSync.native(sm.getCwd()) !== cwd) return null;
    const owner = digest(JSON.stringify([1, file, disk.id, disk.timestamp, cwd]));
    return { owner, cwd, root: path.join(path.dirname(file), `.job-watch-${owner}`) };
  } catch (e) {
    if (missing(e) || e instanceof SyntaxError) return null;
    throw e;
  }
}

function ephemeral(cwd) {
  const root = fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), 'pi-job-watch-'));
  return { owner: digest(randomUUID()), cwd, root };
}

function directory(dir, create = false) {
  if (create) {
    try { fs.mkdirSync(dir, { mode: 0o700 }); }
    catch (e) { if (e.code !== 'EEXIST') throw e; }
  }
  try {
    if (!fs.lstatSync(dir).isDirectory()) throw new Error('Unsafe Job Watch storage directory.');
    return true;
  } catch (e) {
    if (missing(e) && !create) return false;
    throw e;
  }
}

function writeRecord(file, value) {
  const json = JSON.stringify(value) + '\n';
  if (Buffer.byteLength(json) > RECORD_BYTES) throw new Error('Job Watch record too large.');
  const temp = path.join(path.dirname(file), `.partial-${randomUUID()}`);
  let fd;
  try {
    fd = fs.openSync(temp, 'wx', 0o600);
    fs.writeFileSync(fd, json, 'utf8');
    fs.fsyncSync(fd);
    fs.closeSync(fd);
    fd = undefined;
    fs.renameSync(temp, file);
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
    try { fs.unlinkSync(temp); } catch (e) { if (!missing(e)) throw e; }
  }
}

function readOwned(file, owner, id) {
  const read = sample(file, RECORD_BYTES);
  if (!read) return null;
  if (read.truncated) throw new Error('Oversized Job Watch record.');
  const row = JSON.parse(read.text);
  if (row?.version !== 1 || row.owner !== owner || row.id !== id) throw new Error('Foreign Job Watch record.');
  return row;
}

function tag(owner, id, fields) { return { ...fields, version: 1, owner, id }; }

function store({ owner, root }) {
  if (!OWNER.test(owner) || !path.isAbsolute(root)) throw new Error('Invalid Job Watch namespace.');
  const jobs = path.join(root, 'jobs');
  const watches = path.join(root, 'watches');
  function ids(dir, ext = '') {
    if (!directory(root) || !directory(dir)) return [];
    const found = [];
    const handle = fs.opendirSync(dir);
    try {
      // Fail closed on foreign/overflow directories instead of scanning them without a bound.
      for (let scanned = 0; scanned <= 2 * LIMIT; scanned++) {
        const entry = handle.readSync();
        if (!entry) return found.sort();
        if (ext && !entry.name.endsWith(ext)) continue;
        const id = ext ? entry.name.slice(0, -ext.length) : entry.name;
        if (idOK(id)) found.push(id);
        if (found.length > LIMIT) break;
      }
      throw new Error('Job Watch storage limit exceeded.');
    } finally { handle.closeSync(); }
  }
  function jobDir(id) {
    if (!idOK(id)) throw new Error('Invalid Job Watch jobId.');
    return path.join(jobs, id);
  }
  function watchPath(id) {
    if (!idOK(id)) throw new Error('Invalid Job Watch receipt ID.');
    return path.join(watches, `${id}.json`);
  }
  function prepare(dir) { directory(root, true); directory(dir, true); }
  return {
    owner,
    jobs: () => ids(jobs),
    watches: () => ids(watches, '.json'),
    readJob(id) {
      const dir = jobDir(id);
      if (!directory(root) || !directory(jobs) || !directory(dir)) return null;
      const launch = readOwned(path.join(dir, 'launch.json'), owner, id);
      if (!launch) return null;
      return { launch, done: readOwned(path.join(dir, 'done.json'), owner, id), log: path.join(dir, 'output.log') };
    },
    reserveJob(id, fields) {
      const dir = jobDir(id);
      prepare(jobs);
      fs.mkdirSync(dir, { mode: 0o700 });
      writeRecord(path.join(dir, 'launch.json'), tag(owner, id, fields));
      return dir;
    },
    readWatch(id) {
      return directory(root) && directory(watches) ? readOwned(watchPath(id), owner, id) : null;
    },
    writeWatch(id, fields) {
      prepare(watches);
      writeRecord(watchPath(id), tag(owner, id, fields));
    },
  };
}

module.exports = { ID, LIMIT, OWNER, binding, directory, ephemeral, idOK, observedPath, readOwned,
  regular, sample, store, tag, writeRecord };
