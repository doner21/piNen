import { viewer } from './edge.mjs';
export default { fetch: (request, env) => viewer(request, env) };
