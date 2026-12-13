'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { createHash, randomUUID } = require('node:crypto');
const { stageCandidate, additionsFromRelease } = require('./model-autocheck.cjs');
const REPO = 'doner21/piNen';
const ORIGIN = `https://github.com/${REPO}.git`;
const MODEL = 'agent/models.json';
const BRANCH = 'refs/heads/main';
const sha = b => createHash('sha256').update(b).digest('hex');
const fail = code => { throw Error(code); };
function oid(text) {
  if (!/^[0-9a-f]{40}$/.test(text)) fail('GIT_IDENTITY');
  return text;
}
function command(exe, args, { cwd, env = process.env, input, timeout = 60_000, error, allowFailure = false } = {}) {
  let r;
  try { r = spawnSync(exe, args, { cwd, env, input, timeout, windowsHide: true, maxBuffer: 2 * 1024 * 1024 }); }
  catch { fail(error ?? 'COMMAND_START'); }
  if (r.error || r.signal || (!allowFailure && r.status !== 0)) fail(error ?? 'COMMAND_FAILED');
  return r;
}
function regular(file, max = 1024 * 1024) {
  const stat = fs.lstatSync(file);
  if (!stat.isFile() || stat.nlink !== 1 || stat.size > max || fs.realpathSync.native(file) !== file) fail('NONPHYSICAL_FILE');
  return stat;
}
function physicalDirectory(dir) {
  if (!path.isAbsolute(dir) || path.resolve(dir) !== dir || fs.realpathSync.native(dir) !== dir || !fs.lstatSync(dir).isDirectory()) {
    fail('NONPHYSICAL_DIRECTORY');
  }
  return dir;
}
function putNew(file, bytes) {
  const fd = fs.openSync(file, 'wx', 0o600);
  try { fs.writeFileSync(fd, bytes); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
}
function readRegular(file) { regular(file); return fs.readFileSync(file); }
function readOptional(file) {
  try { return readRegular(file); } catch (e) { if (e.code === 'ENOENT') return null; throw e; }
}
function writeAtomic(file, bytes, authorize = () => {}, rename = fs.renameSync) {
  const temp = path.join(path.dirname(file), `.pinen-model-${randomUUID()}.tmp`);
  try {
    putNew(temp, bytes);
    authorize();
    rename(temp, file);
  } finally {
    try { fs.unlinkSync(temp); } catch (e) { if (e.code !== 'ENOENT') throw e; }
  }
}
function json(bytes, error) { try { return JSON.parse(bytes); } catch { fail(error); } }
function scan(bytes) {
  command('gitleaks', ['stdin','--no-banner','--redact'], { input: bytes, error: 'MODEL_LIST_GITLEAKS' });
}

// State goes into an owned local directory, not the live Pi agent directory.
// Crash before/after rename is reconciled against both byte hashes, never replayed.
function localModelList({ file, state, check = scan, rename }) {
  physicalDirectory(path.dirname(file)); physicalDirectory(state);
  const recordPath = path.join(state, 'apply.json'), prev = `${file}.prev`;
  const read = () => readRegular(file);
  function record() {
    const bytes = readOptional(recordPath);
    if (bytes === null) return null;
    const x = json(bytes, 'APPLY_JOURNAL');
    if (x?.schema !== 1 || !['pending','applied','rolled-back'].includes(x.status) ||
        typeof x.backup !== 'string' || !/^previous-[0-9a-f-]{36}\.json$/.test(x.backup) ||
        ![x.base, x.applied, x.release].every(v => typeof v === 'string' && /^[0-9a-f]{64}$/.test(v))) fail('APPLY_JOURNAL');
    return x;
  }
  const save = info => writeAtomic(recordPath, JSON.stringify(info) + '\n');
  const locked = e => ['EACCES','EBUSY','EPERM'].includes(e.code);
  function replace(expected, bytes) {
    try {
      writeAtomic(file, bytes, () => {
        if (!read().equals(expected)) fail('LOCAL_MODELS_CHANGED');
      }, rename);
    } catch (e) {
      // The temp and target are siblings. File-in-use or base drift before
      // replace is a deferral, never an in-place edit or a second attempt.
      if (locked(e)) return 'deferred-file-locked';
      if (e.message === 'LOCAL_MODELS_CHANGED') return 'deferred-base-changed';
      throw e;
    }
    return null;
  }
  function savedBytes(info) {
    const bytes = readRegular(path.join(state, info.backup));
    if (sha(bytes) !== info.base) fail('ROLLBACK_BACKUP_CHANGED');
    return bytes;
  }
  function mirror(info) {
    const saved = savedBytes(info), old = readOptional(prev);
    if (!old?.equals(saved)) writeAtomic(prev, saved);
  }
  function reconcile(info, current) {
    if (!info || info.status !== 'pending') return info;
    const currentHash = sha(current);
    if (currentHash !== info.base && currentHash !== info.applied) fail('APPLY_OUTCOME_UNCONFIRMED');
    // A pending intent with base bytes might be a refused apply or a completed
    // rollback whose final journal write did not land. Hold the exact release.
    info = { ...info, status: currentHash === info.applied ? 'applied' : 'rolled-back' };
    if (info.status === 'applied') mirror(info);
    save(info);
    return info;
  }
  return {
    apply(release) {
      let current;
      try { current = read(); } catch (e) { if (locked(e)) return { status: 'deferred-file-locked' }; throw e; }
      const info = reconcile(record(), current), releaseHash = sha(release);
      if (info?.status === 'rolled-back' && info.release === releaseHash) return { status: 'rollback-hold' };
      const staged = additionsFromRelease(current, release);
      if (!staged.ids.length) return { status: 'no-change' };
      check(current); check(staged.bytes); // Do not retain a copy containing secrets.
      const lastPrev = readOptional(prev);
      if (lastPrev && !info) fail('PREVIOUS_FILE_UNOWNED');
      if (lastPrev && sha(lastPrev) !== info.base) fail('PREVIOUS_FILE_CHANGED');
      const backup = `previous-${randomUUID()}.json`, backupFile = path.join(state, backup);
      putNew(backupFile, current);
      const intent = { schema: 1, status: 'pending', backup, base: sha(current), applied: sha(staged.bytes), release: releaseHash };
      save(intent);
      const deferred = replace(current, staged.bytes);
      if (deferred) {
        if (info) save(info); else fs.unlinkSync(recordPath);
        fs.unlinkSync(backupFile);
        return { status: deferred };
      }
      if (sha(read()) !== intent.applied) fail('APPLY_OUTCOME_UNCONFIRMED');
      mirror(intent);
      save({ ...intent, status: 'applied' });
      return { status: 'applied', add: staged.ids };
    },
    rollback() {
      let current;
      try { current = read(); } catch (e) { if (locked(e)) return { status: 'deferred-file-locked' }; throw e; }
      const info = reconcile(record(), current);
      if (!info || info.status !== 'applied' || sha(current) !== info.applied) return { status: 'deferred-base-changed' };
      const previous = savedBytes(info);
      check(previous);
      save({ ...info, status: 'pending' });
      const deferred = replace(current, previous);
      if (deferred) { save(info); return { status: deferred }; }
      if (!read().equals(previous)) fail('ROLLBACK_OUTCOME_UNCONFIRMED');
      save({ ...info, status: 'rolled-back' });
      return { status: 'rolled-back' };
    },
  };
}

// The optional transport injection is fixture-only; CLI pins both origin and repository.
function publisher({ git, api, gates, state }) {
  const intentFile = path.join(state, 'publish.json');
  function snapshot() {
    git(['fetch','--no-tags','--no-recurse-submodules',ORIGIN,BRANCH]);
    const base = oid(git(['rev-parse','--verify','FETCH_HEAD^{commit}']).toString().trim());
    const entry = git(['ls-tree','-z',base,'--',MODEL]).toString();
    if (!new RegExp(`^100644 blob [0-9a-f]{40}\\tagent/models\\.json\\0$`).test(entry)) fail('PUBLISH_MODEL_NOT_REGULAR');
    return { base, bytes: git(['show',`${base}:${MODEL}`]) };
  }
  function remember(intent) { writeAtomic(intentFile, JSON.stringify(intent) + '\n'); }
  function assertReady() {
    const bytes = readOptional(intentFile);
    if (bytes === null) return;
    const prior = json(bytes, 'PUBLISH_JOURNAL');
    if (prior?.schema !== 1 || prior.status !== 'verified') fail('PRIOR_PUBLICATION_UNCONFIRMED');
  }
  return {
    snapshot,
    assertReady,
    publish(source, stage) {
      if (stage.status !== 'staged' || sha(source.bytes) !== stage.receipt?.baseSha256 ||
          sha(stage.bytes) !== stage.receipt.candidateSha256 || !stage.bytes.length) fail('PUBLISH_STAGE_UNBOUND');
      const recreated = additionsFromRelease(source.bytes, stage.bytes);
      if (!recreated.ids.length || !recreated.bytes.equals(stage.bytes)) fail('PUBLISH_NOT_ADDITIONS_ONLY');
      assertReady();
      const bound = snapshot();
      if (bound.base !== source.base || !bound.bytes.equals(source.bytes)) fail('PUBLISH_MAIN_MOVED');
      const branch = `bot/nightly-models-${randomUUID()}`;
      const blob = oid(git(['hash-object','-w','--stdin'], stage.bytes).toString().trim());
      git(['read-tree',source.base]);
      git(['update-index','--cacheinfo',`100644,${blob},${MODEL}`]);
      const tree = oid(git(['write-tree']).toString().trim());
      const head = oid(git(['commit-tree',tree,'-p',source.base,'-m','Add smoke-verified Codex models']).toString().trim());
      if (git(['diff-tree','--no-commit-id','--name-only','-r',source.base,head]).toString().trim() !== MODEL) fail('PUBLISH_DIFF_UNEXPECTED');
      const diff = git(['diff','--no-ext-diff','--no-textconv','--no-color','--text',source.base,head,'--',MODEL]);
      if (!diff.length) fail('PUBLISH_DIFF_EMPTY');
      gates(source.base, stage.bytes, diff);
      if (snapshot().base !== source.base) fail('PUBLISH_MAIN_MOVED');
      const intent = { schema: 1, status: 'publishing', base: source.base, head, branch, candidate: sha(stage.bytes), add: recreated.ids };
      remember(intent); // No replay after an uncertain branch/PR/merge dispatch.
      git(['push',ORIGIN,`${head}:refs/heads/${branch}`]);
      const pr = api('POST',`repos/${REPO}/pulls`, { title: 'Add smoke-verified Codex models', head: branch, base: 'main',
        body: `Exact PC1 smoke, focused model tests and Gitleaks passed. Add: ${recreated.ids.join(', ')}.` });
      if (!Number.isSafeInteger(pr?.number) || pr.number <= 0 || pr.state !== 'open' || pr.head?.sha !== head ||
          pr.head?.ref !== branch || pr.head?.repo?.full_name !== REPO || pr.base?.repo?.full_name !== REPO ||
          pr.base?.ref !== 'main' || pr.base?.sha !== source.base) fail('PUBLISH_PR_UNCONFIRMED');
      remember({ ...intent, number: pr.number });
      if (snapshot().base !== source.base) fail('PUBLISH_MAIN_MOVED');
      const merged = api('PUT',`repos/${REPO}/pulls/${pr.number}/merge`, { sha: head, merge_method: 'merge' });
      if (merged?.merged !== true) fail('PUBLISH_MERGE_UNCONFIRMED');
      const release = snapshot();
      if (release.base !== oid(merged.sha) || !release.bytes.equals(stage.bytes)) fail('PUBLISH_READBACK_MISMATCH');
      // The merge API pins the head, not the base. A last-moment base race is
      // detectable (but not reversible here) even with a shallow fetch.
      const parents = git(['cat-file','commit',release.base]).toString().split('\n\n', 1)[0]
        .split('\n').filter(line => line.startsWith('parent '));
      if (parents.length !== 2 || parents[0] !== `parent ${source.base}` || parents[1] !== `parent ${head}`) fail('PUBLISH_MERGE_PARENTS');
      remember({ ...intent, number: pr.number, status: 'verified', main: release.base });
      return { ...release, pr: pr.number };
    },
  };
}

async function nightly({ role, source, local, catalogue, smoke, emit }) {
  if (!['pc1','pc2'].includes(role)) fail('TASK_ROLE');
  if (role === 'pc1') source.assertReady();
  let release = source.snapshot();
  if (role === 'pc1') {
    const staged = await stageCandidate(release.bytes, await catalogue(), smoke);
    if (staged.missing.length) emit({ status: 'public-absence', models: staged.missing });
    if (staged.status === 'review') fail('CATALOGUE_REVIEW');
    if (staged.status === 'staged') {
      release = source.publish(release, staged);
      emit({ status: 'published', sha: release.base, pr: release.pr, add: staged.add });
    }
  }
  emit(local.apply(release.bytes));
}

module.exports = { localModelList, publisher, nightly, command, physicalDirectory, readRegular, putNew, writeAtomic, ORIGIN, REPO, MODEL };
