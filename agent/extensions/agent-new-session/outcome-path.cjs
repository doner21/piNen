'use strict';
const { homedir } = require('node:os');
const { resolve } = require('node:path');

const isRefreshRequestId = id => typeof id === 'string' && id.length <= 96 && /^new-\d+-[a-z0-9-]{0,64}$/i.test(id);
function diagnosticsDir(env = process.env, userHome = homedir()) {
 return resolve(userHome, env.PI_HOME?.trim() || '.pi', 'agent');
}
function outcomePath(id, env, userHome) {
 if (isRefreshRequestId(id)) return resolve(diagnosticsDir(env, userHome), 'agent-new-session-outcomes', `${id}.json`);
}
module.exports = { isRefreshRequestId, diagnosticsDir, outcomePath };
