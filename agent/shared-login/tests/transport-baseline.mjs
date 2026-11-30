import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

// Finite PUBLIC-source fixture of the vulnerable transport handlers inspected
// before repair. Never used by production; never replays an old model/run.
// Keep unrelated owner/credential transactions on the current implementation.
const oldSend = `export function send(socket, value) {
  const frame = JSON.stringify(value) + '\\n';
  if (Buffer.byteLength(frame) > MAX_FRAME) throw failure('MALFORMED');
  if (!socket.destroyed && socket.writable) socket.write(frame);
}
`;
const oldFrames = `export function frames(socket, receive, invalid) {
  let buffered = Buffer.alloc(0);
  socket.on('data', chunk => {
    buffered = Buffer.concat([buffered, chunk]);
    if (buffered.length > MAX_FRAME) { invalid(); socket.end(); return; }
    let end;
    while ((end = buffered.indexOf(10)) !== -1) {
      const line = buffered.subarray(0, end); buffered = buffered.subarray(end + 1);
      try { receive(JSON.parse(line.toString('utf8'))); }
      catch { invalid(); socket.end(); return; }
    }
  });
}
`;
const oldHandler = `      let received = false;
      send(socket, { challenge, version: 1 });
      frames(socket, envelope => {
        if (received || closing) { socket.end(); return; }
        received = true;
        let request;
        try { request = open(key, envelope, 'request:' + challenge); }
        catch { socket.end(); return; }
        void serialize(() => dispatch(request)).then(result => {
          send(socket, seal(key, { ok: true, result }, 'response:' + challenge)); socket.end();
          if (request.op === 'shutdown') void closeService();
        }, error => {
          send(socket, seal(key, { ok: false, error: safeError(error) }, 'response:' + challenge)); socket.end();
        });
      }, () => socket.end());
      socket.on('end', () => { if (!received) socket.end(); });
`;
export function transportBaseline(root) {
  const directory = path.join(root, 'public-transport-baseline');
  fs.mkdirSync(directory);
  fs.mkdirSync(path.join(directory,'patches'));
  fs.copyFileSync(new URL('../patches/runtime-policy.json', import.meta.url),path.join(directory,'patches/runtime-policy.json'));
  for (const name of ['service.mjs', 'protocol.mjs', 'private-state.mjs', 'selector.cjs', 'presentation.cjs', 'provider.mjs', 'owner.mjs']) {
    let source = fs.readFileSync(new URL('../' + name, import.meta.url), 'utf8');
    if (name === 'protocol.mjs') {
      const sendStart = source.indexOf('export function send('), sendEnd = source.indexOf('// A single bounded slab');
      if (sendStart < 0 || sendEnd < sendStart) throw Error('BASELINE_ANCHOR_CHANGED');
      source = source.slice(0, sendStart) + oldSend + source.slice(sendEnd);
      const start = source.indexOf('export function frames('), end = source.indexOf('export { net, randomBytes };');
      if (start < 0 || end < start) throw Error('BASELINE_ANCHOR_CHANGED');
      source = source.slice(0, start) + oldFrames + source.slice(end);
    }
    if (name === 'service.mjs') {
      const start = source.indexOf('      let received = false;'), end = source.indexOf('\n    });\n    await new Promise', start);
      if (start < 0 || end < start) throw Error('BASELINE_ANCHOR_CHANGED');
      source = source.slice(0, start) + oldHandler + source.slice(end);
    }
    fs.writeFileSync(path.join(directory, name), source, { flag: 'wx', mode: 0o600 });
  }
  return pathToFileURL(path.join(directory, 'service.mjs')).href;
}
