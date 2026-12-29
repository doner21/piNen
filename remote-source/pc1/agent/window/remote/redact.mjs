// PC only. Match against the bounded original and splice once, so masking or
// basename substitution cannot create a new span or hide a later match.
import { displayText, REDACTED } from './web/display.mjs';

const keyBlock = /-----BEGIN ((?:[a-z0-9]+[ -])*PRIVATE KEY(?: BLOCK)?)-----/gi;
const core = String.raw`pass(?:[\s._-]?word|[ ._-]?phrase|[ ._-]?code|wd|key)|api[ ._-]?(?:key|token)|(?:access|refresh|session|auth|bearer)[ ._-]?token|(?:client|webhook)[ ._-]?secret|(?:secret[ ._-]?)?access[ ._-]?key(?:[ ._-]?id)?|(?:recovery|seed)[ ._-]?phrase|(?:private|secret)[ ._-]?key|credential|mnemonic|session[ ._-]?id|t?otp`;
const assigned = String.raw`${core}|pin|secret|token|bearer|authorization|cookie|user[ ._-]?name|connection[ ._-]?string`;
const suffix = String.raw`s?(?:[’']s)?`;
const named = String.raw`(?:[a-z0-9]+_)*(?:${assigned})${suffix}`;
const separator = String.raw`[ \t]*[:=]`;
const description = (group, names, implicit) =>
  String.raw`(?<${group}>\x60+)?(?:${names})${suffix}\k<${group}>[ \t]+(?:is|are|was|were)(?:${separator}|${implicit})`;
