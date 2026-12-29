import { publisher } from './edge.mjs';
export { Relay } from './relay.mjs';
export default { fetch: (request, env) => publisher(request, env) };
