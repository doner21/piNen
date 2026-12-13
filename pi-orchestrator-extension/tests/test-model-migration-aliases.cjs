'use strict';
// This leaf test makes no providers, children or model calls.
const assert = require('node:assert/strict');
const { modelAliasFromText } = require('../src/model-aliases.ts');
assert.deepEqual(modelAliasFromText('GPT 6.3 Astra'), { provider: 'openai-codex', model: 'gpt-6.3-astra' });
assert.deepEqual(modelAliasFromText('openai-codex/gpt-6.2-sol'), { provider: 'openai-codex', model: 'gpt-6.2-sol' });
assert.deepEqual(modelAliasFromText('DeepSeek V4 Pro'), { provider: 'deepseek', model: 'deepseek-v4-pro' });
assert.equal(modelAliasFromText('openrouter/claude-opus-4-20250514'), undefined);
assert.equal(modelAliasFromText('openai-codex/gpt-5.5-fast'), undefined);
assert.equal(modelAliasFromText('openai/gpt-4o'), undefined);
assert.equal(modelAliasFromText('openai-codex/today'), undefined);
console.log('Model alias migration: exact routes and retired routes passed.');
