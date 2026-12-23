/**
 * Web UI v3.2.0 — design-system regression guards.
 *
 * The browser SPA is dependency-free vanilla CSS/JS with no build step, so the design system lives
 * directly in styles.css. These source-level guards assert the invariants the v3.2.0 refactor
 * established: the cache-bust was bumped, the historically-duplicated declarations are now single,
 * the token scales exist, and every critical JS/test-referenced selector is still present. Assertions
 * are regex/count based so they are robust to whitespace, not brittle to formatting.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const pub = join(here, '..', 'packages', 'server', 'public');
const css = readFileSync(join(pub, 'styles.css'), 'utf8');
const html = readFileSync(join(pub, 'index.html'), 'utf8');

describe('cache-bust', () => {
  it('bumps the stylesheet version to v=v5.21.1 and drops the old v=v5.21.0', () => {
    expect(html).toMatch(/styles\.css\?v=v5\.21\.1/);
    expect(html).not.toMatch(/styles\.css\?v=v5\.21\.0/);
  });
  it('cache-busts every logo/icon reference with ?v=5.21.1 (new logo in v5.15.0)', () => {
    const refs = html.match(/\/mercury_agent\.png[^"]*/g) || [];
    expect(refs.length).toBe(5);
    for (const r of refs) expect(r).toBe('/mercury_agent.png?v=5.21.1');
  });
});

describe('no duplicate / conflicting declarations (the Phase-A cleanup)', () => {
  it('declares --muted exactly once per theme block (was declared 3x)', () => {
    // Count `--muted:` declarations across the whole sheet: one in :root, one in [data-theme=dark].
    const count = (css.match(/--muted:/g) || []).length;
    expect(count).toBe(2);
  });
  it('defines the .empty-state base rule exactly once (was defined twice, conflicting)', () => {
    const count = (css.match(/\.empty-state\s*\{/g) || []).length;
    expect(count).toBe(1);
  });
  it('defines the .composer textarea base rule exactly once (was declared twice)', () => {
    // Base rule only, not the `.busy` modifier.
    const base = (css.match(/\.composer textarea\s*\{/g) || []).length;
    expect(base).toBe(1);
  });
});

describe('design-system token scales exist', () => {
  it('has a 3-tier elevation/shadow scale', () => {
    expect(css).toContain('--shadow-1');
    expect(css).toContain('--shadow-2');
    expect(css).toContain('--shadow-3');
  });
  it('has a radius scale', () => {
    expect(css).toContain('--radius-sm');
    expect(css).toContain('--radius-md');
    expect(css).toContain('--radius-lg');
    expect(css).toContain('--radius-pill');
  });
  it('has a spacing scale', () => {
    expect(css).toContain('--space-1');
    expect(css).toContain('--space-6');
  });
  it('has the brand accent + gradient + soft fill', () => {
    expect(css).toContain('--accent-grad');
    expect(css).toContain('--accent-soft');
  });
  it('defines layered surfaces (page / panel / elevated)', () => {
    expect(css).toMatch(/--bg:/);
    expect(css).toMatch(/--panel:/);
    expect(css).toMatch(/--elev:/);
  });
});

describe('critical preserved selectors (JS-toggled / test-referenced)', () => {
  it('keeps the fixed-width agent-status pill (commit 9f8e6d4 behavior)', () => {
    expect(css).toContain('.agent-status');
    // Fixed reserved slot: a literal 230px width on the pill.
    expect(css).toMatch(/\.agent-status\s*\{[^}]*width:\s*230px/);
    // status-text keeps the ellipsis overflow so it never spills into the dot slot.
    expect(css).toMatch(/\.agent-status \.status-text[^}]*text-overflow:\s*ellipsis/);
  });
  it('keeps the traffic-light states and dot', () => {
    for (const s of ['.agent-status.green', '.agent-status.yellow', '.agent-status.red', '.tl-dot', '.agent-status.pulsing']) {
      expect(css).toContain(s);
    }
  });
  it('keeps grouped nav + active state', () => {
    for (const s of ['.nav-group', '.nav-group-head', '.nav-group-items', '.caret', '.nav-divider', '.nav-foot', 'nav a.active']) {
      expect(css).toContain(s);
    }
  });
  it('keeps the badge variants', () => {
    for (const s of ['.badge.on', '.badge.off', '.badge.running', '.badge.queued', '.badge.failed']) {
      expect(css).toContain(s);
    }
  });
  it('keeps toast / modal / chat surfaces', () => {
    for (const s of [
      '.toast.success', '.toast.error', '.toast.info', '.toast-undo',
      '.modal-backdrop', '.modal-title', '.modal-actions',
      '.chat', '.messages', '.msg', '.msg.user', '.composer', '.msg-actions', '.msg-action',
      '.model-pill', '.popover', '.switcher', '.switch-open', '.char-hint',
      '.empty-state', '.empty-title', '.empty-sub', '.examples', '.example', '.cmd-output', '.help-topic', '.copy-code',
    ]) {
      expect(css).toContain(s);
    }
  });
  it('keeps skeletons + layout helpers', () => {
    for (const s of ['.skeleton', '.skeleton-line', '.card', '.auth-card', '.sidebar', '.topbar', '.brand-sm', '.grid2', '.table-wrap', '.sidebar-foot', '.skip-link']) {
      expect(css).toContain(s);
    }
  });
});

describe('a11y / motion invariants retained', () => {
  it('keeps the reduced-motion block and focus-visible ring', () => {
    expect(css).toContain('prefers-reduced-motion');
    expect(css).toContain(':focus-visible');
  });
  it('keeps both themes fully tokenized', () => {
    expect(css).toMatch(/\[data-theme="dark"\]/);
  });
});

describe('copy-control discoverability (v4.3.1)', () => {
  it('keeps per-message actions faintly visible at rest instead of fully hidden (opacity 0)', () => {
    // Regression guard: hover-only (opacity:0) hid the copy control on trackpads/touch, so users
    // reported "no copy buttons". The default rest opacity must be a visible, non-zero value.
    const m = css.match(/\.msg-actions\s*\{[^}]*opacity:\s*([0-9.]+)/);
    expect(m).not.toBeNull();
    expect(Number(m?.[1])).toBeGreaterThan(0);
    expect(css).toMatch(/@media \(hover: none\)[^}]*\.msg-actions\s*\{[^}]*opacity/);
  });
  it('styles the header copy-whole-chat control as a distinct labelled pill', () => {
    expect(css).toContain('.copy-chat-btn');
    expect(css).toContain('.copy-chat-label');
  });
  it('renders per-message actions as an in-flow bottom bar, not an absolute overlay (v5.2.0)', () => {
    // Regression guard: the old `position: absolute; top; right` placement overlapped any line of
    // message text that reached the right edge (copy icon sat on top of the words). The action bar
    // must now be a normal-flow, right-aligned row so it can never overlap the body text.
    const m = css.match(/\.msg-actions\s*\{([^}]*)\}/);
    expect(m).not.toBeNull();
    expect(m?.[1]).not.toMatch(/position:\s*absolute/);
    expect(m?.[1]).toMatch(/justify-content:\s*flex-end/);
  });
  it('makes the per-message copy/action buttons clearly visible at rest (v5.3.0)', () => {
    // v5.3.0: the user reported they "cannot clearly recognize the copy-buttons" at the old
    // rest opacity of 0.6. The action row must now rest at a high opacity (>= 0.9)...
    const m = css.match(/\.msg-actions\s*\{[^}]*opacity:\s*([0-9.]+)/);
    expect(m).not.toBeNull();
    expect(Number(m?.[1])).toBeGreaterThanOrEqual(0.9);
    // ...and each action is a bordered pill (brand steel-blue border) rather than a bare icon.
    const b = css.match(/\.msg-action\s*\{([^}]*)\}/);
    expect(b).not.toBeNull();
    expect(b?.[1]).toMatch(/border:\s*1px solid/);
    expect(b?.[1]).toMatch(/border-radius/);
  });
  it('gives the per-message copy button a visible text label element (v5.3.0)', () => {
    const chat = readFileSync(join(pub, 'js', 'chat.js'), 'utf8');
    expect(chat).toMatch(/msg-action-label/);
    expect(css).toContain('.msg-action-ico');
  });
});

