/**
 * Coding-agent reliability backbone (Section 0). Shared, dependency-free infrastructure that the
 * file tools (read_file/write_file/edit_file) route through:
 *  - path-policy  (§0.1) deny-list on top of the realpath path jail + workspace-relative output
 *  - file-state   (§0.2) read-before-write guard (session-scoped signatures)
 *  - output-limit (§0.3) head+tail output cap, ANSI strip, \r collapse
 *  - result-format(§0.7) OK / PARTIAL / ERROR status conventions
 *  - edit-helpers       edit_file line-number stripping, match finding, miss diagnosis, diff snippet
 *  - change-preview     what a change would look like, for the person who allows it
 *  - folder-snapshot    which files a shell command changed, with their earlier content
 */
export { PathPolicyError, assertAllowed, denyPatterns, toWorkspaceRelative } from '@mercury/core';
export * from './file-state.js';
export * from './output-limit.js';
export * from './result-format.js';
export * from './edit-helpers.js';
export * from './change-preview.js';
export * from './folder-snapshot.js';
export * from './patch.js';
export * from './diagnostics-helper.js';
export * from './repo-map.js';
export * from './ignore.js';
