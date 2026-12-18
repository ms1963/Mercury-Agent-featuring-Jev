/**
 * Earned Autonomy routes (v5.16.0): run receipts, receipt verification, undo of a run's workspace file
 * changes, and the per-tool autonomy levels.
 *
 * Receipts are visible to the run owner and to admins; another user's receipt is reported as 404 (no
 * existence oracle). Changing the autonomy mode or pinning a tool's level is admin-only.
 */
import type { FastifyInstance } from 'fastify';
import { NotFoundError, setConfigValue, type AutonomyMode } from '@mercury/core';
import { HttpError, type Ctx } from '../http.js';

type Body = Record<string, unknown>;
const param = (req: { params: unknown }, k = 'id') => String((req.params as Body)[k] ?? '');
const MODES: AutonomyMode[] = ['off', 'track', 'enforce'];

export function registerAutonomyRoutes(app: FastifyInstance, { m, auth }: Ctx): void {
  // ---- receipts -----------------------------------------------------------
  app.get('/api/receipts', async (req) => {
    const p = auth(req);
    const q = req.query as Body;
    const limit = Number(q.limit ?? 50);
    const offset = Number(q.offset ?? 0);
    const res = m.receipts.list({
      ...(p.role === 'admin' ? {} : { userId: p.userId }),
      limit: Number.isFinite(limit) ? limit : 50,
      offset: Number.isFinite(offset) ? offset : 0,
    });
    return { ...res, limit: Math.min(Math.max(Math.trunc(Number.isFinite(limit) ? limit : 50), 1), 500), offset: Math.max(Math.trunc(Number.isFinite(offset) ? offset : 0), 0) };
  });

  app.get('/api/runs/:id/receipt', async (req) => {
    const p = auth(req);
    const rc = m.receipts.get(param(req), p);
    if (!rc) throw new HttpError(404, `no receipt for "${param(req)}"`);
    return rc;
  });

  app.get('/api/runs/:id/receipt/verify', async (req) => {
    const p = auth(req);
    const v = m.receipts.verify(param(req), p);
    if (!v) throw new HttpError(404, `no receipt for "${param(req)}"`);
    return v;
  });

  app.post('/api/runs/:id/undo', async (req) => {
    const p = auth(req, 'chat');
    const b = (req.body as Body | undefined) ?? {};
    try {
      return m.receipts.undo(param(req), p, b.force === true);
    } catch (e) {
      if (e instanceof NotFoundError) throw new HttpError(404, `no receipt for "${param(req)}"`);
      throw e;
    }
  });

  // ---- autonomy levels ----------------------------------------------------
  const overview = () => {
    const a = m.config.autonomy;
    return {
      mode: a.mode,
      defaultLevel: a.defaultLevel,
      maxLevel: a.maxLevel,
      promoteAfter: a.promoteAfter,
      undoRetentionDays: a.undoRetentionDays,
      tools: m.autonomy.list(m.tools.list().map((t) => t.name)),
    };
  };

  app.get('/api/autonomy', async (req) => {
    auth(req);
    return overview();
  });

  app.put('/api/autonomy/mode', async (req) => {
    const p = auth(req, 'config.manage');
    const mode = String((req.body as Body | undefined)?.mode ?? '') as AutonomyMode;
    if (!MODES.includes(mode)) throw new HttpError(400, 'mode must be off, track or enforce');
    const before = m.config.autonomy.mode;
    setConfigValue('autonomy.mode', mode, m.configFile);
    m.config.autonomy.mode = mode;
    m.audit.record(p.username, 'autonomy.mode', mode, { from: before, to: mode });
    return { ok: true, mode };
  });

  app.put('/api/autonomy/tools/:tool', async (req) => {
    const p = auth(req, 'config.manage');
    const tool = param(req, 'tool');
    if (!tool) throw new HttpError(400, 'a tool name is required');
    const b = (req.body as Body | undefined) ?? {};
    const a = m.config.autonomy;
    const pins = { ...a.pins };
    if (b.reset === true || b.level === null) {
      // Reset: drop the pin and forget the track record (the tool starts again at defaultLevel).
      delete pins[tool];
      setConfigValue('autonomy.pins', pins, m.configFile);
      a.pins = pins;
      m.autonomy.reset(tool);
      m.audit.record(p.username, 'autonomy.reset', tool, {});
      return { ok: true, tool: m.autonomy.describe(tool) };
    }
    const level = Number(b.level);
    if (!Number.isInteger(level) || level < 0 || level > a.maxLevel) throw new HttpError(400, `level must be an integer from 0 to ${a.maxLevel} (autonomy.maxLevel)`);
    if (!m.tools.list().some((t) => t.name === tool) && !(tool in pins)) throw new HttpError(404, `unknown tool "${tool}"`);
    pins[tool] = level;
    setConfigValue('autonomy.pins', pins, m.configFile);
    a.pins = pins;
    m.audit.record(p.username, 'autonomy.pin', tool, { level });
    return { ok: true, tool: m.autonomy.describe(tool) };
  });
}
