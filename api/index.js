// Vercel function: every /api/* and /admin request is rewritten here (see vercel.json) and handled by
// the same Express app that runs locally. Static pages and data are served from public/.
export { default } from '../backend/server.js';
