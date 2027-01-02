/** v6.10.0 (GAPS §2db): a scheduled task with a time zone of its own, in every way to create and change it. */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { parseSchedule, splitTimeZone, type Schedule } from '@mercury/core';
import { directToolContext } from '@mercury/runtime';
import { createServer } from '@mercury/server';
import { createBackend } from '../packages/runtime/src/backend.js';
import { scheduleCmd } from '../packages/cli/src/commands.js';
import { parseArgs } from '../packages/cli/src/args.js';
import { makeMercury } from './helpers.js';

const BERLIN = 'Europe/Berlin';
const TOKYO = 'Asia/Tokyo';
/** "09:00" on the clock of a zone. */
const clock = (iso: string | undefined, timeZone: string): string => new Date(iso!).toLocaleTimeString('en-GB', { timeZone, hour: '2-digit', minute: '2-digit' });

describe('a time of day in a time zone', () => {
  const now = new Date('2026-07-10T22:30:00Z'); // already the 11th in Berlin (00:30) and Tokyo (07:30)
  it.each([
    ['tomorrow at 8', BERLIN, '2026-07-12T06:00:00.000Z'],
    ['tomorrow at 8', TOKYO, '2026-07-11T23:00:00.000Z'],
    ['tomorrow at 8', 'America/New_York', '2026-07-11T12:00:00.000Z'],
    ['at 7:00', TOKYO, '2026-07-11T22:00:00.000Z'], // 7:30 there, so the next day
    ['at 8:00', TOKYO, '2026-07-10T23:00:00.000Z'],
    ['once at 13:00', BERLIN, '2026-07-11T11:00:00.000Z'],
    ['at 2026-12-01 10:00', BERLIN, '2026-12-01T09:00:00.000Z'],
    ['2026-12-01t10:00', TOKYO, '2026-12-01T01:00:00.000Z'],
    ['2026-12-01 10:00+02:00', TOKYO, '2026-12-01T08:00:00.000Z'], // names its own offset
    ['2026-12-01T10:00Z', TOKYO, '2026-12-01T10:00:00.000Z'],
    ['in 10 minutes', TOKYO, '2026-07-10T22:40:00.000Z'],
  ])('%s, %s', (text, zone, iso) => expect(parseSchedule(text, now, zone)).toMatchObject({ kind: 'once', spec: iso }));
  it('also for a repetition that begins at a time', () => {
    expect(parseSchedule('every 2 hours starting at 9am', now, BERLIN)!.spec).toBe('7200000@2026-07-11T07:00:00.000Z');
    expect(parseSchedule('every 2 hours from 2026-08-01 9:00', now, BERLIN)).toBeUndefined();
    expect(parseSchedule('every 2 hours from 2026-08-01 09:00', now, BERLIN)!.spec).toBe('7200000@2026-08-01T07:00:00.000Z');
  });
  it('reads a zone written behind the time', () => {
    expect(splitTimeZone('every day at 9am Europe/Berlin')).toEqual({ when: 'every day at 9am', timezone: BERLIN });
    expect(splitTimeZone('every weekday at 9am (America/New_York time)')).toEqual({ when: 'every weekday at 9am', timezone: 'America/New_York' });
    expect(splitTimeZone('0 9 * * * in America/Argentina/Buenos_Aires')).toEqual({ when: '0 9 * * *', timezone: 'America/Argentina/Buenos_Aires' });
    expect(splitTimeZone('tomorrow at 8 UTC')).toEqual({ when: 'tomorrow at 8', timezone: 'UTC' });
    for (const s of ['0 9 * * *', '*/5 * * * *', 'every 2 hours', 'every day at 9am Mars/Olympus', 'every 2 hours starting at 9am']) expect(splitTimeZone(s), s).toEqual({ when: s });
  });
});

