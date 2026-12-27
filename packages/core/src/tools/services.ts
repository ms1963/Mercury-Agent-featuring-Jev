/**
 * Services available to tools through `ToolContext.services`. The runtime fills this
 * bag; tools only depend on these interfaces, never on the runtime itself.
 */
import type { MercuryConfig } from '../config/schema.js';
import type { LLMService } from '../llm/service.js';
import type { MemoryManager } from '../memory/manager.js';
import type { SkillRegistry } from '../skills/registry.js';
import type { DecisionEngine } from '../decision/engine.js';
import type { Judgment } from '../decision/judgment.js';
import type { PathJail } from '../security/paths.js';
import type { CheckpointManager } from '../checkpoints/checkpoints.js';
import type { AttachmentStore } from '../attachments/store.js';
import type { VoiceService } from '../voice/voice.js';
import type { Scheduler } from '../scheduler/scheduler.js';
import type { Spawner } from '../workflows/spawner.js';
import type { WorkflowEngine } from '../workflows/engine.js';
import type { WikiService } from '../wiki/service.js';
import type { LearningService } from '../learning/service.js';
import type { DistillerService } from '../distill/distiller.js';
import type { SkillComposer } from '../skills/composer.js';
import type { CapabilityGapService } from '../synthesis/gap-service.js';
import type { ToolRegistry } from './registry.js';
import type { ToolExecutor } from './executor.js';
import type { Attachment } from '../types/messages.js';
import type { Logger } from '../logging/logger.js';

export type DeliverFn = (platform: string, target: string, text: string, attachments?: Attachment[]) => Promise<void>;

/**
 * Optional front-end mediated filesystem. When present on `ToolServices.extra.fsBridge` (injected per-run
 * via `RunOptions.servicesExtra`), the disk file tools read/write through it instead of touching the local
 * disk — used by the ACP server to route file access through the editor (`fs/read_text_file` /
 * `fs/write_text_file`) when the client advertises fs capabilities. Paths are absolute, already path-jailed
 * by the tool. Any method may be omitted; the tool falls back to local disk for the missing direction.
 */
export interface FsBridge {
  readText?(absPath: string): Promise<string>;
  writeText?(absPath: string, content: string): Promise<void>;
}

export interface ToolServices {
  config: MercuryConfig;
  logger: Logger;
  llm: LLMService;
  memory: MemoryManager;
  skills: SkillRegistry;
  decisions: DecisionEngine;
  judgment: Judgment;
  jail: PathJail;
  checkpoints: CheckpointManager;
  attachments: AttachmentStore;
  voice: VoiceService;
  tools: ToolRegistry;
  executor?: ToolExecutor;
  scheduler?: Scheduler;
  spawner?: Spawner;
  workflows?: WorkflowEngine;
  /** LLM-Wiki subsystem (ingest/query/lint). Present when `wiki.enabled`. */
  wiki?: WikiService;
  /** Learning subsystem (experience hints, auto-tuned routing, failure playbooks). */
  learning?: LearningService;
  /** Self-distilling skills subsystem (distil/match/govern reusable proven paths). */
  distiller?: DistillerService;
  /** Skill/tool composition executor (recursion-guarded, cached). */
  composition?: SkillComposer;
  /** Missing tools: found in finished and past runs, noted on request, built by self-extension. */
  gaps?: CapabilityGapService;
  deliver?: DeliverFn;
  /** Extension slot for plugins and tool packages (terminal/browser backends...). */
  extra: Record<string, unknown>;
}
