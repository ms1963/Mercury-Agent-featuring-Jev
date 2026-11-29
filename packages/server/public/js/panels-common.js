/** Shared admin-panel helpers extracted in Phase 5 so per-feature panel modules can be split
 * out of the former ~905-line panels-admin.js and lazy-loaded independently. */
import { h, safe, state, t } from './core.js';

export const field = (placeholder, attrs = {}) => h('input', { placeholder, ...attrs });
export const card = (title, ...children) => h('div.card', {}, title ? h('h3', {}, title) : null, ...children);
export const isAdmin = () => state.user?.role === 'admin';

/** Re-render helper: build(container) is re-run by reload(). */
export async function panel(view, title, build) {
  const body = h('div');
  const reload = safe(async () => body.replaceChildren(...[await build(reload)].flat().filter((c) => c != null && c !== false)));
  view.append(h('div.row', {}, h('h2.grow', {}, title), h('button', { onclick: reload }, t('common.refresh'))), body);
  await reload();
}