describe('a task with its own time zone', () => {
  let ctx: Awaited<ReturnType<typeof makeMercury>>;
  let user: string;
  beforeAll(async () => {
    ctx = await makeMercury({ scheduler: { timezone: 'America/New_York' } });
    ctx.m.users.register('ann', 'a-long-password-1');
    user = ctx.m.principalFor().userId;
  });
  afterAll(() => ctx.close());
  beforeEach(() => ctx.m.scheduler.list().forEach((s) => ctx.m.scheduler.delete(s.id)));
  const make = (when: string, timezone?: string): Schedule => ctx.m.scheduler.create(user, { when, task: 'news', timezone });

  it('keeps its time, whatever the scheduler counts in', () => {
    const own = make('every day at 9am', BERLIN);
    const other = make('every day at 9am');
    expect([own.timezone, other.timezone]).toEqual([BERLIN, undefined]);
    expect([clock(own.nextRun, BERLIN), clock(other.nextRun, 'America/New_York')]).toEqual(['09:00', '09:00']);
    expect(ctx.m.scheduler.setTimezone(TOKYO)).toBe(1);
    expect(ctx.m.scheduler.get(own.id)!.nextRun).toBe(own.nextRun);
    expect(clock(ctx.m.scheduler.get(other.id)!.nextRun, TOKYO)).toBe('09:00');
    ctx.m.scheduler.setTimezone('America/New_York');
    ctx.m.scheduler.pause(own.id);
    expect(clock(ctx.m.scheduler.resume(own.id).nextRun, BERLIN)).toBe('09:00');
  });

  it('runs at its time and plans the next one there', async () => {
    ctx.m.scheduler.setRunner(async () => 'ok');
    const s = make('every day at 9am', TOKYO);
    await ctx.m.scheduler.tick(new Date(Date.parse(s.nextRun!) + 1000));
    const after = ctx.m.scheduler.get(s.id)!;
    expect(after.runCount).toBe(1);
    expect(clock(after.nextRun, TOKYO)).toBe('09:00');
    expect(Date.parse(after.nextRun!) - Date.parse(s.nextRun!)).toBe(86_400_000);
  });

  it('a new time zone keeps the time of day, and nothing else moves', () => {
    const daily = make('every day at 9am');
    expect(clock(ctx.m.scheduler.update(daily.id, { timezone: BERLIN }).nextRun, BERLIN)).toBe('09:00');
    expect(ctx.m.scheduler.update(daily.id, { name: 'x' }).timezone).toBe(BERLIN);
    const back = ctx.m.scheduler.update(daily.id, { timezone: null });
    expect(back.timezone).toBeUndefined();
    expect(clock(back.nextRun, 'America/New_York')).toBe('09:00');
    const once = make('2031-03-01 08:00');
    expect(ctx.m.scheduler.update(once.id, { timezone: BERLIN })).toMatchObject({ spec: '2031-03-01T07:00:00.000Z', nextRun: '2031-03-01T07:00:00.000Z' });
    const phase = make('every 24 hours starting at 9:00');
    expect(clock(ctx.m.scheduler.update(phase.id, { timezone: TOKYO }).nextRun, TOKYO)).toBe('09:00');
    for (const when of ['in 3 hours', 'every 2 hours', '2031-03-01 08:00+01:00']) {
      const s = make(when);
      expect(ctx.m.scheduler.update(s.id, { timezone: TOKYO }), when).toMatchObject({ spec: s.spec, nextRun: s.nextRun });
    }
    const moved = ctx.m.scheduler.update(daily.id, { when: 'every day at 7am Asia/Tokyo' });
    expect(moved).toMatchObject({ nl: 'every day at 7am', timezone: TOKYO });
    expect(clock(moved.nextRun, TOKYO)).toBe('07:00');
  });

  it('refuses a zone that does not exist', () => {
    for (const bad of ['Mars/Olympus', 'Berlin', 5]) expect(() => make('every day at 9am', bad as never), String(bad)).toThrow(/Unknown time zone/);
    const s = make('every day at 9am', BERLIN);
    expect(() => ctx.m.scheduler.update(s.id, { timezone: 'x' })).toThrow(/Unknown time zone/);
    expect(ctx.m.scheduler.get(s.id)!.timezone).toBe(BERLIN);
  });

  it('agent, MCP, web and terminal can set it', async () => {
    const { m } = ctx;
    const call = async (name: string, args: Record<string, unknown>): Promise<string> => (await m.executor.execute({ id: 'c', name, arguments: args }, directToolContext(m, m.principalFor(), 'cli'), { untrustedSeen: false, userRequest: '' })).result.content;
    const only = (): Schedule => m.scheduler.list().at(-1)!;
    expect(await call('schedule_create', { when: 'every day at 9am', task: 'news', timezone: BERLIN })).toMatch(/at 09:00 \(Europe\/Berlin\), 20/);
    expect(only().timezone).toBe(BERLIN);
    expect(await call('schedule_list', {})).toContain('every day at 9am (Europe/Berlin)');
    expect(await call('schedule_manage', { id: only().id, action: 'edit', task: 'more news', timezone: '' })).toContain('(Europe/Berlin)');
    expect(await call('schedule_manage', { id: only().id, action: 'edit', timezone: 'default' })).toContain('at 09:00 (America/New_York)');
    expect(await call('schedule_create', { when: 'every day at 9am', task: 'news', timezone: 'Mars/Olympus' })).toContain('Unknown time zone');

    expect(createBackend(m).scheduleCreate(m.principalFor(), 'every day at 9am', 'x', TOKYO)).toMatchObject({ timezone: TOKYO });

    const app = await createServer(m);
    const { token } = (await app.inject({ method: 'POST', url: '/api/auth/login', payload: { username: 'ann', password: 'a-long-password-1' } })).json();
    const web = async (method: 'GET' | 'POST' | 'PATCH', url: string, payload?: object) => { const r = await app.inject({ method, url, payload, headers: { authorization: `Bearer ${token}` } }); return { status: r.statusCode, body: r.json() }; };
    const made = (await web('POST', '/api/schedules', { when: 'every day at 9am', task: 'x', timezone: TOKYO })).body;
    expect(made.timezone).toBe(TOKYO);
    expect((await web('PATCH', `/api/schedules/${made.id}`, { timezone: '' })).body.timezone).toBeUndefined();
    expect((await web('PATCH', `/api/schedules/${made.id}`, { timezone: { a: 1 } })).status).toBe(400);
    expect((await web('GET', '/api/schedules')).body.timezone).toBe('America/New_York');
    await app.close();

    await scheduleCmd(m, parseArgs(['schedule', 'add', '--when', 'every day at 9am', '--timezone', BERLIN, 'news']));
    expect(only().timezone).toBe(BERLIN);
    await scheduleCmd(m, parseArgs(['schedule', 'edit', only().id, '--timezone', 'default']));
    expect(only().timezone).toBeUndefined();
  });
});
