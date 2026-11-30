'use strict';
// STAGED ONLY. Pure exact-source TEXT -> TEXT transform. No filesystem writes,
// installed-target discovery, dependency provisioning, CLI apply or retry policy.
const {createHash}=require('node:crypto');
const VERSION='codex-diagnostics-v1';
const SOURCE_SHA256='6e69310d77278231cfc87d7f03ee815d4a0f2ff273e6c43fcee6835e7df2b0c7';
const TYPE='codex_terminal_observation_v1';
function transform(source,sdkVersion){
 if(sdkVersion!=='0.87.1'||typeof source!=='string'||createHash('sha256').update(source).digest('hex')!==SOURCE_SHA256)throw Error('UNSUPPORTED_CODEX_DIAGNOSTIC_TARGET');
 const replace=(before,after)=>{if(source.split(before).length!==2)throw Error('UNSUPPORTED_CODEX_DIAGNOSTIC_ANCHOR: '+before);source=source.replace(before,after);};
 replace('export const stream = (model, context, options) => {',String.raw`// ${VERSION}: independent observational channel; never transport eligibility.
const codexEventReceiptsV1 = new WeakMap();
function codexDataV1(value, key) {
    try {
        for (let depth = 0; value && depth < 4; depth++, value = Object.getPrototypeOf(value)) {
            const descriptor = Object.getOwnPropertyDescriptor(value, key);
            if (descriptor) return "value" in descriptor ? descriptor.value : undefined;
        }
    } catch { }
}
function codexResponseStatusV1(response) {
    let status = codexDataV1(response, "status");
    if (status === undefined) {
        // Branded native Response access, never a fetch-supplied getter.
        try { status = Object.getOwnPropertyDescriptor(Response.prototype, "status").get.call(response); } catch { }
    }
    return Number.isInteger(status) && status >= 100 && status <= 599 ? status : undefined;
}
function codexEventReceiptV1(event, receivedAt, observation) {
    if (event && typeof event === "object") {
        codexEventReceiptsV1.set(event, receivedAt);
        const type = codexDataV1(event, "type");
        const terminal = ["response.failed", "response.done", "response.completed", "response.incomplete"].includes(type);
        const response = terminal ? codexDataV1(event, "response") : undefined;
        if (terminal) observation?.end(receivedAt, codexDataV1(response, "error"));
        const status = codexDataV1(response, "status");
        if (type === "error" || type === "response.failed" ||
            (terminal && ["failed", "cancelled", "incomplete"].includes(status) && codexDataV1(response, "error"))) {
            const nested = type === "error" ? codexDataV1(event, "error") : codexDataV1(codexDataV1(event, "response"), "error");
            const facts = { ...codexErrorFactsV1(nested), ...codexErrorFactsV1(event) };
            observation?.fail({ name: facts.errorName ?? "CodexApiError", code: facts.errorCode, status: facts.httpStatus }, receivedAt);
        }
    }
    return event;
}
function codexErrorFactsV1(error) {
    const names = ["Error", "TypeError", "SyntaxError", "AbortError", "APIError", "APIConnectionError", "APIConnectionTimeoutError", "RateLimitError", "AuthenticationError", "PermissionDeniedError", "BadRequestError", "InternalServerError", "CodexApiError", "CodexProtocolError", "WebSocketCloseError"];
    const codes = ["ECONNRESET", "ECONNREFUSED", "ENOTFOUND", "ETIMEDOUT", "EPIPE", "UND_ERR_SOCKET", "UND_ERR_CONNECT_TIMEOUT", "ABORT_ERR", "rate_limit_exceeded", "usage_limit_reached", "insufficient_quota", "invalid_api_key", "authentication_error", "permission_denied", "context_length_exceeded", "invalid_request_error", "server_error", "overloaded_error", "content_policy_violation"];
    const facts = {}, seen = new Set();
    // Eight cause nodes, four prototype descriptors per field, no accessors.
    // Nearest allowlisted value wins per field; unknown values do not hide a
    // known deeper cause. Never retain the cause, message or payload itself.
    for (let depth = 0; error && (typeof error === "object" || typeof error === "function") && depth < 8 && !seen.has(error); depth++) {
        seen.add(error);
        const name = codexDataV1(error, "name"), code = codexDataV1(error, "code");
        const status = codexDataV1(error, "status"), statusCode = codexDataV1(error, "statusCode");
        if (facts.errorName === undefined && names.includes(name)) facts.errorName = name;
        if (facts.errorCode === undefined && codes.includes(code)) facts.errorCode = code;
        for (const candidate of [status, statusCode]) {
            if (facts.httpStatus === undefined && Number.isInteger(candidate) && candidate >= 100 && candidate <= 599) facts.httpStatus = candidate;
        }
        error = codexDataV1(error, "cause");
    }
    return facts;
}
export const stream = (model, context, options) => {`);
 replace('        try {\n            const apiKey = options?.apiKey;',`        let observedRequestV1 = { origin: "setup" }, endedAtV1, terminalFactsV1 = {};
        const observationV1 = {
            request(actualTransport) { endedAtV1 = undefined; terminalFactsV1 = {}; observedRequestV1 = { origin: "request", actualTransport, requestStartedAtMs: Date.now() }; },
            end(receivedAt, error) {
                endedAtV1 = receivedAt;
                if (error !== undefined) terminalFactsV1 = codexErrorFactsV1(error);
            },
            assertion(error) {
                // A terminal envelope alone is not failure. Its decoded facts
                // matter only if the existing output assertion actually fails.
                this.fail({ name: terminalFactsV1.errorName, code: terminalFactsV1.errorCode, status: terminalFactsV1.httpStatus }, endedAtV1 ?? Date.now());
                this.fail(error, endedAtV1 ?? Date.now());
            },
            stream() { if (observedRequestV1.origin !== "http") observedRequestV1.origin = "stream"; },
            response(response) {
                const status = codexResponseStatusV1(response);
                if (status !== undefined) {
                    observedRequestV1.httpStatus = status;
                    if (status < 200 || status > 299) {
                        observedRequestV1.origin = "http";
                        observedRequestV1.failureReceivedAtMs = Date.now();
                    }
                }
            },
            fail(error, receivedAt = Date.now()) {
                // First boundary wins. Later wrapping/cleanup cannot replace facts
                // or turn successful-header time into stream-failure receipt time.
                observedRequestV1 = { ...codexErrorFactsV1(error), ...observedRequestV1,
                    ...(observedRequestV1.failureReceivedAtMs === undefined ? { failureReceivedAtMs: receivedAt } : {}) };
            },
        };
        try {
            const apiKey = options?.apiKey;`);
 replace('accountId, grammarToolInputProperties, options);','accountId, grammarToolInputProperties, options, observationV1);');
 replace('                        response = await (options?.fetch ?? globalThis.fetch)(resolveCodexUrl(model.baseUrl), {',`                        const requestUrlV1 = resolveCodexUrl(model.baseUrl);
                        observationV1.request("sse");
                        response = await (options?.fetch ?? globalThis.fetch)(requestUrlV1, {`);
 replace('                            signal: combinedSignal.signal,\n                        });','                            signal: combinedSignal.signal,\n                        });\n                        observationV1.response(response);');
 replace('                    catch (error) {\n                        if (headerTimeoutSignal?.aborted', '                    catch (error) {\n                        observationV1.fail(error);\n                        if (headerTimeoutSignal?.aborted');
 replace('                    throw new Error(info.friendlyMessage || info.message);',`                    observationV1.fail({ name: info.diagnosticFactsV1.errorName, code: info.diagnosticFactsV1.errorCode, status: info.diagnosticFactsV1.httpStatus });
                    throw new Error(info.friendlyMessage || info.message);`);
 replace('                catch (error) {\n                    if (error instanceof Error) {', '                catch (error) {\n                    observationV1.fail(error);\n                    if (error instanceof Error) {');
 replace('            await processStream(response, output, stream, model, grammarToolInputProperties, options);','            observationV1.stream();\n            await processStream(response, output, stream, model, grammarToolInputProperties, options, observationV1);');
 replace('        catch (error) {\n            for (const block of output.content) {',`        catch (error) {
            // Last-resort actual setup/missing-body/throw boundary, never a
            // publication clock. Earlier physical receipts and facts win.
            observationV1.fail(error);
            // Do not use createAssistantMessageDiagnostic: it collects raw prose.
            appendAssistantMessageDiagnostic(output, { type: "${TYPE}", timestamp: Date.now(),
                details: { ...codexErrorFactsV1(error), ...observedRequestV1 } });
            for (const block of output.content) {`);
 replace('function assertSuccessfulOutput(output) {', 'function assertSuccessfulOutput(output, observationV1) {');
 for (const prose of ['Codex stream ended without a stop reason', 'An unknown error occurred']) {
  const expression = prose === 'An unknown error occurred' ? 'output.errorMessage || "An unknown error occurred"' : '"Codex stream ended without a stop reason"';
  replace('        throw new Error('+expression+');', '        const errorV1 = new Error('+expression+');\n        observationV1?.assertion(errorV1);\n        throw errorV1;');
 }
 const assertions='assertSuccessfulOutput(output);';
 if(source.split(assertions).length!==3)throw Error('UNSUPPORTED_CODEX_ASSERTION_SITES');
 source=source.replaceAll(assertions,'assertSuccessfulOutput(output, observationV1);');
 replace('async function processStream(response, output, stream, model, grammarToolInputProperties, options) {','async function processStream(response, output, stream, model, grammarToolInputProperties, options, observationV1) {');
 replace('mapCodexEvents(parseSSE(response, options?.signal), output)','mapCodexEvents(parseSSE(response, options?.signal, observationV1), output, observationV1)');
 replace('async function* mapCodexEvents(events, output) {','async function* mapCodexEvents(events, output, observationV1) {');
 replace('            throw new CodexApiError(`Codex error: ${message || code || JSON.stringify(event)}`, {\n                code,\n                payload: event,\n            });',`            const errorV1 = new CodexApiError(\`Codex error: \${message || code || JSON.stringify(event)}\`, { code, payload: event });
            observationV1?.fail(errorV1, codexEventReceiptsV1.get(event));
            throw errorV1;`);
 replace('            throw new CodexApiError(message || "Codex response failed", { code, payload: event });',`            const errorV1 = new CodexApiError(message || "Codex response failed", { code, payload: event });
            observationV1?.fail(errorV1, codexEventReceiptsV1.get(event));
            throw errorV1;`);
 replace('async function* parseSSE(response, signal) {','async function* parseSSE(response, signal, observationV1) {');
 replace('    const reader = response.body.getReader();', `    let reader;
    try { reader = response.body.getReader(); }
    catch (error) { observationV1?.fail(error); throw error; }`);
 replace('    const onAbort = () => {\n        void reader.cancel()', '    const onAbort = () => {\n        observationV1?.fail(new Error("Request was aborted"));\n        void reader.cancel()');
 replace('    const decoder = new TextDecoder();','    const decoder = new TextDecoder();\n    let receivedAtV1;');
 replace('            const { done, value } = await reader.read();','            receivedAtV1 = undefined;\n            const { done, value } = await reader.read();\n            receivedAtV1 = Date.now();\n            if (done) observationV1?.end(receivedAtV1);');
 replace('                            yield JSON.parse(data);','                            yield codexEventReceiptV1(JSON.parse(data), receivedAtV1, observationV1);');
 replace('                            throw new CodexProtocolError(`Invalid Codex SSE JSON: ${formatThrownValue(cause)}`, {\n                                cause,\n                                payload: data,\n                            });',`                            const errorV1 = new CodexProtocolError(\`Invalid Codex SSE JSON: \${formatThrownValue(cause)}\`, { cause, payload: data });
                            observationV1?.fail(errorV1, receivedAtV1);
                            throw errorV1;`);
 replace('    finally {\n        signal?.removeEventListener("abort", onAbort);', '    catch (error) {\n        observationV1?.fail(error, receivedAtV1 ?? Date.now());\n        throw error;\n    }\n    finally {\n        signal?.removeEventListener("abort", onAbort);');
 replace('async function connectWebSocket(url, headers, signal, connectTimeoutMs = DEFAULT_WEBSOCKET_CONNECT_TIMEOUT_MS, env) {','async function connectWebSocket(url, headers, signal, connectTimeoutMs = DEFAULT_WEBSOCKET_CONNECT_TIMEOUT_MS, env, observationV1) {');
 replace('            socket = new WebSocketCtor(url, { headers: wsHeaders });','            observationV1?.request("websocket");\n            socket = new WebSocketCtor(url, { headers: wsHeaders });');
 replace('        catch (error) {\n            reject(error instanceof Error', '        catch (error) {\n            observationV1?.fail(error);\n            reject(error instanceof Error');
 replace('            settled = true;\n            cleanup();\n            if (closeReason)', '            observationV1?.fail(error);\n            settled = true;\n            cleanup();\n            if (closeReason)');
 replace('            fail(extractWebSocketError(event));', '            observationV1?.fail(codexDataV1(event, "error") ?? event);\n            fail(extractWebSocketError(event));');
 replace('async function acquireWebSocket(url, headers, sessionId, accountId, signal, connectTimeoutMs, env) {','async function acquireWebSocket(url, headers, sessionId, accountId, signal, connectTimeoutMs, env, observationV1) {');
 const connect='connectWebSocket(url, headers, signal, connectTimeoutMs, env)';
 if(source.split(connect).length!==4)throw Error('UNSUPPORTED_CODEX_CONNECTION_SITES');
 source=source.replaceAll(connect,'connectWebSocket(url, headers, signal, connectTimeoutMs, env, observationV1)');
 replace('async function* parseWebSocket(socket, signal, idleTimeoutMs) {','async function* parseWebSocket(socket, signal, idleTimeoutMs, observationV1) {');
 replace('    const onMessage = (event) => {\n        void', '    const onMessage = (event) => {\n        const receivedAtV1 = Date.now();\n        void');
 replace('                const parsed = JSON.parse(text);','                const parsed = codexEventReceiptV1(JSON.parse(text), receivedAtV1, observationV1);');
 replace('                    payload: text,\n                });\n                done = true;', '                    payload: text,\n                });\n                observationV1?.fail(failed, receivedAtV1);\n                done = true;');
 replace('    const onError = (event) => {\n        failed = extractWebSocketError(event);', '    const onError = (event) => {\n        observationV1?.fail(codexDataV1(event, "error") ?? event);\n        failed = extractWebSocketError(event);\n        observationV1?.fail(failed);');
 replace('            failed = extractWebSocketCloseError(event);', '            failed = extractWebSocketCloseError(event);\n            observationV1?.fail(failed);');
 replace('        failed = new Error("Request was aborted");','        failed = new Error("Request was aborted");\n        observationV1?.fail(failed);');
 replace('                        failed = error;','                        observationV1?.fail(error);\n                        failed = error;');
 replace('async function processWebSocketStream(url, body, headers, output, stream, model, onStart, idleTimeoutMs, websocketConnectTimeoutMs, cacheSessionId, accountId, grammarToolInputProperties, options) {','async function processWebSocketStream(url, body, headers, output, stream, model, onStart, idleTimeoutMs, websocketConnectTimeoutMs, cacheSessionId, accountId, grammarToolInputProperties, options, observationV1) {');
 replace('acquireWebSocket(url, headers, cacheSessionId, accountId, options?.signal, websocketConnectTimeoutMs, options?.env);','acquireWebSocket(url, headers, cacheSessionId, accountId, options?.signal, websocketConnectTimeoutMs, options?.env, observationV1);');
 replace('        socket.send(JSON.stringify({ type: "response.create", ...requestBody }));',`        const requestTextV1 = JSON.stringify({ type: "response.create", ...requestBody });
        // Reused sockets have no constructor: reset at their actual send.
        if (reused) observationV1?.request("websocket");
        socket.send(requestTextV1);
        observationV1?.stream();`);
 replace('mapCodexEvents(parseWebSocket(socket, options?.signal, idleTimeoutMs), output)','mapCodexEvents(parseWebSocket(socket, options?.signal, idleTimeoutMs, observationV1), output, observationV1)');
 replace('    catch (error) {\n        if (entry) {','    catch (error) {\n        observationV1?.fail(error);\n        if (entry) {');
 replace('    let friendlyMessage;','    let friendlyMessage;\n    let diagnosticFactsV1 = {};');
 replace('            const code = err.code || err.type || "";','            const code = err.code || err.type || "";\n            diagnosticFactsV1 = { ...codexErrorFactsV1({ code }), ...codexErrorFactsV1(err) };');
 replace('    return { message, friendlyMessage };','    return { message, friendlyMessage, diagnosticFactsV1 };');
 return source;
}
module.exports=Object.freeze({VERSION,SOURCE_SHA256,TYPE,transform});
