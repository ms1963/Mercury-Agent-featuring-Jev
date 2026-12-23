/**
 * Web UI Phase 3 — Interactions: the reusable modal/dialog helper, the schema-driven run-tool form,
 * standardized destructive confirms, and toast success/error/info variants with an undo affordance.
 *
 * As in Phases 1 & 2, the browser SPA is dependency-free vanilla JS. The pure logic (schema→form
 * field descriptors, value coercion, toast-variant model, modal result resolution) was extracted
 * into a DOM-free module (modal-helpers.js) so it can be imported and unit-tested directly under the
 * plain Node test env. The DOM-bound wiring (modal.js and the panels) imports core.js, which touches
 * localStorage/document at module load and cannot run here, so it is covered by source-level
 * regression guards instead.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

import {
  TOAST_VARIANTS,
  buildToolArgs,
  coerceValue,
  confirmResult,
  dangerConfirmMatches,
  fieldKind,
  needsJsonFallback,
  promptResult,
  schemaToFields,
  toastVariant,
  toastVariantClass,
} from '../packages/server/public/js/modal-helpers.js';

const here = dirname(fileURLToPath(import.meta.url));
const publicJs = join(here, '..', 'packages', 'server', 'public', 'js');
const read = (f: string) => readFileSync(join(publicJs, f), 'utf8');

describe('toast variant model', () => {
  it('exposes success / error / info variants', () => {
    expect(TOAST_VARIANTS).toEqual(['success', 'error', 'info']);
  });

  it('maps the legacy boolean isError arg for back-compat', () => {
    expect(toastVariant(true)).toBe('error');
    expect(toastVariant(false)).toBe('info');
    expect(toastVariant(undefined)).toBe('info');
  });

  it('passes through a known variant and falls back to info for unknown', () => {
    expect(toastVariant('success')).toBe('success');
    expect(toastVariant('boom')).toBe('info');
  });

  it('builds the toast class list', () => {
    expect(toastVariantClass('success')).toBe('toast success');
    expect(toastVariantClass(true)).toBe('toast error');
  });
});

describe('modal result resolution', () => {
  it('confirm resolves ok→true, anything else→false', () => {
    expect(confirmResult('ok')).toBe(true);
    expect(confirmResult('cancel')).toBe(false);
  });

  it('prompt resolves ok→string, cancel→null', () => {
    expect(promptResult('ok', 'hello')).toBe('hello');
    expect(promptResult('ok', '')).toBe('');
    expect(promptResult('cancel', 'hello')).toBe(null);
  });

  it('danger-confirm matches the exact (trimmed) typed phrase', () => {
    expect(dangerConfirmMatches('prod-db', 'prod-db')).toBe(true);
    expect(dangerConfirmMatches('prod-db', '  prod-db ')).toBe(true);
    expect(dangerConfirmMatches('prod-db', 'Prod-DB')).toBe(false);
    expect(dangerConfirmMatches('prod-db', 'wrong')).toBe(false);
  });
});

describe('schema → form field descriptors', () => {
  it('returns null (JSON fallback) when there is no usable schema', () => {
    expect(needsJsonFallback(undefined)).toBe(true);
    expect(needsJsonFallback({})).toBe(true);
    // an object schema with an (even empty) properties map is form-drivable, not a JSON fallback
    expect(needsJsonFallback({ type: 'object', properties: {} })).toBe(false);
    expect(schemaToFields(undefined)).toBe(null);
    expect(schemaToFields({ type: 'object', properties: {} })).toEqual([]);
  });

  it('maps JSON-schema property types to input kinds', () => {
    expect(fieldKind({ type: 'string' })).toBe('string');
    expect(fieldKind({ type: 'number' })).toBe('number');
    expect(fieldKind({ type: 'integer' })).toBe('integer');
    expect(fieldKind({ type: 'boolean' })).toBe('boolean');
    expect(fieldKind({ type: 'string', enum: ['a', 'b'] })).toBe('enum');
    expect(fieldKind({ type: 'object' })).toBe('json');
    expect(fieldKind({ type: 'array' })).toBe('json');
    expect(fieldKind({ type: ['string', 'null'] })).toBe('string');
  });

  it('builds ordered field descriptors with required flags, enums and defaults', () => {
    const schema = {
      type: 'object',
      required: ['path'],
      properties: {
        path: { type: 'string', description: 'file path' },
        lines: { type: 'integer', default: 10 },
        mode: { type: 'string', enum: ['r', 'w'] },
        force: { type: 'boolean' },
      },
    };
    const fields = schemaToFields(schema)!;
    expect(fields.map((f) => f.name)).toEqual(['path', 'lines', 'mode', 'force']);
    expect(fields[0]).toMatchObject({ name: 'path', kind: 'string', required: true, description: 'file path' });
    expect(fields[1]).toMatchObject({ name: 'lines', kind: 'integer', required: false, default: 10 });
    expect(fields[2]).toMatchObject({ name: 'mode', kind: 'enum', enum: ['r', 'w'] });
    expect(fields[3]).toMatchObject({ name: 'force', kind: 'boolean' });
  });
});

describe('value coercion', () => {
  it('coerces each kind to the right type', () => {
    expect(coerceValue('string', 'x')).toBe('x');
    expect(coerceValue('number', '3.5')).toBe(3.5);
    expect(coerceValue('integer', '7')).toBe(7);
    expect(coerceValue('boolean', true)).toBe(true);
    expect(coerceValue('boolean', 'true')).toBe(true);
    expect(coerceValue('enum', 'r')).toBe('r');
    expect(coerceValue('json', '{"a":1}')).toEqual({ a: 1 });
  });

  it('throws on an un-parseable number or JSON', () => {
    expect(() => coerceValue('number', 'abc')).toThrow();
    expect(() => coerceValue('json', '{bad')).toThrow();
  });
});

describe('buildToolArgs', () => {
  const fields = schemaToFields({
    type: 'object',
    required: ['path'],
    properties: {
      path: { type: 'string' },
      lines: { type: 'integer' },
      force: { type: 'boolean' },
    },
  })!;

  it('assembles typed args and omits empty optional fields', () => {
    const args = buildToolArgs(fields, { path: '/a', lines: '', force: false });
    expect(args).toEqual({ path: '/a', force: false });
  });

  it('coerces provided values', () => {
    const args = buildToolArgs(fields, { path: '/a', lines: '5', force: true });
    expect(args).toEqual({ path: '/a', lines: 5, force: true });
  });

  it('throws when a required field is empty', () => {
    expect(() => buildToolArgs(fields, { path: '', lines: '5', force: false })).toThrow(/required/);
  });
});

describe('modal.js (source-level guards for DOM-bound code)', () => {
  const modalJs = read('modal.js');

  it('is dependency-free and built on the h() helper from core.js', () => {
    expect(modalJs).toContain("import { h, t } from './core.js'");
    expect(modalJs).not.toMatch(/require\(|from 'https?:|cdn/);
  });

  it('exposes confirm / prompt / danger-confirm / run-tool form and a generic modal', () => {
    expect(modalJs).toContain('export function modal(');
    expect(modalJs).toContain('export function confirmDialog(');
    expect(modalJs).toContain('export function promptDialog(');
    expect(modalJs).toContain('export function dangerConfirm(');
    expect(modalJs).toContain('export function runToolForm(');
  });

  it('is accessible: role=dialog, aria-modal, focus trap, Esc + focus restore', () => {
    expect(modalJs).toContain("role: 'dialog'");
    expect(modalJs).toContain("'aria-modal': 'true'");
    expect(modalJs).toContain("e.key === 'Escape'");
    expect(modalJs).toContain("e.key !== 'Tab'");
    expect(modalJs).toContain('prevFocus');
    expect(modalJs).toContain('FOCUSABLE');
  });

  it('the run-tool form uses the schema→field logic with a JSON fallback', () => {
    expect(modalJs).toContain('schemaToFields');
    expect(modalJs).toContain('buildToolArgs');
    expect(modalJs).toContain('JSON.parse');
  });
});

describe('core.js toast + re-exports (source-level guards)', () => {
  const coreJs = read('core.js');

  it('re-exports the pure interaction helpers from modal-helpers.js', () => {
    expect(coreJs).toContain("from './modal-helpers.js'");
    expect(coreJs).toContain('toastVariantClass');
    expect(coreJs).toContain('schemaToFields');
  });

  it('upgrades toast to variants + undo while keeping the boolean back-compat', () => {
    expect(coreJs).toContain('o.variant');
    expect(coreJs).toContain('toast-undo');
    expect(coreJs).toContain('o.undo');
  });

  it('locally IMPORTS (not just re-exports) the toast-variant helpers toast() calls — regression: a bare `export … from` created no local binding, so toastVariant()/toastVariantClass() threw ReferenceError inside toast(), which aborted the toast() + reload()/load() in every action handler, leaving the UI stale until a manual tab switch or Refresh', () => {
    // toast() invokes these in core.js's own module scope, so they MUST be bound locally.
    expect(coreJs).toContain('toastVariant(');
    expect(coreJs).toContain('toastVariantClass(');
    // A `export { … } from './modal-helpers.js'` re-export does NOT create a local binding. Require a
    // real `import { … } from './modal-helpers.js'` statement that brings the called helpers into scope.
    const importLine = coreJs
      .split('\n')
      .find((l) => /^\s*import\s*\{[^}]*\}\s*from\s*'\.\/modal-helpers\.js'/.test(l));
    expect(importLine, "core.js must `import { … } from './modal-helpers.js'`, not only re-export").toBeTruthy();
    expect(importLine).toContain('toastVariant');
    expect(importLine).toContain('toastVariantClass');
  });
});

describe('no native prompt()/confirm() anywhere in js/ (hard constraint)', () => {
  const files = ['panels-work.js', 'panels-admin.js', 'panels-common.js', 'panels-admin-core.js', 'panels-admin-advanced.js', 'chat.js', 'core.js', 'modal.js', 'modal-helpers.js', 'app.js', 'markdown.js', 'chat-helpers.js', 'ui-helpers.js', 'cache.js', 'panel-registry.js', 'llm-tools.js', 'telegram-setup.js'];
  for (const f of files) {
    it(`${f} contains no native window.prompt/confirm call`, () => {
      const src = read(f);
      // strip block + line comments so the doc-comments mentioning prompt()/confirm() don't trip this
      const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
      expect(code).not.toMatch(/(^|[^.\w])(window\.)?prompt\s*\(/);
      expect(code).not.toMatch(/(^|[^.\w])(window\.)?confirm\s*\(/);
    });
  }
});

describe('call sites route through the modal helper', () => {
  it('panels-work.js imports and uses the modal helpers', () => {
    const src = read('panels-work.js');
    expect(src).toContain("from './modal.js'");
    expect(src).toContain('promptDialog');
    expect(src).toContain('confirmDialog');
    expect(src).toContain('runToolForm');
    expect(src).toContain('dangerConfirm');
  });

  it('the run-tool flow passes the tool parameter schema to the form', () => {
    const src = read('panels-work.js');
    expect(src).toContain('runToolForm(tool.name, tool.parameters)');
  });

  it('the sessions delete offers a soft-undo toast', () => {
    const src = read('panels-work.js');
    expect(src).toContain('softDeleteSession');
    expect(src).toMatch(/undo:/);
  });

  it('chat.js routes the switcher rename/delete through the modal', () => {
    const src = read('chat.js');
    expect(src).toContain("from './modal.js'");
    expect(src).toContain('promptDialog');
    expect(src).toContain('confirmDialog');
  });

  it('panels-admin-core.js routes schedule/user deletes through the modal (typed danger for users)', () => {
    // Phase 5 split the former panels-admin.js monolith; the schedule/user panels live in the core module now.
    const src = read('panels-admin-core.js');
    expect(src).toContain("from './modal.js'");
    expect(src).toContain('confirmDialog');
    expect(src).toContain('dangerConfirm');
  });

  it('the /api/tools endpoint exposes each tool parameter schema for the form', () => {
    const manage = readFileSync(join(here, '..', 'packages', 'server', 'src', 'routes', 'manage.ts'), 'utf8');
    expect(manage).toContain('parameters: t.parameters');
  });
});

describe('enable/disable + editable feature settings are wired (§2z)', () => {
  const manage = () => readFileSync(join(here, '..', 'packages', 'server', 'src', 'routes', 'manage.ts'), 'utf8');

  it('gateway adapter enable/disable buttons call the adapter endpoints', () => {
    const src = read('panels-admin-core.js');
    // A toggle handler and admin-only Enable/Disable buttons on the adapters card.
    expect(src).toContain('toggleAdapter');
    expect(src).toContain('/api/gateway/adapters/');
    expect(src).toContain("enable' : 'disable'");
    // The adapters table renders an action column guarded by isAdmin().
    expect(src).toContain("t('common.enable', 'Enable')");
    expect(src).toContain("t('common.disable', 'Disable')");
  });

  it('the server persists adapter enable/disable live (config file + running adapter)', () => {
    const src = manage();
    expect(src).toContain("app.post('/api/gateway/adapters/:name/enable'");
    expect(src).toContain("app.post('/api/gateway/adapters/:name/disable'");
    expect(src).toContain('setConfigValue(`gateway.adapters.${name}.enabled`');
    expect(src).toContain('m.gateway.add(name, cfg)');
    expect(src).toContain('m.gateway.remove(name)');
  });

  it('distill status card has a live toggle and an editable auto-approve control', () => {
    const src = read('panels-admin-advanced.js');
    expect(src).toContain('/api/distilled-skills/toggle');
    expect(src).toContain('/api/distilled-skills/config');
    expect(src).toContain('autoApprove.onchange');
    expect(src).toContain("t('distill.enable', 'Enable')");
  });

  it('the server persists distill toggle + config live', () => {
    const src = manage();
    expect(src).toContain("app.post('/api/distilled-skills/toggle'");
    expect(src).toContain("app.post('/api/distilled-skills/config'");
    expect(src).toContain('m.distiller.start()');
    expect(src).toContain("setConfigValue('skills.distill.enabled'");
  });

  it('self-extend status card exposes editable policy controls', () => {
    const src = read('panels-admin-advanced.js');
    expect(src).toContain('/api/selfextend/config');
    expect(src).toContain('cbAutoApprove.onchange');
    expect(src).toContain('cbFs.onchange');
    expect(src).toContain('saveThreshold');
  });

  it('the server persists self-extend policy edits live', () => {
    const src = manage();
    expect(src).toContain("app.post('/api/selfextend/config'");
    expect(src).toContain("setConfigValue('selfExtension.autoApprove'");
    expect(src).toContain("setConfigValue('selfExtension.allowFilesystem'");
  });

  it('learning status card has an admin-only Enable/Disable toggle', () => {
    const src = read('panels-admin-advanced.js');
    expect(src).toContain('/api/learning/toggle');
    expect(src).toContain("t('learning.enable', 'Enable')");
    expect(src).toContain("t('learning.disable', 'Disable')");
    // Mirrors the selfextend/distill pattern: admin-gated toggle buttons.
    expect(src).toMatch(/isAdmin\(\) \? h\('div\.row', \{\}, data\.enabled[\s\S]*learning\.disable[\s\S]*learning\.enable/);
  });

  it('the server persists the learning toggle live (+ start/stop)', () => {
    const src = manage();
    expect(src).toContain("app.post('/api/learning/toggle'");
    expect(src).toContain("setConfigValue('learning.enabled'");
    expect(src).toContain('m.config.learning.enabled = enabled');
    expect(src).toContain('m.learning.start()');
    expect(src).toContain('m.learning.stop()');
  });

  it('evals status card has an admin-only Enable/Disable toggle', () => {
    const src = read('panels-admin-advanced.js');
    expect(src).toContain('/api/evals/toggle');
    expect(src).toContain("t('evals.enable', 'Enable')");
    expect(src).toContain("t('evals.disable', 'Disable')");
    expect(src).toMatch(/isAdmin\(\) \? h\('div\.row', \{\}, data\.enabled[\s\S]*evals\.disable[\s\S]*evals\.enable/);
  });

  it('the server persists the evals toggle live', () => {
    const src = manage();
    expect(src).toContain("app.post('/api/evals/toggle'");
    expect(src).toContain("setConfigValue('evals.enabled'");
    expect(src).toContain('m.config.evals.enabled = enabled');
  });
});

describe('§2aa Web UI fixes are wired (controls + endpoints)', () => {
  const manage = () => readFileSync(join(here, '..', 'packages', 'server', 'src', 'routes', 'manage.ts'), 'utf8');
  const core = () => readFileSync(join(here, '..', 'packages', 'server', 'src', 'routes', 'core.ts'), 'utf8');

  it('#1 governance renders a pending-approvals queue with Approve/Deny', () => {
    const src = read('panels-admin-advanced.js');
    expect(src).toContain("api('/api/approvals')");
    expect(src).toContain('resolveApproval');
    expect(src).toContain("t('governance.approve', 'Approve')");
    expect(src).toContain("t('governance.deny', 'Deny')");
  });

  it('#2 reliability renders a chaos toggle + probability controls, persisted live', () => {
    const src = read('panels-admin-advanced.js');
    expect(src).toContain('chaosToggle');
    expect(src).toContain('saveChaos');
    expect(src).toContain("api('/api/chaos'");
    const srv = manage();
    expect(srv).toContain("app.post('/api/chaos'");
    expect(srv).toContain("setConfigValue('reliability.chaos.enabled'");
    expect(srv).toContain('cc.enabled = v');
  });

  it('#3 replay scrolls the opened timeline into view', () => {
    const src = read('panels-admin-advanced.js');
    expect(src).toContain('timeline.scrollIntoView');
  });

  it('#5 bundles status card is editable (policy checkboxes + enable/disable), persisted live', () => {
    const src = read('panels-admin-advanced.js');
    expect(src).toContain('saveBundleCfg');
    expect(src).toContain("api('/api/bundles/config'");
    expect(src).toContain("t('bundles.enable', 'Enable')");
    const srv = manage();
    expect(srv).toContain("app.post('/api/bundles/config'");
    expect(srv).toContain("setConfigValue('bundles.enabled'");
    expect(srv).toContain('bc.requireSignature = v');
  });

  it('#6 server returns all sessions to admins, own sessions to users', () => {
    const src = core();
    expect(src).toContain("p.role === 'admin'");
    expect(src).toContain('FROM sessions WHERE user_id = ? ORDER BY updated_at');
  });

  it('#7 workflows renders a recent-runs review card backed by /api/runs', () => {
    const src = read('panels-work.js');
    expect(src).toContain('workflowRuns');
    expect(src).toContain("x.kind === 'workflow'");
    expect(src).toContain('showWorkflowRun');
    expect(src).toContain('pastCard');
  });

  it('#8 settings exposes an editable adapter/integration editor, persisted live', () => {
    const src = read('panels-settings.js');
    expect(src).toContain('adapterEditor');
    expect(src).toContain("api('/api/adapters/settings'");
    expect(src).toContain('isAdmin()');
    expect(src).toContain('settingInput'); // typed inputs incl. redacted-secret handling
    const srv = manage();
    expect(srv).toContain("app.get('/api/adapters/settings'");
    expect(srv).toContain("app.post('/api/adapters/settings'");
    expect(srv).toContain('redactDeep');
    expect(srv).toContain("scope must be \"gateway\" or \"mcp\"");
  });
});


describe('§2ab Runs panel: status light + clickable run detail with results', () => {
  const manage = () => readFileSync(join(here, '..', 'packages', 'server', 'src', 'routes', 'manage.ts'), 'utf8');

  it('#1 a runLight() helper maps status → traffic-light colour (red/green/yellow)', () => {
    const src = read('panels-work.js');
    expect(src).toContain('function runLight(status)');
    expect(src).toContain('const RUN_LIGHT');
    // running = red, completed = green, error = yellow (user spec)
    expect(src).toMatch(/running:\s*'red'/);
    expect(src).toMatch(/completed:\s*'green'/);
    expect(src).toMatch(/error:\s*'yellow'/);
    // only the "running" (red) light blinks
    expect(src).toContain(".pulsing");
    expect(src).toContain("color === 'red'");
  });

  it('#2 the Runs table shows the status light and keeps the Run id clickable', () => {
    const src = read('panels-work.js');
    expect(src).toContain('renderRuns');
    expect(src).toContain("[t('common.status'), (x) => runLight(x.status)]");
    expect(src).toContain('safe(showRun)(x.id)');
  });

  it('#3 clicking a run opens a separate detail box with input, final result and event flow', () => {
    const src = read('panels-work.js');
    expect(src).toContain('run-detail');
    expect(src).toContain("h('h4', {}, t('runs.result'))"); // final result heading
    expect(src).toContain("t('runs.flow')"); // intermediate event flow
    expect(src).toContain('run.input'); // input / task shown
    expect(src).toContain('run.output'); // final output shown
    expect(src).toContain('detail.scrollIntoView'); // detail is scrolled into view on open
    expect(src).toContain("t('common.close')"); // closeable box
  });

  it('#4 drill-down into child agents/subagents stays clickable from the detail box', () => {
    const src = read('panels-work.js');
    expect(src).toContain("t('runs.children')");
    expect(src).toContain('safe(showRun)(c.id)');
  });

  it('#5 /api/runs/:id/events also returns the run row (input + final output)', () => {
    const srv = manage();
    expect(srv).toContain("app.get('/api/runs/:id/events'");
    expect(srv).toContain('SELECT id, kind, status, parent_run_id, model, workflow, pattern, input, output, started_at, ended_at FROM runs WHERE id = ?');
    expect(srv).toContain('return { events, children, run };');
  });

  it('#6 workflow recent-runs card uses the same status light and shows the final result', () => {
    const src = read('panels-work.js');
    expect(src).toContain("[t('common.status'), (x) => runLight(x.status)]");
    expect(src).toContain('showWorkflowRun');
    expect(src).toContain('wr.output');
  });

  it('#7 runs i18n keys exist in both EN and DE catalogs', () => {
    const locale = (l: string) => JSON.parse(readFileSync(join(here, '..', 'locales', `${l}.json`), 'utf8'));
    const en = locale('en');
    const de = locale('de');
    for (const k of ['workflow', 'input', 'result', 'flow']) {
      expect(en.runs[k], `en runs.${k}`).toBeTruthy();
      expect(de.runs[k], `de runs.${k}`).toBeTruthy();
    }
  });
});

describe('§2ad Workflows panel: create-workflow from templates', () => {
  const read2ad = (f: string) => readFileSync(join(publicJs, f), 'utf8');

  it('#1 imports the modal() helper to build the create-workflow form', () => {
    const src = read2ad('panels-work.js');
    expect(src).toContain("import { confirmDialog, promptDialog, dangerConfirm, runToolForm, modal } from './modal.js'");
    expect(src).toContain('function openWorkflowForm(');
  });

  it('#2 renderWorkflows is reload-able and reloads after a successful create', () => {
    const src = read2ad('panels-work.js');
    expect(src).toContain('view.replaceChildren();');
    expect(src).toContain('const reload = () => safe(() => renderWorkflows(view))();');
  });

  it('#3 the Templates card has a per-template "Use template" action', () => {
    const src = read2ad('panels-work.js');
    expect(src).toContain("t('workflows.useTemplate')");
    expect(src).toContain('const useTemplate = (type) =>');
    expect(src).toContain('openWorkflowForm(r.templates, type, reload)');
  });

  it('#4 a general "New workflow" button opens the same form defaulting to type single', () => {
    const src = read2ad('panels-work.js');
    expect(src).toContain("t('workflows.newWorkflow')");
    expect(src).toContain("openWorkflowForm(r.templates, 'single', reload)");
  });

  it('#5 the form POSTs a WorkflowSpec to /api/workflows and validates the name shape', () => {
    const src = read2ad('panels-work.js');
    expect(src).toContain("await api('/api/workflows', { body: spec })");
    expect(src).toContain('const NAME_RE = /^[\\w-]{1,64}$/;');
    expect(src).toContain('NAME_RE.test(nm)');
    // assembled spec carries name/type/agents, prefilled default agent "agent"
    expect(src).toContain('type: typeSel.value');
    expect(src).toContain('agents: parseAgents(agents.value)');
    expect(src).toContain('function parseAgents(');
  });

  it('#6 surfaces server validation / 403-overwrite errors inline and toasts success', () => {
    const src = read2ad('panels-work.js');
    expect(src).toContain('err.textContent = e.message');
    expect(src).toContain("toast(t('workflows.created'), { variant: 'success' })");
  });

  it('#7 workflows create i18n keys exist in both EN and DE catalogs', () => {
    const locale = (l: string) => JSON.parse(readFileSync(join(here, '..', 'locales', `${l}.json`), 'utf8'));
    const en = locale('en');
    const de = locale('de');
    for (const k of ['newWorkflow', 'useTemplate', 'createTitle', 'createIntro', 'nameHint', 'agents', 'agentsHint', 'created']) {
      expect(en.workflows[k], `en workflows.${k}`).toBeTruthy();
      expect(de.workflows[k], `de workflows.${k}`).toBeTruthy();
    }
  });
});

describe('§2as MCP connect form: credential/extra-info inputs (v4.2.2)', () => {
  const src = read('panels-work.js');

  it('renders add/removable credential key-value rows with a masked value input', () => {
    expect(src).toContain("h('div.cred-rows')");
    expect(src).toContain('const makeRow =');
    expect(src).toContain("h('input.cred-key'");
    expect(src).toContain("h('input.cred-val', { type: 'password'");
    // rows can be added and removed
    expect(src).toContain('credRows.append(makeRow())');
    expect(src).toContain('row.remove()');
  });

  it('provides a show/hide toggle that flips the value input between password and text', () => {
    expect(src).toContain("h('button.cred-eye");
    expect(src).toContain("val.type = nowText ? 'text' : 'password'");
  });

  it('routes rows to config.env for stdio and config.headers for http/sse', () => {
    expect(src).toContain('env: http ? {} : pairs');
    expect(src).toContain('headers: http ? pairs : {}');
    // transport switches the section label/hint
    expect(src).toContain('const applyTransport =');
    expect(src).toContain("transport.value !== 'stdio'");
  });

  it('passes credential values through verbatim so ${SECRET:...} references reach the backend', () => {
    expect(src).toContain("pairs[k] = row.querySelector('.cred-val').value");
    // the hint tells users they can use a secret reference
    expect(src).toContain('${SECRET:key}');
    // it must NOT try to resolve/validate secret refs in the browser
    expect(src).not.toContain('resolveSecret');
  });

  it('includes a trust selector defaulting to untrusted and still POSTs to /api/mcp unchanged', () => {
    expect(src).toContain("h('select.cred-trust'");
    expect(src).toContain('trust: trustSel.value');
    expect(src).toContain("['untrusted', 'trusted']");
    expect(src).toContain("await api('/api/mcp', { body: { name: mName.value, config } })");
  });

  it('defines the new credential i18n keys in both EN and DE catalogs', () => {
    const locale = (l: string) => JSON.parse(readFileSync(join(here, '..', 'locales', `${l}.json`), 'utf8'));
    const en = locale('en');
    const de = locale('de');
    for (const k of ['transport', 'envVars', 'headers', 'envHint', 'headersHint', 'credKey', 'credValuePlaceholder', 'credShow', 'credHide', 'credAdd', 'trust', 'trust_untrusted', 'trust_trusted']) {
      expect(en.tools[k], `en tools.${k}`).toBeTruthy();
      expect(de.tools[k], `de tools.${k}`).toBeTruthy();
    }
  });
});
