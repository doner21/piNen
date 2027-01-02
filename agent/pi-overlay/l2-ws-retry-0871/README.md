Pi 0.87.1 SDK chunks patched for the one-time L2 helper WebSocket retry (installed on PC1 2 Jan 2027).
Patch (sdk-chunks.patch) targets: <npm>/@earendil-works/pi-coding-agent/dist/bundle/chunks/.
chunk-OJP47DM6.js c2760700 -> 466831fb; openai-codex-responses-QDSOTBBO.js 3bf650af -> e3424185.
Retry fires once only on an unclean 1006 of the original socket before any output or tool call, and only when loaded SDK/provider retries are 0.