// Consume the matched code-label delimiter so it cannot become a value opener.
const label = new RegExp(String.raw`(?<![\p{L}\p{N}_])(?:${[
  String.raw`(?<!\x60)(?<ticks>\x60+)(?<codeName>${named})(?:\k<ticks>${separator}|${separator}\k<ticks>(?!\x60))`,
  String.raw`(?:["'“‘]|\*{1,3}|_{1,3})?(?<plainName>${named})(?:["'”’]|\*{1,3}|_{1,3})?${separator}`,
  description('coreTicks', core, String.raw`(?=[ \t\r\n])`),
  // Without assignment punctuation, require a numeric PIN, not ordinary prose.
  description('pinTicks', 'pin', String.raw`(?=[ \t]+(?:["'“‘]|\x60+)?[0-9]{4,}(?![\p{L}\p{N}_]))`),
  String.raw`--(?<flagName>(?:${assigned})s?)(?:[ \t]+|=)`,
].join('|')})`, 'giu');
// Secondary recognition only: Markdown can split a known label into several
// styled pieces. Match a shadow of the bounded original, then mask the
// original uncertain tail; the shadow itself is never published.
const splitLabel = new RegExp(String.raw`(?<![\p{L}\p{N}_])(?<name>${named})(?:${separator}|[ \t]+(?:is|are|was|were)(?:${separator}|(?=[ \t\r\n])))`, 'dgiu');
const intactName = new RegExp(String.raw`^(?:${named})$`, 'iu');
function screenSplitLabels(raw, add) {
  if (!/[*_`]/.test(raw)) return;
  const offsets = [];
  let shadow = '';
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (ch !== '*' && ch !== '_' && ch !== '`') { shadow += ch; offsets.push(i); }
  }
  for (const cue of shadow.matchAll(splitLabel)) {
    const [a, b] = cue.indices.groups.name;
    const name = raw.slice(offsets[a], offsets[b - 1] + 1);
    if (name.length === b - a || intactName.test(name)) continue;
    const endCue = offsets[cue.index + cue[0].length - 1] + 1;
    spacing.lastIndex = endCue;
    spacing.exec(raw);
    add(spacing.lastIndex, raw.length);
    break;
  }
}
const scheme = /\bBearer[ \t]+([A-Za-z0-9._~+/-]{8,}={0,2})/gi;
const inlineValue = /[^\r\n]*/y;
const spacing = /\s*/y; // Same whitespace class as the plain-token boundary below.
const assignment = /[:=]\x60*$/;
const connectionString = /connection[ ._-]?strings?/i;
const headerName = /(?:^|_)(?:cookie|authorization)s?(?:[’']s)?$/i;
const quotes = new Map([['"', '"'], ["'", "'"], ['“', '”'], ['‘', '’']]);

// A value can be one shell word made of several quoted and unquoted pieces.
// Never release a suffix merely because one quote pair closed. Only preserve
// delimiters for a single closed quoted/fenced value with a prose boundary.
function quotedEnd(raw, from, delimiter, literalSingle) {
  const escapes = delimiter !== "'" || !literalSingle;
  for (let at = from; at < raw.length; at++) {
    if (escapes && (raw[at] === '\\' || (raw[at] === '`' && delimiter !== '`'))) {
      // Mixed escape conventions can disagree on whether the quote closes
      // this piece or starts another. Withhold the remainder if uncertain.
      const next = raw[at + 1];
      if (next === '\\' || next === '`') return -1;
      if (next === delimiter && delimiter !== "'" && !proseBoundary.test(raw.slice(at + 2))) return -1;
      at++;
      continue;
    }
    if (raw.startsWith(delimiter, at)) return at;
  }
  return -1;
}
const proseBoundary = /^(?:[.,!?;]*)(?=\s|$)/;
function wordEnd(raw, from, literalSingle) {
  let at = from;
  while (at < raw.length && !/\s/.test(raw[at])) {
    const ch = raw[at];
    if (ch === '$' && /[({\[]/.test(raw[at + 1] ?? '')) return raw.length; // Unbounded expansion.
    if (ch === '\\' || ch === '^') {
      // A quoted continuation may instead be an escaped literal quote.
      if (quotes.has(raw[at + 1]) || raw[at + 1] === '`') return raw.length;
      // An escaped blank/line continuation (including CRLF) is not a break.
      at += raw.startsWith('\r\n', at + 1) ? 3 : 2;
    } else if (ch === '`') {
      // In a joined word this may escape a quote or space in PowerShell.
      // Pairing it with a later backtick could skip a real opening quote.
      return raw.length;
    } else if (quotes.has(ch)) {
      const to = quotedEnd(raw, at + 1, quotes.get(ch), literalSingle);
      if (to < 0) return raw.length;
      at = to + 1;
    } else at++;
  }
  return Math.min(at, raw.length);
}

function valueSpan(raw, cue, literalSingle) {
  let from = cue.index + cue[0].length;
  // Markdown can put the colon inside the label's emphasis.
  const wrap = /^(?:\*{1,3}|_{1,3})/.exec(cue[0])?.[0];
  if (wrap && !cue[0].slice(wrap.length).includes(wrap) && raw.startsWith(wrap, from)) from += wrap.length;
  spacing.lastIndex = from;
  const gap = spacing.exec(raw)[0];
  from += gap.length;
  if (from === raw.length) return [from, from];
  const name = cue.groups.codeName ?? cue.groups.plainName ?? cue.groups.flagName;
  const header = headerName.test(name ?? '');
  const quote = quotes.get(raw[from]);
  const fence = /^(?:`+|~{3,})/.exec(raw.slice(from))?.[0];
  let to = from;
  const emphasis = /^(?:\*{1,3}|_{1,3})(?![\s*_])/.exec(raw.slice(from))?.[0];
  if (emphasis && !header) {
    const mark = emphasis[0];
    const literal = mark === '*' ? '\\*' : '_';
    const close = new RegExp(`(?<![\\s${mark}])${literal}{${emphasis.length}}(?!${literal})`, 'g');
    close.lastIndex = from + emphasis.length;
    if (!close.exec(raw)) return [from, raw.length];
    // Never treat an escaped or joined close as proof that the value ended.
    if (!proseBoundary.test(raw.slice(close.lastIndex)) || /[\\^`"'“‘]/.test(raw.slice(from, close.lastIndex))) return [from, raw.length];
    to = close.lastIndex;
    if (assignment.test(cue[0]) && !connectionString.test(cue[0])) return [from, to];
  } else if (quote || fence) {
    const width = fence?.length ?? 1;
    const start = from + width;
    let close;
    if (fence) {
      const run = new RegExp(`(?<!${fence[0]})${fence}(?!${fence[0]})`, 'g');
      run.lastIndex = start;
      close = run.exec(raw)?.index ?? -1;
    } else close = quotedEnd(raw, start, quote, literalSingle);
    if (close < 0) return [from, raw.length];
    to = close + width;
    // Backtick runs of any width can be PowerShell escapes or literals,
    // not Markdown fences. An apparent closing run may still be in quotes.
    if (fence?.[0] === '`' && (!proseBoundary.test(raw.slice(to)) || /["'“‘]/.test(raw.slice(start, close)) ||
        /\s/.test(raw[to] ?? ''))) return [from, raw.length];
    if (!header && proseBoundary.test(raw.slice(to))) return [start, close, true];
    to = wordEnd(raw, to, literalSingle);
  } else if (!header && assignment.test(cue[0]) && !connectionString.test(cue[0])) {
    to = wordEnd(raw, from, literalSingle);
    const token = raw.slice(from, to);
    // The established plain `value; prose` form retains its note delimiter.
    if (!/[\r\n\u2028\u2029]/.test(gap) && /^[^\S\r\n]+[^\s]/.test(raw.slice(to)) &&
        /(?:^|[^\\])(?:\\\\)*;$/.test(token)) to--;
    return [from, to];
  }
  if (!header && (quote || fence) && assignment.test(cue[0]) && !connectionString.test(cue[0])) return [from, to];
  // Structured headers include folded lines and quoted parameters even
  // when the quote does not start immediately after the header name.
  if (header) {
    for (; to < raw.length; to++) {
      const ch = raw[to];
      if (ch === '\r' || ch === '\n') {
        const next = to + (raw.startsWith('\r\n', to) ? 2 : 1);
        if (!/[ \t]/.test(raw[next] ?? '')) break;
        to = next - 1;
      } else if (quotes.has(ch)) {
        to = quotedEnd(raw, to + 1, quotes.get(ch), literalSingle);
        if (to < 0) return [from, raw.length];
      }
    }
  } else {
    inlineValue.lastIndex = to;
    to += inlineValue.exec(raw)[0].length;
  }
  while (to > from && /[ \t]/.test(raw[to - 1])) to--;
  return [from, to];
}

const emailAtom = "[A-Za-z0-9!#$%&'*+/=?^_`{|}~’+-]";
const email = new RegExp(`(?<!${emailAtom}|[.@])${emailAtom}+(?:\\.${emailAtom}+)*@[A-Za-z0-9-]+(?:\\.[A-Za-z0-9-]+)*\\.[A-Za-z]{2,}(?![\\w@+-]|\\.+[\\w@+-])`, 'g');
const knownToken = /(?<![\w-])(?:eyJ[\w-]{5,}\.[\w-]+\.[\w-]+|(?:gh[pousr]_|github_pat_|glpat-|xox[baprs]-|npm_|sk_(?:live|test)_|rk_(?:live|test)_|sk-)[\w-]{10,}|(?:AKIA|ASIA)[A-Z0-9]{16}|AIza[\w-]{35})(?![\w-])/g;
const opaque = /[A-Za-z0-9_-]{32,}={0,2}/g;
const padded = /(?<![\w/+])[A-Za-z0-9/+]{30,}={1,2}(?![\w=])/g;
const unpadded = /(?<![\\\w/+.-])[A-Za-z0-9/+]{32,}(?![\w/+=-])/g;
const quotedPathRoot = String.raw`(?:[a-z]:[\\/]|\\\\|\/(?!\/))`;
const quotedPaths = [...quotes].map(([open, close]) =>
  new RegExp(String.raw`${open}(${quotedPathRoot}[^${close}\r\n]*)${close}`, 'gi'));
const codePathStart = new RegExp(`^${quotedPathRoot}`, 'i');
const pathStart = /(?<![\p{L}\p{N}_:/\\.<@%~+-])(?:[a-z]:[\\/]|\\\\(?:[?.]\\)?|\/(?!\/))/giu;
const pathBreak = /[\s"'\x60“”‘’<>|]/;
const softPunctuation = /[,!?;:=]/;
const prosePunctuation = /[.,!?;:=]/;
const groupEnd = new Map([['(', ')'], ['[', ']'], ['{', '}']]);
const isClose = (ch) => ch === ')' || ch === ']' || ch === '}';
const isSeparator = (ch) => ch === '/' || ch === '\\';

function inlineBounds(raw) {
  const stack = [], pairs = [], codeSpans = [];
  const ticks = /`+|[\r\n]/g;
  for (let at = 0; at < raw.length; at++) {
    const ch = raw[at], next = raw[at + 1];
    if (ch === '\r' || ch === '\n') stack.length = 0;
    else if (ch === '\\' && (next === '\\' || next === '`' || groupEnd.has(next) || isClose(next))) at++;
    else if (ch === '`') {
      // Brackets inside a matched inline code run cannot own a link close.
      ticks.lastIndex = at;
      const width = ticks.exec(raw)[0].length;
      const from = at + width;
      at = from - 1;
      for (let run; (run = ticks.exec(raw)) && run[0][0] === '`';) {
        if (run[0].length !== width) continue;
        codeSpans.push([from, run.index]);
        at = ticks.lastIndex - 1;
        break;
      }
    } else if (groupEnd.has(ch)) stack.push(at);
    else if (isClose(ch)) {
      const open = stack.pop();
      if (groupEnd.get(raw[open]) === ch) { pairs[open] = at; pairs[at] = open; }
      else {
        // A literal unmatched '(' need not close inside an inline link label.
        // Record only the label close; exteriorClose still checks the destination.
        if (ch === ']' && next === '(' && raw[open] === '(') {
          let i = stack.length - 1;
          while (raw[stack[i]] === '(') i--;
          if (raw[stack[i]] === '[') pairs[at] = stack[i];
        }
        stack.length = 0;
      }
    }
  }
  return { pairs, codeSpans };
}

function exteriorClose(raw, at, from, limit, pairs) {
  if (!(pairs[at] < from)) return false;
  do {
    const next = raw[at + 1];
    // Inline/reference links need both an exterior label opener and a
    // bounded destination/reference. `](` by itself proves neither.
    if (raw[at] === ']' && (next === '(' || next === '[')) return pairs[at + 1] > at + 1;
    at++;
  } while (isClose(raw[at]) && pairs[at] < from);
  while (at < limit && prosePunctuation.test(raw[at])) at++;
  return at === limit || pathBreak.test(raw[at]);
}

function scanPath(raw, from, start, limit, pairs) {
  const quoted = pairs === null;
  let windows = !quoted && raw[from] !== '/';
  const groups = [];
  let end = start, leaf = start, ambiguous = -1, malformed = false;
  let groupSpace = -1, dirSpace = -1, beforeDirSpace;
  for (; end < limit; end++) {
    const ch = raw[end];
    if (!quoted && pathBreak.test(ch)) {
      if (ch !== ' ' && ch !== '\t') break;
      if (groups.length) {
        if (groupSpace < 0) groupSpace = end;
      } else if (windows && !softPunctuation.test(raw[end - 1])) {
        // Spaces are provisional until a backslash confirms a directory.
        // Whitespace after punctuation is a prose break, not a directory cue.
        if (dirSpace < 0) { dirSpace = end; beforeDirSpace = malformed; }
      } else break;
      continue;
    }
    if (isSeparator(ch)) {
      if (dirSpace >= 0 && !groups.length && (ch === '/' || /[ \t]/.test(raw[end - 1]))) break;
      dirSpace = -1;
      if (ch === '/') windows = false;
      leaf = end + 1;
      ambiguous = -1;
      if (groups.length) { malformed = true; groupSpace = -1; }
    } else if (ch === '(' || (!quoted && groupEnd.has(ch))) {
      groups.push(groupEnd.get(ch));
    } else if (ch === ')' || (!quoted && isClose(ch))) {
      if (!groups.length && !quoted && exteriorClose(raw, end, from, limit, pairs)) break;
      if (groups.pop() !== ch || groupSpace >= 0) malformed = true;
      groupSpace = -1;
    } else if (!quoted && softPunctuation.test(ch)) {
      // Retain attached punctuation while finding the candidate's full end.
      // It may belong to a directory, but not an unquoted terminal name.
      if (groups.length) {
        if (ch !== ',' && ch !== ':') malformed = true;
      } else {
        if (ch === ':' && dirSpace >= 0) break;
        if (ambiguous < 0) ambiguous = end;
      }
    }
  }
  if (dirSpace >= 0) return { end: dirSpace, leaf, ambiguous, complete: !beforeDirSpace, canTrim: true };
  // Unconfirmed words after an unclosed group's whitespace are not part of
  // the path. A later separator would have confirmed the continuation.
  return { end: groupSpace < 0 ? end : groupSpace, leaf, ambiguous,
    complete: !malformed && !groups.length, canTrim: !quoted && !groups.length };
}

const sensitivePart = /(?:^|[^a-z0-9])(?:envs?|passwd|passwords?|passphrases?|passcodes?|passkeys?|secrets?|creds?|credentials?|tokens?|keys?|o?auths?|private|sessions?|cookies?|configs?|settings?|certs?|certificates?|wallets?|vaults?|backups?|access|ssh|mnemonics?|bip39|totps?|otps?|2fa|keystores?|seeds?|recovery|logins?|identit(?:y|ies))(?=$|[^a-z0-9])|\.(?:pem|pfx|p12)$/i;
const sensitiveCompound = /(?:seed(?:phrase|word|backup)|recovery(?:phrase|code|word|seed)|mnemonic|passwd|password|passphrase|passcode|passkey|credential|(?:private|api|secret|access)key|(?:access|refresh|session|bearer)token|(?:api|app|login|auth|user|account|client|device|service|webhook)(?:creds?|token|secret)|(?:private|secret)(?:data|file|material|note)|connectionstring|wallet|keystore|id(?:rsa|ed25519))/i;
// Check separated and camel/acronym words, then collapsed credential families
// regardless of case or spelling separators. Unclear names err toward masking.
export const sensitivePathPart = (name) => sensitivePart.test(name) ||
  sensitivePart.test(name.replace(/([A-Z])([A-Z][a-z])/g, '$1 $2').replace(/([a-z0-9])([A-Z])/g, '$1 $2')) ||
  sensitiveCompound.test(name.replace(/[^a-z0-9]/gi, ''));
function screenedPath(raw, from, { end, leaf, ambiguous, complete, canTrim }, preservePaths) {
  let to = end;
  // Peel only a trailing prose run after the candidate is bounded. A dot-only
  // component is itself path syntax and must not be left on display.
  if (canTrim) {
    const dots = /^\.+(?=[,!?;:=]*$)/.exec(raw.slice(leaf, end));
    if (dots) to = leaf + dots[0].length;
    else while (to > leaf && prosePunctuation.test(raw[to - 1])) to--;
  }
  const name = raw.slice(leaf, to);
  const full = raw.slice(from,to);
  // A trailing separator leaves no basename. In message text only, allow a
  // complete directory with a real component beyond its root.
  const directory = preservePaths && to === leaf && !/^\\\\[?.]\\/.test(full) &&
    full.replace(codePathStart, '').split(/[\\/]/).some(part => /[^.]/.test(part));
  const safe = complete && (ambiguous < 0 || ambiguous >= to) && (directory ||
    (name && !/^[.]+$|^[a-z]:$/i.test(name) && !sensitivePathPart(name)));
  const replacement = !safe ? REDACTED : !preservePaths ? name :
    full.split(/[\\/]/).some(sensitivePathPart) ? REDACTED : full;
  return { from, to, replacement };
}

function pathSpans(raw, preservePaths) {
  const paths = [];
  for (const pattern of quotedPaths) {
    for (const m of raw.matchAll(pattern)) {
      const from = m.index + 1;
      paths.push(screenedPath(raw, from, scanPath(raw, from, from, from + m[1].length, null), preservePaths));
    }
  }
  // A shorter or longer interior run is path content, not a closing delimiter.
  const { pairs, codeSpans } = inlineBounds(raw);
  for (const [from, to] of codeSpans) {
    if (codePathStart.test(raw.slice(from, to))) {
      paths.push(screenedPath(raw, from, scanPath(raw, from, from, to, null), preservePaths));
    }
  }
  const quoted = paths.slice();
  for (let m; (m = pathStart.exec(raw));) {
    const { index } = m;
    if (quoted.some(({ from, to }) => from <= index && index < to)) continue;
    const start = pathStart.lastIndex;
    const candidate = scanPath(raw, index, start, raw.length, pairs);
    pathStart.lastIndex = candidate.end;
    if (m[0] === '/' && candidate.end === start) continue;
    paths.push(screenedPath(raw, index, candidate, preservePaths));
  }
  return paths;
}

function isUnpaddedBlob(raw, match, from, paths) {
  if (!/[+/]/.test(match)) return false; // Alphanumeric runs are screened by opaque.
  if (match.startsWith('//') && raw[from - 1] === ':') return false; // URL separator.
  const to = from + match.length;
  // Path syntax outside the run (e.g. a file extension) can distinguish a
  // directory chain from Base64. A mere leading slash cannot, and a long
  // candidate component is still screened even inside a path.
  return !match.includes('/') || /[A-Za-z0-9+]{32}/.test(match) ||
    !paths.some((p) => p.from <= from && to <= p.to && (p.from < from || to < p.to));
}

// Keep an unfinished token private. Recognize common prose formatting, not
// arbitrary syntax: code, paths and an uncertain credential cue stop a draft.
const riskyWord = new RegExp(`^(?:${assigned}|pass|api|access|refresh|session|auth|client|webhook|recovery|seed|private|user|connection|key)${suffix}$`, 'i');
const draftMark = /(?:#{1,6}|[-*+]|[0-9]{1,2}[.)])[ \t]+/y;
// Keep the same short alphabetic/number boundary. A hyphenated word must
// still fit that bound and cannot start a known hyphen-token family.
const draftWord = /(?:\*{1,3}|__?)?“?([A-Za-z]+(?:-[A-Za-z]+)*(?:['’][A-Za-z]{1,8})?|[0-9]{1,2}|[–—])[.),!?;:…]*”?(?:\*{1,3}|__?)?[.,!?;:…”]*([ \t\r\n]+)/y;
const compoundTokenHead = /^(?:sk|glpat|xox[baprs])-/i;
export function redactDraft(raw, options) {
  const screened = redact(raw, options); // Screen the whole cumulative snapshot, including the unfinished tail.
  if (!screened) return null;
  let unchanged = 0;
  while (unchanged < raw.length && raw[unchanged] === screened[unchanged]) unchanged++;
  const lead = /^[ \t\r\n]*/.exec(raw)[0];
  let at = lead.length, end = at, lineStart = true, prose = false;
  while (at < unchanged) {
    if (lineStart) {
      draftMark.lastIndex = at;
      if (draftMark.exec(raw)) at = draftMark.lastIndex;
    }
    draftWord.lastIndex = at;
    const match = draftWord.exec(raw);
    if (!match) break;
    const [, word, gap] = match;
    // Formatting is never part of the cue test. Stop at the first ambiguity;
    // skipping it would let a later word escape a split label or value.
    if (word.length > 24 || compoundTokenHead.test(word) || word.split('-').some(part => riskyWord.test(part))) break;
    const to = draftWord.lastIndex;
    if (to - gap.length > unchanged) break;
    prose ||= /[A-Za-z]/.test(word);
    lineStart = /[\r\n]/.test(gap);
    at = to;
    end = to - gap.length;
  }
  return prose ? raw.slice(0, end) : null;
}

const phoneString=s=>typeof s==='string'&&s.length>0&&s.length<=32768&&new TextEncoder().encode(s).length<=32768;
export const screenPhone=raw=>screen(raw,{},phoneString);
export function redact(raw,options){return screen(raw,options,displayText);}
function screen(raw, { withholdRepeats = false, preservePaths = false } = {},valid) {
  if (!valid(raw)) return null;
  const paths = pathSpans(raw,preservePaths);
  const secrets = [];
  const add = (from, to) => { if (to > from) secrets.push({ from, to, replacement: REDACTED }); };
  for (const m of raw.matchAll(keyBlock)) {
    const end = new RegExp(`-----END ${m[1]}-----`, 'gi');
    end.lastIndex = m.index + m[0].length;
    const close = end.exec(raw);
    add(m.index, close ? end.lastIndex : raw.length);
  }
  const ambiguousSingle = /[\\`]'/.test(raw);
  let quotedTo = 0;
  for (const m of raw.matchAll(label)) {
    // An overlapping cue can govern text past a masked token. Only a proven
    // quoted boundary can confine a wholly interior cue: don't reinterpret
    // the enclosing quote as a new opener and consume the following prose.
    const source = m.index + m[0].length <= quotedTo ? raw.slice(0, quotedTo) : raw;
    let [from, to, closed] = valueSpan(source, m, false);
    if (ambiguousSingle) {
      // Shell single quotes can end after a literal backslash/backtick,
      // unlike escape-aware prose. Neither reading may release the other's
      // quoted or attached fragments, even if the other reading is unclosed.
      const [start, end, alsoClosed] = valueSpan(source, m, true);
      closed = closed && alsoClosed && from === start && to === end;
      from = Math.min(from, start);
      to = Math.max(to, end);
    }
    if (closed) quotedTo = Math.max(quotedTo, to);
    add(from, to);
  }
  screenSplitLabels(raw, add);
  for (const m of raw.matchAll(scheme)) {
    if (/[\d_~+/-]/.test(m[1]) || m[1].length >= 24) add(m.index + m[0].length - m[1].length, m.index + m[0].length);
  }
  for (const pattern of [email, knownToken, padded, opaque, unpadded]) {
    for (const { 0: match, index } of raw.matchAll(pattern)) {
      if (pattern === unpadded && !isUnpaddedBlob(raw, match, index, paths)) continue;
      if (pattern !== opaque || (/^[\da-f]{32,}$/i.test(match) && /[a-f]/i.test(match)) ||
          (/[a-z]/i.test(match) && (/\d/.test(match) || match.length >= 48 || /[a-z].*[A-Z]|[A-Z].*[a-z]/.test(match)))) {
        add(index, index + match.length);
      }
    }
  }
  const spans = [...paths, ...secrets].sort((a, b) => a.from - b.from);
  let result = '', from = 0;
  for (let i = 0; i < spans.length; i++) {
    const span = spans[i];
    let { to, replacement } = span;
    // Mask the entire overlapping cluster: secrets beat basename substitution
    // and conflicting path ranges cannot expose pieces of each other.
    while (spans[i + 1]?.from < to) {
      to = Math.max(to, spans[++i].to);
      replacement = REDACTED;
    }
    result += raw.slice(from, span.from) + replacement;
    from = to;
  }
  result += raw.slice(from);
  // Tool diagnostics may repeat a masked value where no cue remains. Test
  // original ranges only in memory, before exporting or clipping the field.
  if (withholdRepeats && secrets.some(({ from, to }) => {
    const value = raw.slice(from, to).trim().replace(/^["'`“‘]+|["'`”’]+$/g, '');
    return value && result.includes(value);
  })) return REDACTED;
  return valid(result) ? result : null;
}

// Owner shell only: match known formats and named values, never guess from a
// path, filename, checksum, shell syntax or the use of a particular program.
const ownerName=String.raw`(?:[a-z0-9]+[_-])*(?:${core}|secret|token|cookie|authorization|set-cookie|x-api-key|accesskey|apikey)`;
const ownerAssignment=new RegExp(String.raw`(?<![\w/\\.$%{}-])(?:--?)?["']?(?<name>${ownerName})["']?(?:[ \t]*[=:][ \t]*|(?<=-[\w-]{1,100})[ \t]+)`, 'gi');
const ownerVariable=/^(?:\$(?:env:)?[\w]+|\$\{[\w]+\}|%[\w]+%|process\.env\.\w+)$/i;
const ownerUri=/\b[a-z][a-z\d+.-]*:\/\/[^\s/:@'"<>]+:([^\s/@'"<>]+)@/dgi;
const ownerQuery=/[?&](?:key|sig|signature|token|access_token|api_key|password|code)=([^\s&#'"<>]+)/dgi;
const knownKeyFileRow=/(?:^|[\s"'`=;|&<>])(?:\\[^\r\n]|[^:\s\\"'`=;|&<>])+:(?:[0-9]{1,5}|\*):(?:\\[^\r\n]|[^:\s\\])*:(?:\\[^\r\n]|[^:\s\\])*:([^\r\n'"`|;<>]+)/dg;
const shortAuth=/\b(curl|wget|mysql)(?:\.exe)?(?=[ \t])[^\r\n;|]*?[ \t](-u|--user|-p)(?:[ \t]+|=|(?<=-p))/dgi;
function quotedValueEnd(raw,from,quote){
  let at=from;
  while(at<raw.length && raw[at]!==quote){if(raw[at]==='\\'&&quote==='"')at++;at++;}
  return Math.min(at,raw.length);
}
const plainValue=/^(?:\$\{[\w]+\}|(?:\\[^\r\n]|[^\s"'`;,|&<>)}\]])+)/;

function credentialRanges(raw,command){
  const ranges=[];
  const add=(from,to,repeat=true)=>{if(to>from && !(command && ownerVariable.test(raw.slice(from,to))))ranges.push({from,to,repeat});};
  for(const pattern of [ownerUri,ownerQuery,knownKeyFileRow])for(const m of raw.matchAll(pattern))add(...m.indices[1]);
  for(const m of raw.matchAll(knownToken))add(m.index,m.index+m[0].length);
  for(const m of raw.matchAll(keyBlock)){
    const body=m.index+m[0].length;
    const end=new RegExp(`-----END ${m[1]}-----`,'gi');end.lastIndex=body;
    let from=body,to=end.exec(raw)?.index??raw.length;
    while(from<to&&/\s/.test(raw[from]))from++;
    while(to>from&&/\s/.test(raw[to-1]))to--;
    add(from,to,false);
  }
  for(const m of raw.matchAll(ownerAssignment)){
    let from=m.index+m[0].length;
    if(command && raw[m.index-1]==='$')continue;
    // Quoted values can contain spaces and JSON/shell delimiters. Otherwise
    // preserve adjacent syntax rather than treating the rest as a value.
    const quote=/^["']/.exec(raw.slice(from))?.[0];
    const header=/^(?:(?:proxy-)?authorization|cookie|set-cookie)$/i.test(m.groups.name);
    const outer=header&&command&&!quote&&/^["']$/.test(raw[m.index])?raw[m.index]:null;
    let to;
    if(quote){
      from++;
      to=quotedValueEnd(raw,from,quote);
    }else if(outer){
      to=quotedValueEnd(raw,from,outer);
    }else if(header){
      to=from+((command?/^[^\r\n"'`;|&<>]*/:/^[^\r\n]*/).exec(raw.slice(from))?.[0].trimEnd().length??0);
    }else{
      to=from+(plainValue.exec(raw.slice(from))?.[0].length??0);
    }
    if(/^(?:proxy-)?authorization$/i.test(m.groups.name)){
      const value=raw.slice(from,to);
      const scheme=/^(?:Basic|Bearer|Token|Digest|Negotiate)[ \t]+/i.exec(value)?.[0];
      if(scheme)from+=scheme.length;
    }
    add(from,to);
    // A shell word can join unquoted/quoted pieces. Keep its delimiters
    // visible but never release an adjacent literal piece of a known value.
    if(command && !header){
      let next=to+(quote&&raw[to]===quote?1:0);
      while(next<raw.length){
        const q=raw[next];
        if(q==='"'||q==="'"){
          const end=quotedValueEnd(raw,next+1,q);
          add(next+1,end);next=end+1;
        }else{
          const m=plainValue.exec(raw.slice(next));
          if(!m)break;
          add(next,next+m[0].length);next+=m[0].length;
        }
      }
    }
    // Obsolete folded headers also have a credential value on following lines.
    if(header && !command && !quote){
      const folded=/^(?:\r?\n[ \t]+[^\r\n]+)+/.exec(raw.slice(to))?.[0];
      if(folded){
        const lines=/\r?\n[ \t]+([^\r\n]+)/dg;
        for(const line of folded.matchAll(lines))add(to+line.indices[1][0],to+line.indices[1][1]);
      }
    }
  }
  if(command)for(const m of raw.matchAll(shortAuth)){
    const mysql=m[1].toLowerCase()==='mysql', password=m[2].toLowerCase()==='-p';
    if(mysql!==password)continue;
    const start=m.index+m[0].length, q=raw[start];
    const quoted=q==='"'||q==="'", from=start+Number(quoted);
    const to=quoted?quotedValueEnd(raw,from,q):from+(plainValue.exec(raw.slice(from))?.[0].length??0);
    const colon=raw.slice(from,to).indexOf(':');
    if(password)add(from,to);
    else if(colon>=0)add(from+colon+1,to);
  }
  // Standalone bearer tokens with the same established signal as chat
  // redaction; Authorization fields above don't need entropy to be masked.
  for(const m of raw.matchAll(scheme))if(/[\d_~+/-]/.test(m[1])||m[1].length>=24){
    const to=m.index+m[0].length; add(to-m[1].length,to);
  }
  return ranges;
}

// Across tool events keep only keyed exact-value fingerprints. A four-unit
// prefix selects candidate lengths; the full HMAC confirms the exact value.
function fileCredentialRanges(raw, ranges){
  const add=(from,to)=>{if(to>from)ranges.push({from,to,repeat:true});};
  // JSON stores: lexical scalar values only, keeping the keys/shape. Also
  // handles a partial result or a diff line without parsing trusted JSON.
  const json=/(?:"(?:[^"\\\r\n]|\\.)*"[ \t]*:)[ \t]*("(?:[^"\\\r\n]|\\.)*"|-?\d+(?:\.\d+)?(?:e[+-]?\d+)?|true|false|null)/dgi;
  const scalar=/(?:"(?:[^"\\\r\n]|\\.)*"|-?\d+(?:\.\d+)?(?:e[+-]?\d+)?|true|false|null)/dgi;
  for(const m of raw.matchAll(/[^\r\n]+/g)){
    const marker=/^[+\- ][ \t]*\d+[ \t]/.exec(m[0])?.[0]??'';
    const index=m.index+marker.length,line=m[0].slice(marker.length);
    const trimmed=line.trim();
    if(!trimmed||/^\s*#/.test(line)||/^\s*-----\s*(?:BEGIN|END)\b/.test(line))continue;
    if(/^\s*(?:diff --git |index |@@ |\+\+\+ |--- )/.test(line))continue;
    const assignment=/^[+\- ]?[ \t]*(?:export[ \t]+)?[\w./:@-]+[ \t]*=[ \t]*/.exec(line);
    if(assignment){
      let at=assignment[0].length;const q=line[at];
      if(q==='"'||q==="'"){
        const from=index+at+1,to=quotedValueEnd(raw,from,q);
        add(from,to);
        // Trailing shell-word text is still part of the value; retain a
        // real trailing dotenv comment, not a literal # in the value.
        if(to<index+line.length){
          const rest=raw.slice(to+1,index+line.length);
          const value=rest.split(/[ \t]+#/)[0].trimEnd();
          if(!/^\s*(?:#|$)/.test(value))add(to+1,to+1+value.length);
        }
      }else{
        const value=line.slice(at).split(/[ \t]+#/)[0].trimEnd();
        if(!value.startsWith('#'))add(index+at,index+at+value.length);
      }
      continue;
    }
    const values=[...line.matchAll(json)];
    const precise=ranges.some(r=>r.from>=index && r.from<index+line.length);
    if(values.length||/^\s*[+\- ]?[\s{}\[\],]+$/.test(line)||/^\s*[+\- ]?[{[]/.test(line)||/^\s*[+\- ]?"/.test(line)){
      for(const v of line.matchAll(scalar)){
        if(line[v.indices[0][1]] && /^\s*:/.test(line.slice(v.indices[0][1])))continue;
        const [start,end]=v.indices[0], trim=Number(v[0].startsWith('"'));
        add(index+start+trim,index+end-trim);
      }
      continue;
    }
    if(!precise){
      // No known structure: the visible line itself is an opaque secret
      // value. Preserve indentation/newlines, not the unknown value.
      const at=line.indexOf(trimmed);add(index+at,index+at+trimmed.length);
    }
  }
}
export function redactOwnerShell(raw,{command=false,secretFile=false,remember=false,prior=[],digest}){
  const ranges=credentialRanges(raw,command);
  if(secretFile)fileCredentialRanges(raw,ranges);
  const matches=new Set(), values=new Set();
  for(const {from,to,repeat} of ranges)if(repeat){
    const value=raw.slice(from,to);
    if(value!==REDACTED)values.add(value);
  }
  const exactRepeat=(at,length)=>{
    // A dotenv variable or structured key is a label, not a repeated value.
    if(/^["']?[ \t]*[=:]/.test(raw.slice(at+length,at+length+18))&&
      /(?:^|[\s"'{,|;])$/.test(raw.slice(Math.max(0,at-1),at)))return false;
    return length>3||(!/[\w]/.test(raw[at-1]??'')&&!/[\w]/.test(raw[at+length]??''));
  };
  for(const value of values){
    // Findings in the same field need no cryptographic work at all.
    for(let at=raw.indexOf(value);at>=0;at=raw.indexOf(value,at+1))if(exactRepeat(at,value.length))
      ranges.push({from:at,to:at+value.length});
    if(command||remember){
      const width=Math.min(value.length,4);
      matches.add(JSON.stringify([width,digest(value.slice(0,width)),value.length,digest(value)]));
    }
  }
  const route=new Map();
  for(const row of prior){
    const [width,prefix,length,full]=JSON.parse(row);
    if(!route.has(width))route.set(width,new Map());
    const keys=route.get(width);
    if(!keys.has(prefix))keys.set(prefix,new Map());
    const lengths=keys.get(prefix);
    if(!lengths.has(length))lengths.set(length,new Set());
    lengths.get(length).add(full);
  }
  for(const [width,keys] of route)for(let at=0;at<=raw.length-width;at++){
    const lengths=keys.get(digest(raw.slice(at,at+width)));
    if(!lengths)continue;
    for(const [length,full] of lengths)if(at+length<=raw.length && exactRepeat(at,length) && full.has(digest(raw.slice(at,at+length))))
      ranges.push({from:at,to:at+length});
  }
  ranges.sort((a,b)=>a.from-b.from);
  const text=[];let at=0;
  for(let i=0;i<ranges.length;i++){
    let {from,to}=ranges[i];
    while(ranges[i+1]?.from<to)to=Math.max(to,ranges[++i].to);
    text.push(raw.slice(at,from),REDACTED);
    at=to;
  }
  text.push(raw.slice(at));
  return {text:text.join(''),fingerprints:[...matches]};
}