describe('run-settings / switcher popover visibility (v5.3.2)', () => {
  it('positions the popover with position:fixed above the sidebar, not absolute inside the panel', () => {
    // Regression guard: the user reported the run-settings (gear) popover opened mostly hidden
    // under the left sidebar. The old `position: absolute; z-index: 30` placement trapped it in the
    // chat panel's stacking context below the sidebar (z-index 50). It must now be fixed-positioned
    // with a z-index above the sidebar and all panels, but below the modal layer (.modal-backdrop z 200).
    const m = css.match(/\.popover\s*\{([^}]*)\}/);
    expect(m).not.toBeNull();
    expect(m?.[1]).toMatch(/position:\s*fixed/);
    expect(m?.[1]).not.toMatch(/position:\s*absolute/);
    const z = m?.[1].match(/z-index:\s*(\d+)/);
    expect(z).not.toBeNull();
    expect(Number(z?.[1])).toBeGreaterThan(50); // above the sidebar
    expect(Number(z?.[1])).toBeLessThan(200);   // below the modal backdrop
  });
  it('portals the popover to document.body and anchors/clamps it to the viewport in chat.js', () => {
    const chat = readFileSync(join(pub, 'js', 'chat.js'), 'utf8');
    // Portaled to body and repositioned from the anchor's bounding rect so it escapes the clip.
    expect(chat).toMatch(/document\.body\.appendChild\(pop\)/);
    expect(chat).toMatch(/getBoundingClientRect\(\)/);
    // Restored to its original parent on close so nothing else breaks.
    expect(chat).toMatch(/closePopover/);
    // Closes on Escape.
    expect(chat).toMatch(/Escape/);
  });
});
