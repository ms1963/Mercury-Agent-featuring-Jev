/**
 * @mercury/tools — built-in tool library, polyglot tool runner, terminal/browser
 * backends and the execute_code sandbox.
 */
import type { AnyTool, ToolRegistry } from '@mercury/core';
import { fileTools } from './builtin/files.js';
import { codingTools } from './builtin/coding.js';
import { languageTools } from './builtin/language.js';
import { terminalTools } from './builtin/terminal.js';
import { webTools } from './builtin/web.js';
import { browserTools } from './builtin/browser.js';
import { codeTools } from './builtin/code.js';
import { gitTools } from './builtin/git-tools.js';
import { forgeTools } from './builtin/forge.js';
import { docsTools } from './builtin/docs.js';
import { notebookTools } from './builtin/notebook.js';
import { domainTools } from './builtin/domain.js';
import { utilityTools } from './builtin/utility.js';
import { dataTools } from './builtin/data.js';
import { memoryTools } from './builtin/memory.js';
import { agentTools } from './builtin/agents.js';
import { mediaTools } from './builtin/media.js';
import { decisionTools } from './builtin/decisions.js';
import { wikiTools } from './builtin/wiki.js';
import { composeTools } from './builtin/compose.js';
import { documentTools } from './builtin/documents.js';
import { presentationTools } from './builtin/presentations.js';
import { execTools } from './builtin/exec.js';
import { extendTools } from './builtin/extend.js';

/** Every built-in tool, grouped by toolset via `tool.toolset`. */
export const BUILTIN_TOOLS: AnyTool[] = [
  ...fileTools,
  ...codingTools,
  ...languageTools,
  ...terminalTools,
  ...webTools,
  ...browserTools,
  ...codeTools,
  ...gitTools,
  ...forgeTools,
  ...docsTools,
  ...notebookTools,
  ...domainTools,
  ...utilityTools,
  ...dataTools,
  ...memoryTools,
  ...agentTools,
  ...mediaTools,
  ...decisionTools,
  ...wikiTools,
  ...composeTools,
  ...documentTools,
  ...presentationTools,
  ...execTools,
  ...extendTools,
];

export function registerBuiltinTools(registry: ToolRegistry): number {
  for (const tool of BUILTIN_TOOLS) registry.register({ ...tool, source: tool.source ?? 'builtin' });
  return BUILTIN_TOOLS.length;
}

export * from './util.js';
export * from './coding/index.js';
export * from './terminal/backends.js';
export { ensureProjectImage, projectImage, PROJECT_DOCKERFILE, PROJECT_IMAGE, FolderContainer } from './terminal/project-container.js';
export { containedFolder, runInPlace } from './terminal/place.js';
export { copyRepository, gitText, pushFromServer, repositoryUrl } from './terminal/project-git.js';
export * from './terminal/processes.js';
export * from './browser/backends.js';
export * from './sandbox/execute-code.js';
export * from './sandbox/docker.js';
export * from './polyglot/runner.js';
export * from './polyglot/tool-folders.js';
export * from './synthesis/runners.js';
export { globToRegExp } from './builtin/files.js';
export { walk } from './builtin/walk.js';
export { discoverChecks } from './builtin/coding.js';
export { parseBlamePorcelain } from './builtin/git-tools.js';
export { parseRepoSlug, chooseForgeBackend, forgeToken } from './builtin/forge.js';
export { cleanVersion, resolveLockedVersion, readmeExcerpt } from './builtin/docs.js';
export {
  parsePngDimensions,
  parseJpegDimensions,
  parseGifDimensions,
  parseBmpDimensions,
  imageMeta,
  isMutatingSql,
  detectDbBackend,
  sqlitePath,
  applyRowLimit,
  registryUrl,
  parseNpm,
  parsePypi,
  parseCargo,
  parseRegistry,
  renderPackageInfo,
} from './builtin/domain.js';
export { applyNotebookCellOp, toSourceLines, sourceToString } from './builtin/notebook.js';
export type { Notebook, NotebookCell, NotebookAction, CellType } from './builtin/notebook.js';
export { isLoopbackUrl } from './builtin/web.js';
export { expandTask, ROLE_PRESETS } from './builtin/agents.js';
export { evaluate, convertUnit, lineDiff, todosOf } from './builtin/utility.js';
export { jsonPath, parseCsv } from './builtin/data.js';
export { batchOf, MAX_BATCH, parseFeed, webSearch } from './builtin/web.js';
export { mediaBlock, youtubeId, youtubeEmbedUrl, pubchemImageUrl, pubchemCidUrl, pubchemDescriptionUrl, gptImageRequestBody, resolveOpenAiImageKey, GPT_IMAGE_SIZES, OPENAI_IMAGE_KEY_REF } from './builtin/media.js';
export type { MediaRef, GptImageSize } from './builtin/media.js';
export { terminalOf, processesOf } from './builtin/terminal.js';
export { ProcessManager } from './terminal/processes.js';
export { LanguageServers, kitOf } from './lsp/pool.js';
export { installServer, missingServers, serverStates, type ServerState } from './lsp/installed.js';
export { findProgram, languageServers, NPM_SERVERS, searchPath, type LanguageServer } from './lsp/languages.js';
export { generatePptx, parseSlides } from './builtin/presentations.js';
