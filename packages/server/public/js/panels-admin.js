/** Back-compat barrel. Phase 5 split the former ~905-line admin bundle into per-feature modules
 * (panels-common / panels-admin-core / panels-admin-advanced); the hash router now lazy-loads the
 * specific module per route via dynamic import(). This barrel keeps the old import surface working. */
export * from './panels-admin-core.js';
export * from './panels-admin-advanced.js';
