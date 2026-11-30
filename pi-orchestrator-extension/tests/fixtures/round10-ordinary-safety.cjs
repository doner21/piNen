'use strict';
// Scoped test capabilities. Nothing here changes a global builtin or production bytes.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');
const { EventEmitter } = require('node:events');
const ROOT = path.resolve(__dirname, '../..');
const deny = name => () => { throw Error(`ORDINARY_CAPABILITY_DENIED:${name}`); };

function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

class ManualClock {
  now = 0;
  #sequence = 0;
  #jobs = new Map();
  schedules = [];
  setTimeout = (callback, delay = 0, ...args) => this.#add(callback, delay, false, args);
  setInterval = (callback, delay = 0, ...args) => this.#add(callback, delay, true, args);
  clearTimeout = token => { this.#jobs.delete(token?.id); };
  clearInterval = this.clearTimeout;
  #add(callback, delay, repeat, args) {
    if (!Number.isFinite(delay) || delay < 0 || repeat && delay === 0) throw Error('LOGICAL_DELAY_INVALID');
    const token = { id: ++this.#sequence, unref() { return this; }, ref() { return this; } };
    this.#jobs.set(token.id, { token, callback, at: this.now + delay, delay, repeat, args });
    this.schedules.push({ id: token.id, delay, repeat });
    return token;
  }
  advance(amount) {
    if (!Number.isFinite(amount) || amount < 0) throw Error('LOGICAL_ADVANCE_INVALID');
    const until = this.now + amount;
    let iterations = 0;
    for (;;) {
      const next = [...this.#jobs.values()].filter(job => job.at <= until).sort((a, b) => a.at - b.at || a.token.id - b.token.id)[0];
      if (!next) break;
      if (++iterations > 10000) throw Error('LOGICAL_CLOCK_NONQUIESCENT');
      this.now = next.at;
      if (next.repeat) next.at += next.delay;
      else this.#jobs.delete(next.token.id);
      next.callback(...next.args);
    }
    this.now = until;
  }
  get pending() { return this.#jobs.size; }
  get nextDue() { return Math.min(...[...this.#jobs.values()].map(job => job.at)); }
  globals() {
    const clock = this;
    class LogicalDate extends Date {
      constructor(...args) { super(...(args.length ? args : [clock.now])); }
      static now() { return clock.now; }
    }
    return { Date: LogicalDate, performance: { now: () => clock.now, timeOrigin: performance.timeOrigin }, setTimeout: this.setTimeout,
      setInterval: this.setInterval, clearTimeout: this.clearTimeout, clearInterval: this.clearInterval };
  }
}

// Transpile unchanged TS modules, resolving local imports into this scope only.
// Every process/clock boundary is denied unless this test supplies it explicitly.
function scopedLoader({ mocks = {}, globals = {}, dependencies = [], process: processOverride = {} } = {}) {
  const ts = require('typescript');
  const cache = new Map();
  const childProcess = Object.fromEntries(['spawn', 'spawnSync', 'fork', 'exec', 'execFile', 'execSync', 'execFileSync'].map(name => [name, deny(name)]));
  const scopedProcess = { env: { ...process.env }, pid: 71001, platform: 'win32', execPath: process.execPath,
    cwd: () => ROOT, kill: deny('signal'), exit: deny('exit'), ...processOverride };
  const context = vm.createContext({ Buffer, URL, TextDecoder, TextEncoder, AbortController, AbortSignal,
    console, queueMicrotask, setTimeout: deny('timer'), setInterval: deny('interval'), clearTimeout() {}, clearInterval() {},
    process: scopedProcess, ...globals });
  function load(file) {
    file = path.resolve(file);
    if (cache.has(file)) return cache.get(file).exports;
    const relative = path.relative(ROOT, file);
    if (relative.startsWith('..') || path.isAbsolute(relative)) throw Error('SCOPED_SOURCE_ESCAPE');
    const mod = { exports: {} };
    cache.set(file, mod);
    const native = createRequire(file);
    function localRequire(name) {
      if (Object.hasOwn(mocks, name)) return mocks[name];
      if (name === 'node:child_process' || name === 'child_process') return childProcess;
      if (name === 'node:process' || name === 'process') return scopedProcess;
      if (['node:timers', 'timers', 'node:timers/promises', 'timers/promises'].includes(name)) throw Error('ORDINARY_CAPABILITY_DENIED:' + name);
      if (['node:net', 'net', 'node:http', 'http', 'node:https', 'https', 'node:worker_threads', 'worker_threads'].includes(name)) return new Proxy({}, { get: (_, key) => deny(name + ':' + String(key)) });
      if (name.startsWith('.')) {
        const target = path.resolve(path.dirname(file), name);
        const resolved = [target, target + '.ts', target + '.cjs', path.join(target, 'index.ts')].find(p => fs.existsSync(p) && fs.statSync(p).isFile());
        if (!resolved) throw Error(`SCOPED_IMPORT_MISSING:${name}`);
        return load(resolved);
      }
      if (!name.startsWith('node:')) {
        if (!dependencies.includes(name)) throw Error(`SCOPED_DEPENDENCY_REQUIRED:${name}`);
        // Respect the already-installed physical SDK runtime hook and its ESM
        // entry aliases, exactly as existing legacy jiti imports do.
        return require('jiti').createJiti(file, { interopDefault: false, fsCache: false })(name);
      }
      return native(name);
    }
    const text = fs.readFileSync(file, 'utf8');
    const source = text.replace(/import\.meta\.url/g, JSON.stringify(require('node:url').pathToFileURL(file).href));
    const code = file.endsWith('.ts') ? ts.transpileModule(source, { compilerOptions: {
      target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, esModuleInterop: true,
    }, fileName: file }).outputText : source;
    // Compile in this realm so strict structural assertions retain ordinary
    // object prototypes. Capabilities are lexical arguments, not global patches.
    const names = Object.keys(context);
    const factory = vm.compileFunction(code, ['require', 'module', 'exports', '__filename', '__dirname', 'globalThis', ...names], { filename: file });
    factory(localRequire, mod, mod.exports, file, path.dirname(file), context, ...names.map(name => context[name]));
    return mod.exports;
  }
  return { load, context, process: scopedProcess };
}

// A process model is never actual-process ownership evidence. IDs are local keys.
class ProcessModel {
  #next = 72000;
  members = new Map();
  operations = [];
  create(parentPid) {
    const child = new EventEmitter();
    child.pid = ++this.#next;
    child.exitCode = null;
    child.signalCode = null;
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    child.stdin = new EventEmitter();
    child.unref = () => child;
    child.kill = deny('unconfigured simulated kill');
    const member = { child, parentPid, alive: true, startedAt: new Date(child.pid * 1000).toISOString() };
    this.members.set(child.pid, member);
    return child;
  }
  inspect = pid => {
    const member = this.members.get(pid);
    return { pid, alive: member?.alive ?? false, ...(member?.alive ? { startedAt: member.startedAt } : {}) };
  };
  end(pid, code = 0) {
    const member = this.members.get(pid);
    if (!member?.alive) return;
    member.alive = false;
    member.child.exitCode = code;
    member.child.stdout.emit('end');
    member.child.stderr.emit('end');
    member.child.emit('exit', code, null);
    member.child.emit('close', code, null);
  }
  terminateTree(pid) {
    const ids = new Set([pid]);
    for (let n = 0; n < this.members.size; n++) for (const [id, member] of this.members) if (ids.has(member.parentPid)) ids.add(id);
    this.operations.push({ operation: 'simulated-tree-termination', pid, members: [...ids] });
    for (const id of [...ids].reverse()) this.end(id);
  }
  assertSettled() {
    if ([...this.members.values()].some(member => member.alive)) throw Error('SIMULATED_TREE_SURVIVOR');
  }
}

function privateSettings(directory, extra = {}) {
  fs.mkdirSync(directory, { recursive: true });
  const file = path.join(directory, 'settings.json');
  const settings = { defaultProjectTrust: 'never', compaction: { enabled: false }, cacheWarming: 'off', ...extra,
    retry: { enabled: false, maxRetries: 0, provider: { maxRetries: 0 } } };
  fs.writeFileSync(file, JSON.stringify(settings), { flag: 'wx', mode: 0o600 });
  return fs.readFileSync(file);
}

// Install before importing any focused tests (including their RED branches).
function denyRealCapabilities() {
  const cp = require('node:child_process');
  for (const key of ['spawn', 'spawnSync', 'fork', 'exec', 'execSync', 'execFile', 'execFileSync']) cp[key] = deny('real process:' + key);
  for (const key of ['kill', 'exit', 'abort', 'reallyExit', '_kill']) process[key] = deny('real control:' + key);
  const timers = require('node:timers'), promises = require('node:timers/promises');
  for (const key of ['setTimeout', 'setInterval', 'setImmediate']) { global[key] = deny('real clock:' + key); timers[key] = global[key]; promises[key] = global[key]; }
  for (const key of ['wait', 'yield']) promises.scheduler[key] = deny('real scheduler:' + key);
  AbortSignal.timeout = deny('real abort deadline');
  const workers = require('node:worker_threads'); workers.Worker = deny('real worker');
  for (const id of ['node:net', 'node:http', 'node:https', 'node:http2', 'node:tls', 'node:dgram']) {
    const api = require(id); for (const key of ['connect', 'createConnection', 'createServer', 'request', 'get', 'createSocket']) if (typeof api[key] === 'function') api[key] = deny('real network:' + id + ':' + key);
  }
  global.fetch = deny('real fetch');
  require('node:module').syncBuiltinESMExports();
}
// A deliberately small lexical admission recognizer, not a JavaScript sandbox.
// Resolve declarations, never names/import-presence. No fixture call is executed.
function fixtureAdmission(ts, ast) {
  const host = { getSourceFile: file => file === ast.fileName ? ast : undefined, writeFile() {},
    getDefaultLibFileName: () => '', getCurrentDirectory: () => '', getDirectories: () => [],
    fileExists: file => file === ast.fileName, readFile: () => undefined,
    getCanonicalFileName: file => file, useCaseSensitiveFileNames: () => true, getNewLine: () => '\n' };
  const checker = ts.createProgram([ast.fileName], { allowJs: true, noResolve: true, noLib: true }, host).getTypeChecker();
  const symbol = node => node && checker.getSymbolAtLocation(node);
  const assignments = new Map(), mutations = new Set(), nodes = [];
  const rootSymbol = node => {
    if (!node) return;
    while (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) node = node.expression;
    return ts.isIdentifier(node) ? symbol(node) : undefined;
  };
  function scan(node) {
    nodes.push(node);
    if (ts.isBinaryExpression(node) && node.operatorToken.kind >= ts.SyntaxKind.FirstAssignment && node.operatorToken.kind <= ts.SyntaxKind.LastAssignment) {
      if (ts.isIdentifier(node.left)) {
        const key = symbol(node.left);
        if (!assignments.has(key)) assignments.set(key, []);
        assignments.get(key).push(node.operatorToken.kind === ts.SyntaxKind.EqualsToken ? node.right : undefined);
      } else mutations.add(rootSymbol(node.left));
    }
    if ((ts.isPrefixUnaryExpression(node) || ts.isPostfixUnaryExpression(node)) && [ts.SyntaxKind.PlusPlusToken, ts.SyntaxKind.MinusMinusToken].includes(node.operator)) mutations.add(rootSymbol(node.operand));
    ts.forEachChild(node, scan);
  }
  scan(ast);
  // Mutation through a local alias is mutation of the same fixture object.
  for (let pass = 0; pass < nodes.length; pass++) {
    const size = mutations.size;
    for (const node of nodes) {
      if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && mutations.has(symbol(node.name)) && node.initializer)
        mutations.add(rootSymbol(node.initializer));
      if (ts.isCallExpression(node) && /^Object\.(?:assign|defineProperty|defineProperties|setPrototypeOf)$/.test(node.expression.getText(ast)) && node.arguments[0])
        mutations.add(rootSymbol(node.arguments[0]));
    }
    if (mutations.size === size) break;
  }
  const visiting = new Set();
  function member(base, name) {
    if (base === 'integration-module' && name === 'createIntegrationBoundary') return 'integration-factory';
    if (base === 'git-module' && name === 'GitBoundary') return 'git-constructor';
    if (base === 'integration' && name === 'git') return 'git';
    if (base === 'integration' && ['spawnSync', 'load', 'register'].includes(name)) return 'integration-' + name;
    if (base === 'git' && name === 'run') return 'git-run';
    if (base === 'assert' && name === 'equal') return 'assert-equal';
    if (base === 'path' && name === 'join') return 'path-join';
    if (base && typeof base === 'object' && base.properties) return base.properties.get(name);
  }
  function value(node) {
    if (!node) return;
    if (ts.isParenthesizedExpression(node)) return value(node.expression);
    if (ts.isIdentifier(node)) {
      const key = symbol(node);
      if (!key || visiting.has(key) || mutations.has(key)) return;
      visiting.add(key);
      const declarations = key.declarations || [];
      let result;
      if (declarations.length === 1) {
        const declaration = declarations[0], writes = assignments.get(key) || [];
        if (ts.isFunctionDeclaration(declaration) && !writes.length) result = { fn: declaration };
        if (ts.isVariableDeclaration(declaration)) {
          const sources = [declaration.initializer, ...writes].filter(Boolean);
          if (sources.length === 1 && writes.every(Boolean)) result = value(sources[0]);
        }
        if (ts.isBindingElement(declaration) && !writes.length && ts.isObjectBindingPattern(declaration.parent)) {
          result = member(value(declaration.parent.parent.initializer), declaration.propertyName?.text || declaration.name.text);
        }
      }
      visiting.delete(key); return result;
    }
    if (ts.isArrowFunction(node) || ts.isFunctionExpression(node)) return { fn: node };
    if (ts.isPropertyAccessExpression(node)) return member(value(node.expression), node.name.text);
    if (ts.isCallExpression(node)) {
      if (ts.isIdentifier(node.expression) && node.expression.text === 'require' && !symbol(node.expression)?.declarations?.length && node.arguments.length === 1 && ts.isStringLiteral(node.arguments[0])) {
        return ({ './fixtures/round10-git-boundary.cjs': 'git-module', './fixtures/round10-integration-boundary.cjs': 'integration-module', 'node:assert/strict': 'assert', 'node:path': 'path' })[node.arguments[0].text];
      }
      if (value(node.expression) === 'integration-factory' && node.arguments.length <= 1) {
        const options = node.arguments[0];
        if (options && (!ts.isObjectLiteralExpression(options) || options.properties.some(property =>
          !(ts.isPropertyAssignment(property) || ts.isShorthandPropertyAssignment(property))
          || !['env', 'pid', 'git'].includes(property.name.text)
          || property.name.text === 'git' && value(ts.isShorthandPropertyAssignment(property) ? property.name : property.initializer) !== 'git'))) return;
        return 'integration';
      }
    }
    if (ts.isNewExpression(node) && value(node.expression) === 'git-constructor' && !node.arguments?.length) return 'git';
    if (ts.isObjectLiteralExpression(node)) {
      const properties = new Map();
      for (const property of node.properties) {
        if (!ts.isPropertyAssignment(property) || !ts.isIdentifier(property.name)) return;
        properties.set(property.name.text, value(property.initializer));
      }
      return { properties };
    }
  }
  function gitCall(node) {
    return ts.isCallExpression(node) && (value(node.expression) === 'git-run'
      || value(node.expression) === 'integration-spawnSync' && ts.isStringLiteral(node.arguments[0]) && node.arguments[0].text === 'git');
  }
  function gitExpression(node) {
    if (gitCall(node)) return true;
    return ts.isCallExpression(node) && !node.arguments.length && ts.isPropertyAccessExpression(node.expression)
      && node.expression.name.text === 'trim' && gitCall(node.expression.expression);
  }
  function gitWrapper(node) {
    const fn = value(node)?.fn;
    if (!fn?.body) return false;
    if (!ts.isBlock(fn.body)) return gitExpression(fn.body);
    const statements = fn.body.statements;
    if (statements.length === 1) {
      const statement = statements[0];
      return (ts.isReturnStatement(statement) || ts.isExpressionStatement(statement)) && gitExpression(statement.expression);
    }
    const first = statements[0];
    if (!ts.isVariableStatement(first) || first.declarationList.declarations.length !== 1) return false;
    const declaration = first.declarationList.declarations[0];
    if (!ts.isIdentifier(declaration.name) || !gitCall(declaration.initializer)) return false;
    const resultSymbol = symbol(declaration.name);
    if ((assignments.get(resultSymbol) || []).length || mutations.has(resultSymbol)) return false;
    const resultProperty = (expression, name) => ts.isPropertyAccessExpression(expression) && expression.name.text === name && symbol(expression.expression) === resultSymbol;
    return statements.slice(1).every(statement => {
      if (ts.isReturnStatement(statement)) {
        const expression = statement.expression;
        return expression && ts.isCallExpression(expression) && !expression.arguments.length && ts.isPropertyAccessExpression(expression.expression)
          && expression.expression.name.text === 'trim' && resultProperty(expression.expression.expression, 'stdout');
      }
      if (!ts.isExpressionStatement(statement) || !ts.isCallExpression(statement.expression)) return false;
      const call = statement.expression;
      if (value(call.expression) !== 'assert-equal' || !resultProperty(call.arguments[0], 'status') || call.arguments[1]?.getText(ast) !== '0') return false;
      // Diagnostic expressions may only join the rest-argument array.
      let safe = true;
      const rest = fn.parameters.find(parameter => parameter.dotDotDotToken);
      function diagnostic(n) {
        if (ts.isCallExpression(n) && !(ts.isPropertyAccessExpression(n.expression) && n.expression.name.text === 'join'
          && symbol(n.expression.expression) === symbol(rest?.name) && n.arguments.every(ts.isStringLiteral))) safe = false;
        ts.forEachChild(n, diagnostic);
      }
      call.arguments.slice(2).forEach(diagnostic); return safe;
    });
  }
  function logicalWorkerWrite(write) {
    // A generated timer is admitted only for the exact immutable path consumed
    // through PI_CLI_PATH by an unchanged, lexically scoped integration loader.
    const target = write.arguments[0];
    if (!ts.isIdentifier(target)) return false;
    const key = symbol(target), declaration = key?.valueDeclaration;
    if (!declaration || !ts.isVariableDeclaration(declaration) || !(declaration.parent.flags & ts.NodeFlags.Const)
      || assignments.has(key) || mutations.has(key)) return false;
    let transport, consumers = 0, escaped = false;
    for (const node of nodes) {
      if (ts.isIdentifier(node) && symbol(node) === key && node !== declaration.name && node !== target) {
        const parent = node.parent;
        if (ts.isBinaryExpression(parent) && parent.right === node && parent.operatorToken.kind === ts.SyntaxKind.EqualsToken
          && parent.left.getText(ast) === 'process.env.PI_CLI_PATH' && !rootSymbol(parent.left)?.declarations?.length) consumers++;
        else escaped = true;
      }
      if (ts.isCallExpression(node) && value(node.expression) === 'integration-load') {
        const receiver = node.expression.expression;
        const receiverKey = rootSymbol(receiver);
        if (transport && transport !== receiverKey) escaped = true;
        transport = receiverKey;
      }
      // An alternative source loader/launch invalidates this small proof; an
      // unrelated fixture import cannot confer authority on unscoped jiti.
      if (ts.isCallExpression(node)) {
        const kind = value(node.expression);
        const sourceArgument = argument => {
          let found = false;
          function inspect(n) {
            if (ts.isStringLiteral(n) && /^(?:src(?:[\\/]|$)|.*\.ts$)/.test(n.text)) found = true;
            ts.forEachChild(n, inspect);
          }
          inspect(argument); return found;
        };
        if (node.arguments.some(sourceArgument) && !['path-join', 'integration-load'].includes(kind)) escaped = true;
      }
      if (ts.isCallExpression(node) && /(?:^|\.)(?:spawn|spawnSync|exec|execFile|execSync|execFileSync|fork)$/.test(node.expression.getText(ast))) escaped = true;
      if (ts.isCallExpression(node) && node.expression.getText(ast) === 'jiti') escaped = true;
    }
    return consumers === 1 && !!transport && !escaped;
  }
  return { gitWrapper, logicalWorkerWrite };
}
module.exports = { ManualClock, ProcessModel, deferred, scopedLoader, privateSettings, deny, denyRealCapabilities, fixtureAdmission };
