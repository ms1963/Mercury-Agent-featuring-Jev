/** @mercury/runtime — composition root. */
export * from './mercury.js';
export * from './backend.js';
// v5.14.0: `mercury doctor` / `mercury setup` report the effective execution backends.
export { probeDocker, effectiveExecution, type DockerProbeResult, type EffectiveBackend } from '@mercury/tools';
// `mercury language-servers` and the hint at the start of `mercury code`.
export { installServer, kitOf, missingServers, serverStates } from '@mercury/tools';
