'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const core = require('./multi-session.cjs');

// Public, standard JPEG Huffman-table bytes, not a fixture copied from owner data.
// Six digits + colon + 32 letters are image structure, not a Telegram bot token.
const huffman = Buffer.from('456789:CDEFGHIJSTUVWXYZcdefghijstuvwxyz', 'ascii');
const pdf = Buffer.concat([Buffer.from('%PDF-1.4\n1 0 obj\n<< /Filter /DCTDecode >>\nstream\n'), huffman, Buffer.from('\nendstream\nendobj\n%%EOF\n')]);
const fakeBotToken = '123456789:' + 'A'.repeat(35); // Synthetic; never a live credential.
const packet = (data, name = 'document.pdf', caption = '') => ({ data: data.toString('base64'), name, caption });

for (const [name, data] of [['JPEG table', huffman], ['PDF with JPEG table', pdf]]) {
 test(`${name} is not rejected as a bot token, at both document validation layers`, () => {
  assert.doesNotThrow(() => core.validateDocument(data, 'document.pdf', '', undefined));
  assert.deepEqual(core.decodeDocument(packet(data), undefined), data);
 });
}

const credentials = [
 ['bot token', fakeBotToken],
 ['bot token ending hyphen', '123456789:' + 'A'.repeat(34) + '-'],
 ['bot token ending underscore', '123456789:' + 'A'.repeat(34) + '_'],
 ['bot token with leading hyphen secret', '123456789:-' + 'A'.repeat(34)],
 ['bot token with hyphens only secret', '123456789:' + '-'.repeat(35)],
 ['private key', '-----BEGIN PRIVATE KEY-----'],
 ['API key', 'sk-' + 'A'.repeat(24)],
 ['GitHub token', 'ghp_' + 'A'.repeat(24)],
 ['AWS access key', 'AKIA' + 'A'.repeat(16)],
 ['router bearer key', JSON.stringify({ key: 'a'.repeat(64) })],
 ['password assignment', 'PASSWORD=' + 'A'.repeat(24)],
 ['API key assignment', 'API_KEY=' + 'A'.repeat(24)],
 ['refresh token assignment', JSON.stringify({ refresh_token: 'A'.repeat(24) })],
];
for (const [label, value] of credentials) {
 for (const encoding of ['utf8', 'utf16le', 'utf16be']) {
  test(`${label} remains blocked (${encoding}) on both validation layers`, () => {
   const data = encoding === 'utf16be' ? Buffer.from(value, 'utf16le').swap16() : Buffer.from(value, encoding);
   assert.throws(() => core.validateDocument(data, 'document.pdf', '', undefined), /credential data/);
   assert.throws(() => core.decodeDocument(packet(data), undefined), /credential data/);
  });
 }
}

test('known configured token remains blocked even with a nonstandard short length', () => {
 const token = '123456:synthetic-short-token';
 assert.throws(() => core.validateDocument(Buffer.from(token), 'document.pdf', '', token), /credential data/);
 assert.throws(() => core.decodeDocument(packet(Buffer.from(token)), token), /credential data/);
});

test('JPEG table does not exempt a real-format token elsewhere in a binary document', () => {
 for (const data of [Buffer.concat([pdf, Buffer.from(fakeBotToken)]), Buffer.concat([Buffer.from(fakeBotToken), pdf])]) {
  assert.throws(() => core.validateDocument(data, 'document.pdf', '', undefined), /credential data/);
  assert.throws(() => core.decodeDocument(packet(data), undefined), /credential data/);
 }
});

test('captions and filenames still reject credentials', () => {
 assert.throws(() => core.validateDocument(pdf, 'document.pdf', fakeBotToken, undefined), /caption contains credential/);
 assert.throws(() => core.decodeDocument(packet(pdf, 'document.pdf', fakeBotToken), undefined), /caption contains credential/);
 for (const name of ['secret.token', '.env', 'credentials.json', 'id_rsa', '../document.pdf']) {
  assert.throws(() => core.validateDocument(pdf, name, '', undefined));
 }
});

test('empty, oversized and invalid base64 documents remain blocked', () => {
 assert.throws(() => core.validateDocument(Buffer.alloc(0), 'empty.pdf', '', undefined), /empty/);
 assert.throws(() => core.validateDocument(Buffer.alloc(10 * 1024 * 1024 + 1), 'large.pdf', '', undefined), /too large/);
 assert.throws(() => core.decodeDocument({ data: '!!!!', name: 'document.pdf' }, undefined), /Invalid document data/);
});

test('router/API path uploads unchanged JPEG-bearing PDF only to the owned topic; secrets never reach upload', async t => {
 const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'telegram-document-router-test-'));
 t.after(() => fs.rm(dir, { recursive: true, force: true }));
 const uploads = [];
 const api = new core.BotApi('999999999:' + 'Z'.repeat(35), async (_url, options) => {
  uploads.push({ chat: options.body.get('chat_id'), topic: options.body.get('message_thread_id'), bytes: Buffer.from(await options.body.get('document').arrayBuffer()) });
  return { ok: true, json: async () => ({ ok: true, result: { message_id: 123 } }) };
 });
 const router = new core.Router({ dir, chatId: -100123, allowlist: [42], api: {
  call: async method => method === 'createForumTopic' ? { message_thread_id: 100 } : true,
  document: (...args) => api.document(...args),
 } });
 await router.load();
 router.attach('connection', () => {});
 const identity = { id: 'test-session', sessionFile: 'C:/test/session.jsonl', label: 'Test', cwd: dir, pid: process.pid, model: 'offline/test', lease: 'test-lease' };
 const binding = await router.register('connection', identity);
 const result = await router.send('connection', { ...identity, document: packet(pdf) });
 assert.equal(result.ok, true);
 assert.equal(result.size, pdf.length);
 assert.equal(uploads.length, 1);
 assert.equal(uploads[0].chat, '-100123');
 assert.equal(uploads[0].topic, String(binding.topic));
 assert.deepEqual(uploads[0].bytes, pdf);
 await assert.rejects(router.send('connection', { ...identity, thread_id: binding.topic + 1, document: packet(pdf) }), /another session topic/);
 for (const [, credential] of credentials) {
  const data = Buffer.concat([pdf, Buffer.from(credential)]);
  await assert.rejects(router.send('connection', { ...identity, document: packet(data) }), /credential data/);
  await assert.rejects(api.document(-100123, binding.topic, data.toString('base64'), 'document.pdf', ''), /credential data/);
 }
 assert.equal(uploads.length, 1);
});

test('checked local read preserves exact PDF bytes and still rejects protected or network paths', async t => {
 const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'telegram-document-filter-test-'));
 t.after(() => fs.rm(dir, { recursive: true, force: true }));
 const file = path.join(dir, 'document.pdf');
 await fs.writeFile(file, pdf);
 const result = await core.readDocument(file, dir, undefined, 'Requested document');
 assert.equal(result.ok, true, result.message);
 assert.deepEqual(result.data, pdf);
 assert.deepEqual(core.decodeDocument(packet(result.data, result.name), undefined), pdf);
 const protectedFile = path.join(dir, 'secret.token');
 await fs.writeFile(protectedFile, Buffer.from('harmless fixture'));
 assert.equal((await core.readDocument(protectedFile, dir, undefined, '')).ok, false);
 assert.equal((await core.readDocument('\\\\server\\share\\document.pdf', dir, undefined, '')).ok, false);
 await fs.writeFile(file, Buffer.from(fakeBotToken));
 assert.equal((await core.readDocument(file, dir, undefined, '')).ok, false);
});
