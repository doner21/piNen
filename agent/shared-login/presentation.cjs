'use strict';
// Never forward a provider message, URL, path, credential or nested cause.
const PRIVATE_STEPS = '1. In a PRIVATE local terminal run node agent/shared-login/private-login.mjs <selected-service-directory>. 2. Open the displayed link in your PRIVATE browser and approve OpenAI login. 3. Retry the request; never paste tokens or callback URLs into chat.';
const reasons = {
 RELOGIN: 'Login is unavailable or renewal is uncertain.',
 UNAVAILABLE: 'The selected service is unavailable; start its owner before private relogin.',
 UNAUTHORIZED: 'Service authentication failed.',
 CONFLICT: 'Conflicting service, credential or runtime selection was refused.',
 RUNTIME_UNSUPPORTED: 'The selected runtime is not the reviewed patched installation.',
 PRIVATE: 'A physical per-user protected directory is required.',
 OWNER: 'Exclusive service ownership is not available; do not remove or age-steal its lock.',
 PERSISTENCE: 'Durable state failed; access is withheld.',
 ADMIN: 'Use the owner-preserving private login command, not client-side login.',
 MALFORMED: 'The service or provider returned an invalid bounded response.',
};
function sharedFailure(error, selected = false) {
 const code = typeof error?.message === 'string' ? /SHARED_LOGIN_(RUNTIME_UNSUPPORTED|[A-Z]+)(?=:|$)/.exec(error.message)?.[1] : undefined;
 if (!code && !selected) return undefined;
 const safe = Object.hasOwn(reasons, code) ? code : 'RELOGIN';
 return 'SHARED_LOGIN_' + safe + ': ' + reasons[safe] + ' ' + PRIVATE_STEPS;
}
module.exports = { PRIVATE_STEPS, sharedFailure };
