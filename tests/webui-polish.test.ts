/**
 * Web UI Phase 4 — Polish & accessibility. The browser SPA is dependency-free vanilla JS; the pure
 * logic (status→badge variant, skeleton spec, focus-on-route-change target, density model, icon set)
 * lives in the DOM-free ui-helpers.js so it can be imported and unit-tested directly. DOM-bound
 * wiring (styles.css, index.html, app.js) is covered by source-level regression guards.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

import {
  DENSITY_VALUES,
  ICONS,
  STATUS_VARIANTS,
  focusTarget,
  icon,
  nextDensity,
  normalizeDensity,
  skeletonSpec,
  statusBadgeClass,
  statusVariant,
} from '../packages/server/public/js/ui-helpers.js';

const here = dirname(fileURLToPath(import.meta.url));
const pub = join(here, '..', 'packages', 'server', 'public');
const readJs = (f: string) => readFileSync(join(pub, 'js', f), 'utf8');
const css = readFileSync(join(pub, 'styles.css'), 'utf8');
const html = readFileSync(join(pub, 'index.html'), 'utf8');

describe('status variant mapping', () => {
  it('exposes the extended badge variants', () => {
    expect(STATUS_VARIANTS).toEqual(['on', 'off', 'running', 'queued', 'failed']);
  });
  it('maps running/queued/failed synonyms', () => {
    expect(statusVariant('running')).toBe('running');
    expect(statusVariant('in_progress')).toBe('running');
    expect(statusVariant('pending')).toBe('queued');
    expect(statusVariant('scheduled')).toBe('queued');
    expect(statusVariant('error')).toBe('failed');
    expect(statusVariant('cancelled')).toBe('failed');
  });
  it('maps success/disabled to on/off and is case-insensitive', () => {
    expect(statusVariant('SUCCESS')).toBe('on');
    expect(statusVariant('Completed')).toBe('on');
    expect(statusVariant('paused')).toBe('off');
  });
  it('falls back to off for unknown/empty', () => {
    expect(statusVariant('')).toBe('off');
    expect(statusVariant(undefined)).toBe('off');
    expect(statusVariant('zzz')).toBe('off');
  });
  it('builds the badge class list', () => {
    expect(statusBadgeClass('running')).toBe('badge running');
    expect(statusBadgeClass('nope')).toBe('badge off');
  });
});

describe('skeleton spec builder', () => {
  it('returns one descriptor per line with a width', () => {
    const s = skeletonSpec(3);
    expect(s).toHaveLength(3);
    expect(s.every((x) => typeof x.width === 'string')).toBe(true);
  });
  it('clamps to the 1..12 range', () => {
    expect(skeletonSpec(0)).toHaveLength(1);
    expect(skeletonSpec(99)).toHaveLength(12);
  });
});

describe('focus-on-route-change target', () => {
  it('focuses the heading when present, else the container', () => {
    expect(focusTarget(true)).toBe('heading');
    expect(focusTarget(false)).toBe('container');
  });
});

describe('density model', () => {
  it('has the two modes and normalises unknowns', () => {
    expect(DENSITY_VALUES).toEqual(['comfortable', 'compact']);
    expect(normalizeDensity('compact')).toBe('compact');
    expect(normalizeDensity('COMFORTABLE')).toBe('comfortable');
    expect(normalizeDensity('weird')).toBe('comfortable');
    expect(normalizeDensity(null)).toBe('comfortable');
  });
  it('toggles between modes', () => {
    expect(nextDensity('comfortable')).toBe('compact');
    expect(nextDensity('compact')).toBe('comfortable');
  });
});

describe('inline icon set', () => {
  it('returns SVG markup for known icons and empty for unknown', () => {
    expect(icon('menu')).toContain('<svg');
    expect(icon('nope')).toBe('');
    expect(Object.keys(ICONS)).toContain('theme');
  });
});

describe('a11y source guards', () => {
  it('index.html has a skip link, main role and nav role', () => {
    expect(html).toContain('skip-link');
    expect(html).toMatch(/id="view"[^>]*role="main"/);
    expect(html).toMatch(/id="nav"[^>]*role="navigation"/);
  });
  it('icon-only buttons carry aria-labels', () => {
    expect(html).toMatch(/id="theme"[^>]*aria-label/);
    expect(html).toMatch(/id="menu"[^>]*aria-label/);
  });
  it('core.translate applies data-i18n-aria labels', () => {
    expect(readJs('core.js')).toContain('data-i18n-aria');
  });
  it('app.js focuses the panel on route change', () => {
    expect(readJs('app.js')).toContain('focusTarget');
  });
});

describe('styles source guards', () => {
  it('defines spacing tokens, focus rings and reduced-motion', () => {
    expect(css).toContain('--space-1');
    expect(css).toContain(':focus-visible');
    expect(css).toContain('prefers-reduced-motion');
  });
  it('shows good, bad and doubtful in colours that can be read as text (v6.8.1)', () => {
    const light = (hex: string): number => {
      const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((x) => (x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4)) as [number, number, number];
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const themes = [css.slice(css.indexOf(':root'), css.indexOf('[data-theme="dark"] {')), css.slice(css.indexOf('[data-theme="dark"] {'))];
    for (const theme of themes) {
      const value = (name: string): number => light(new RegExp(`--${name}: (#[0-9a-f]{6})`).exec(theme)![1]!);
      for (const name of ['ok-text', 'danger-text', 'warn-text']) {
        for (const panel of ['panel', 'elev']) {
          const [a, b] = [value(name), value(panel)].sort((x, y) => y - x) as [number, number];
          expect((a + 0.05) / (b + 0.05), `${name} on ${panel}`).toBeGreaterThan(4.5);
        }
      }
    }
    expect(css).not.toMatch(/(?<![-\w])color: var\(--(ok|danger|warn)\)/);
  });
  it('gives the copy buttons their frame: `button.ghost` would win over the class alone (v6.8.1)', () => {
    expect(css).toMatch(/\nbutton\.msg-action \{/);
    expect(css).toMatch(/\nbutton\.copy-chat-btn \{/);
  });
  it('defines running/queued/failed badge variants and skeleton', () => {
    expect(css).toContain('.badge.running');
    expect(css).toContain('.badge.queued');
    expect(css).toContain('.badge.failed');
    expect(css).toContain('.skeleton-line');
  });
});
