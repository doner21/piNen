'use strict';

const { createPublicKey, verify } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { TextDecoder } = require('node:util');
const strictUtf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
const maxAgeMs = 5 * 60 * 1000;
const refused = () => { throw new Error('Push blocked: fresh authenticated owner approval for this exact push is required.'); };
const exact = (value, fields) => value && typeof value === 'object' && !Array.isArray(value)
  && Object.keys(value).length === fields.length && fields.every(key => Object.hasOwn(value, key));
// Refuse replacement characters in argv as well: Node may already have
// decoded a malformed native argument before this script sees it.
const text = value => typeof value === 'string' && value.length > 0 && value.isWellFormed() && !/[\0\r\n\uFFFD]/.test(value);
const token = value => typeof value === 'string' && /^[a-f0-9]{32}$/.test(value);
const ref = value => text(value) && /^refs\/[^\s\x00-\x20\x7f]+$/.test(value);
function decode(bytes) {
  try { return strictUtf8.decode(bytes); } catch { refused(); }
}

function canonicalPayload(payload) {
  if (!exact(payload, ['version', 'request', 'issuedAt', 'expiresAt', 'nonce']) || payload.version !== 1
    || !Number.isSafeInteger(payload.issuedAt) || !Number.isSafeInteger(payload.expiresAt) || !token(payload.nonce)) refused();
  return JSON.stringify([1, canonicalRequest(payload.request), payload.issuedAt, payload.expiresAt, payload.nonce]);
}

function canonicalRequest(request) {
  if (!exact(request, ['repository', 'remote', 'objectFormat', 'refs'])
    || !exact(request.repository, ['gitDir', 'id']) || !text(request.repository.gitDir) || !token(request.repository.id)
    || !exact(request.remote, ['name', 'url']) || !text(request.remote.name) || !text(request.remote.url)
    || !['sha1', 'sha256'].includes(request.objectFormat) || !Array.isArray(request.refs) || !request.refs.length) refused();
  const length = request.objectFormat === 'sha1' ? 40 : 64;
  const oid = new RegExp(`^[a-f0-9]{${length}}$`);
  const zero = '0'.repeat(length);
  const targets = new Set();
  const rows = request.refs.map(tuple => {
    if (!Array.isArray(tuple) || tuple.length !== 4) refused();
    const [local, tip, remote, remoteTip] = tuple;
    if (!text(local) || /\s/.test(local) || !ref(remote) || typeof tip !== 'string' || !oid.test(tip)
      || typeof remoteTip !== 'string' || !oid.test(remoteTip) || ((local === '(delete)') !== (tip === zero))
      || (tip === zero && remoteTip === zero) || targets.has(remote)) refused();
    targets.add(remote);
    return JSON.stringify([local, tip, remote, remoteTip]);
  }).sort();
  return JSON.stringify([request.repository.gitDir, request.repository.id, request.remote.name, request.remote.url, request.objectFormat, rows]);
}

function parseGitUpdates(stdin) {
  if (!Buffer.isBuffer(stdin)) refused();
  const input = decode(stdin);
  if (!input.endsWith('\n')) refused();
  return input.slice(0, -1).split('\n').map(line => line.split(' '));
}

// The public key and nonce consumer are configured independently of the proof.
// consume must atomically record a previously unused nonce, returning true only
// on durable admission. The verified proof never selects its own trust anchor.
function verifyApproval({ proof, request, publicKey, now, consume }) {
  try {
    if (!exact(proof, ['payload', 'signature']) || typeof proof.signature !== 'string'
      || !/^[A-Za-z0-9_-]{86}$/.test(proof.signature)) refused();
    const bytes = canonicalPayload(proof.payload);
    const { issuedAt, expiresAt, nonce } = proof.payload;
    const clock = now();
    if (!Number.isSafeInteger(clock) || issuedAt < 0 || issuedAt > clock || expiresAt <= clock
      || expiresAt - issuedAt > maxAgeMs || canonicalRequest(proof.payload.request) !== canonicalRequest(request)) refused();
    const key = createPublicKey(publicKey);
    const signature = Buffer.from(proof.signature, 'base64url');
    if (key.asymmetricKeyType !== 'ed25519' || signature.toString('base64url') !== proof.signature
      || !verify(null, Buffer.from(bytes), key, signature) || consume(nonce) !== true) refused();
    return true;
  } catch { refused(); }
}

// Optional CLI for a separately enrolled Git hook. Nothing ships into a hooks
// directory or establishes a key. Policy/receipts live in Git's common dir, not
// in checked-out source, and are trusted only as local Git-owner state.
function runPrePush(name, url) {
  try {
    const { spawnSync } = require('node:child_process');
    function git(...args) {
      const run = spawnSync('git', args, { shell: false, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
      if (run.error || run.signal || run.status !== 0) refused();
      return decode(run.stdout).replace(/\r?\n$/, '');
    }
    const physical = p => {
      if (!path.isAbsolute(p)) refused();
      const canonical = fs.realpathSync.native(p);
      if (canonical !== path.resolve(p) || fs.lstatSync(p).isSymbolicLink()) refused();
      return canonical;
    };
    const gitDir = physical(git('rev-parse', '--path-format=absolute', '--git-common-dir'));
    const local = physical(path.join(gitDir, 'lean-push'));
    function readLocal(basename) {
      const p = physical(path.join(local, basename));
      const st = fs.lstatSync(p);
      if (!st.isFile() || st.nlink !== 1 || st.size > 1024 * 1024) refused();
      return JSON.parse(decode(fs.readFileSync(p)));
    }
    const policy = readLocal('policy.json');
    if (!exact(policy, ['version', 'repositoryId', 'publicKey']) || policy.version !== 1
      || !token(policy.repositoryId) || !text(policy.publicKey?.replace(/\r?\n/g, ' '))) refused();
    const receipts = physical(path.join(local, 'used'));
    const request = {
      repository: { gitDir, id: policy.repositoryId }, remote: { name, url },
      objectFormat: git('rev-parse', '--show-object-format'), refs: parseGitUpdates(fs.readFileSync(0)),
    };
    verifyApproval({ proof: readLocal('proof.json'), request, publicKey: policy.publicKey, now: Date.now, consume(nonce) {
      const fd = fs.openSync(path.join(receipts, nonce), 'wx', 0o600);
      try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
      // Windows has no portable Node directory fsync. The exclusive file
      // prevents ordinary local replay, not rollback by admin/crash/storage.
      return true;
    } });
  } catch { refused(); }
}

module.exports = { canonicalPayload, parseGitUpdates, verifyApproval };
if (require.main === module) runPrePush(process.argv[2], process.argv[3]);
