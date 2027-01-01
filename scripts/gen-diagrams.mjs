#!/usr/bin/env node
/**
 * Draws the diagrams of the documentation: node scripts/gen-diagrams.mjs
 *
 * Each diagram is written twice to docs/diagrams/, <name>.svg for a light and <name>-dark.svg for a dark page. Both have a background
 * of their own, so that they stay readable where a page shows only one of them, for example on npm. The files use the fonts of the
 * reader's system; boxes leave room for wider ones. The text of a diagram also stands in the document, as text or as `alt`.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const THEMES = {
  '': {
    page: '#f4f6fc', edge: '#d6dcef', card: '#ffffff', line: '#ccd4ec', text: '#0b1233', soft: '#4b5478', arrow: '#6f7aa3', band: '#e9edf9', core: '#0b1233', coreText: '#ffffff', coreSoft: '#c3cbec', coreCard: '#1a2454', coreLine: '#34418a',
    blue: '#2742d8', gold: '#a86400', green: '#15803d', red: '#c62828', violet: '#6d3fd1',
    greenBg: '#e7f6ec', goldBg: '#fff4dd', redBg: '#fdebeb', blueBg: '#e8ecfd', violetBg: '#f0eafc',
  },
  '-dark': {
    page: '#070d2b', edge: '#26316b', card: '#101a4a', line: '#2c3978', text: '#eef1fb', soft: '#aab4dc', arrow: '#8b97cc', band: '#0c1539', core: '#1b2768', coreText: '#ffffff', coreSoft: '#c3cbec', coreCard: '#0e1746', coreLine: '#3d4ca0',
    blue: '#8ea2ff', gold: '#ffb43b', green: '#5fd38a', red: '#ff8a8a', violet: '#bb9cff',
    greenBg: '#0e2f2b', goldBg: '#332a22', redBg: '#381b34', blueBg: '#172465', violetBg: '#241d5c',
  },
};
const W = 960;
const FONT = `-apple-system, BlinkMacSystemFont, 'Segoe UI', Inter, Roboto, 'Helvetica Neue', Arial, sans-serif`;
const MONO = `ui-monospace, SFMono-Regular, Menlo, Consolas, 'DejaVu Sans Mono', monospace`;
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** The pencil for one theme. */
function pencil(c) {
  const text = (x, y, s, { size = 13, weight = 400, fill = c.text, anchor = 'start', mono = false, spacing } = {}) =>
    `<text x="${x}" y="${y}" font-size="${size}"${weight === 400 ? '' : ` font-weight="${weight}"`} fill="${fill}"${anchor === 'start' ? '' : ` text-anchor="${anchor}"`}${mono ? ` font-family="${MONO}"` : ''}${spacing ? ` letter-spacing="${spacing}"` : ''}>${esc(s)}</text>`;
  const rect = (x, y, w, h, { r = 12, fill = c.card, stroke = c.line, width = 1 } = {}) =>
    `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="${fill}"${stroke ? ` stroke="${stroke}" stroke-width="${width}"` : ''}/>`;
  /** A card: a title and lines below it, with a coloured edge on the left. */
  const card = (x, y, w, h, title, lines = [], { accent = c.blue, fill = c.card, stroke = c.line, color = c.text, soft = c.soft, mono = false } = {}) => {
    const block = 17 + lines.length * 18;
    const top = y + (h - block) / 2 + 13;
    return `<g>${rect(x, y, w, h, { fill, stroke })}${accent ? `<rect x="${x + 10}" y="${y + 12}" width="4" height="${h - 24}" rx="2" fill="${accent}"/>` : ''}`
      + text(x + (accent ? 26 : 16), top, title, { size: 15, weight: 600, fill: color })
      + lines.map((l, i) => text(x + (accent ? 26 : 16), top + 20 + i * 18, l, { fill: soft, mono: mono && i === 0 })).join('') + '</g>';
  };
  const label = (x, y, s, fill = c.soft, anchor = 'start') => text(x, y, s.toUpperCase(), { size: 11.5, weight: 700, fill, spacing: 1, anchor });
  /** A line through the points, with a head at its end and, if wanted, at its beginning. */
  const arrow = (points, { color = c.arrow, both = false, dash = false } = {}) => {
    const head = ([x1, y1], [x2, y2]) => {
      const a = Math.atan2(y2 - y1, x2 - x1);
      const p = (d, s) => `${(x2 - d * Math.cos(a) + s * Math.sin(a)).toFixed(1)},${(y2 - d * Math.sin(a) - s * Math.cos(a)).toFixed(1)}`;
      return `<polygon points="${x2},${y2} ${p(9, 5)} ${p(9, -5)}" fill="${color}"/>`;
    };
    const short = ([x1, y1], [x2, y2]) => { const l = Math.hypot(x2 - x1, y2 - y1); return [x2 - (7 * (x2 - x1)) / l, y2 - (7 * (y2 - y1)) / l]; };
    const line = points.map((p) => [...p]);
    line[line.length - 1] = short(points.at(-2), points.at(-1));
    if (both) line[0] = short(points[1], points[0]);
    return `<polyline points="${line.map((p) => p.map((n) => +n.toFixed(1)).join(',')).join(' ')}" fill="none" stroke="${color}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"${dash ? ' stroke-dasharray="5 5"' : ''}/>${head(points.at(-2), points.at(-1))}${both ? head(points[1], points[0]) : ''}`;
  };
  const number = (x, y, n, fill = c.blue, ink = c.page) => `<circle cx="${x}" cy="${y}" r="13" fill="${fill}"/>${text(x, y + 4.5, n, { size: 13, weight: 700, fill: ink, anchor: 'middle' })}`;
  return { c, text, rect, card, label, arrow, number };
}

const row = (n, x, w, gap) => Array.from({ length: n }, (_, i) => ({ x: x + i * ((w - gap * (n - 1)) / n + gap), w: (w - gap * (n - 1)) / n }));

const DIAGRAMS = {
  /** README.md */
  overview: {
    title: 'How Mercury works',
    height: 562,
    draw: ({ c, text, rect, card, label, arrow }) => {
      const top = [['Web interface', 'chat and panels'], ['Terminal', 'mercury chat'], ['Chat apps', 'Telegram, Slack ...'], ['Editors', 'Zed, VS Code ...'], ['Programs', 'HTTP API, MCP'], ['By itself', 'schedules, events']];
      const cells = row(6, 28, W - 56, 12);
      const inner = row(4, 52, W - 104, 14);
      const below = row(4, 28, W - 56, 14);
      return label(28, 40, 'You reach Mercury through')
        + top.map(([t, s], i) => card(cells[i].x, 54, cells[i].w, 66, t, [s], { accent: null })).join('')
        + cells.map(({ x, w }) => arrow([[x + w / 2, 122], [x + w / 2, 152]])).join('')
        + rect(28, 154, W - 56, 268, { r: 16, fill: c.core, stroke: c.coreLine })
        + text(52, 186, 'Mercury', { size: 19, weight: 700, fill: c.coreText })
        + text(W - 52, 186, 'one program, on your computer or server', { fill: c.coreSoft, anchor: 'end' })
        + rect(52, 202, W - 104, 56, { fill: c.coreCard, stroke: c.coreLine })
        + text(W / 2, 226, 'Agent: think, act, check, until the task is done', { size: 15, weight: 600, fill: c.coreText, anchor: 'middle' })
        + text(W / 2, 245, 'alone, in a workflow or in a team', { fill: c.coreSoft, anchor: 'middle' })
        + [['Models and budgets', 'which model, at what price'], ['Tools under control', 'rules, questions, sandbox'], ['Memory and skills', 'what it knows and learned'], ['Checks and records', 'evidence, receipts, replay']]
          .map(([t, s], i) => card(inner[i].x, 272, inner[i].w, 66, t, [s], { accent: null, fill: c.coreCard, stroke: c.coreLine, color: c.coreText, soft: c.coreSoft })).join('')
        + rect(52, 352, W - 104, 50, { fill: c.goldBg, stroke: c.gold })
        + text(W / 2, 374, 'Decision engine', { size: 15, weight: 600, fill: c.gold, anchor: 'middle' })
        + text(W / 2, 392, 'answers the small questions of all parts, with Jev or your language model', { fill: c.text, anchor: 'middle' })
        + below.map(({ x, w }) => arrow([[x + w / 2, 424], [x + w / 2, 460]], { both: true })).join('')
        + [['Language models', 'a service or your own'], ['Built-in tools', 'files, web, code, mail ...'], ['Your tools', 'any language, MCP servers'], ['One data folder', 'SQLite, files, keys']]
          .map(([t, s], i) => card(below[i].x, 462, below[i].w, 72, t, [s], { accent: [c.blue, c.green, c.violet, c.gold][i] })).join('');
    },
  },

  /** docs/INSTALL_GUIDE.md */
  install: {
    title: 'Installation in four steps',
    height: 178,
    draw: ({ c, card, arrow, number }) => {
      const cells = row(4, 28, W - 56, 34);
      return [['Install', 'package, npm, Docker', 'or source code'], ['Set up', 'mercury setup', 'your user, your model'], ['Start', 'mercury serve', 'open localhost:3000'], ['Check', 'mercury doctor', 'names what is missing']]
        .map(([t, a, b], i) => card(cells[i].x, 46, cells[i].w, 104, t, [a, b], { accent: null, mono: i > 0 }) + number(cells[i].x + 26, 46, i + 1, i === 3 ? c.green : c.blue)
          + (i < 3 ? arrow([[cells[i].x + cells[i].w + 6, 98], [cells[i + 1].x - 6, 98]]) : '')).join('');
    },
  },

  /** docs/USER_GUIDE.md */
  permission: {
    title: 'What happens before Mercury uses a tool',
    height: 356,
    draw: ({ c, text, card, arrow, rect }) => {
      const lane = (y, color, fill, name, line) => card(268, y, 196, 72, name, [line], { accent: color, fill, stroke: color });
      return card(28, 142, 180, 72, 'Mercury wants', ['to use a tool'], { accent: c.blue })
        + arrow([[210, 178], [238, 178], [238, 76], [264, 76]]) + arrow([[210, 178], [264, 178]]) + arrow([[210, 178], [238, 178], [238, 280], [264, 280]])
        + lane(40, c.green, c.greenBg, 'Green', 'runs without a question')
        + lane(142, c.gold, c.goldBg, 'Yellow', 'asks you first')
        + lane(244, c.red, c.redBg, 'Red', 'is blocked')
        + arrow([[466, 76], [728, 76]]) + arrow([[466, 178], [516, 178]]) + arrow([[466, 280], [728, 280]])
        + rect(520, 142, 150, 72, { fill: c.card, stroke: c.gold })
        + text(595, 173, 'You decide', { size: 15, weight: 600, anchor: 'middle' }) + text(595, 193, 'after a look at it', { fill: c.soft, anchor: 'middle' })
        + arrow([[595, 140], [595, 98], [728, 98]], { color: c.green }) + text(583, 126, 'Approve', { weight: 600, fill: c.green, anchor: 'end' })
        + arrow([[595, 216], [595, 258], [728, 258]], { color: c.red }) + text(583, 240, 'Deny, or no answer', { weight: 600, fill: c.red, anchor: 'end' })
        + card(732, 46, 200, 82, 'The tool runs', ['The result is information,', 'not an order'], { accent: c.green })
        + card(732, 228, 200, 82, 'Nothing happens', ['Mercury looks for another', 'way or tells you'], { accent: c.red })
        + text(832, 183, 'Every step is in the receipt', { fill: c.soft, anchor: 'middle' });
    },
  },

  /** docs/DEVELOPER_GUIDE.md */
  tools: {
    title: 'Ten ways to add a tool',
    height: 664,
    draw: ({ c, text, rect, card, label, arrow }) => {
      const sides = [
        { x: 28, name: 'Without programming', accent: c.blue, tint: c.blueBg, ways: [
          ['Ask Mercury to build it', 'it writes and tests the tool', 'after your approval', 'ok'],
          ['Ready-made server', 'Notion, GitHub, PostgreSQL ...', 'in seconds', 'ok'],
          ['Any other MCP server', 'a command or a web address', 'in seconds', 'ok'],
          ['Plugin from others', 'from a folder or from Git', 'after a restart', 'later'],
          ['Package from others', 'tool folder, add-in, bundle', 'folder: in seconds', 'ok'],
        ] },
        { x: W / 2 + 10, name: 'For developers', accent: c.violet, tint: c.violetBg, ways: [
          ['Tool folder', 'tool.json and any program', 'in seconds', 'ok'],
          ['Plugin', 'JavaScript inside Mercury', 'after a restart', 'later'],
          ['Your own MCP server', 'other programs can use it too', 'in seconds', 'ok'],
          ['Built-in tool', 'TypeScript in the source', 'after a build', 'later'],
          ['Your own program', 'Mercury runs inside it', 'at once', 'ok'],
        ] },
      ];
      const w = W / 2 - 38;
      const y = (i) => 54 + i * 72;
      const way = (side, [title, line, when, state], i, n) => {
        const [ink, paper] = state === 'ok' ? [c.green, c.greenBg] : [c.gold, c.goldBg];
        const size = 37 + [...when].reduce((sum, ch) => sum + ('iltfrj :.'.includes(ch) ? 4.4 : 7.5), 0);
        const right = side.x + w - 14;
        return rect(side.x, y(i), w, 62)
          + rect(side.x + 14, y(i) + 14, 34, 34, { r: 10, fill: side.tint, stroke: null }) + text(side.x + 31, y(i) + 36.5, n, { size: 15, weight: 700, fill: side.accent, anchor: 'middle' })
          + text(side.x + 62, y(i) + 27, title, { size: 15, weight: 600 }) + text(side.x + 62, y(i) + 46, line, { fill: c.soft })
          + rect(right - size, y(i) + 19, size, 24, { r: 12, fill: paper, stroke: null }) + `<circle cx="${right - size + 14}" cy="${y(i) + 31}" r="3.5" fill="${ink}"/>` + text(right - size + 23, y(i) + 35.5, when, { size: 12.5, weight: 600, fill: ink });
      };
      const inner = row(3, 52, W - 104, 14);
      return sides.map((side, s) => label(side.x, 40, side.name, side.accent)
        + side.ways.map((x, i) => way(side, x, i, s * 5 + i + 1)).join('')
        + arrow([[side.x + w / 2, 412], [side.x + w / 2, 452]])).join('')
        + rect(28, 456, W - 56, 180, { r: 16, fill: c.core, stroke: c.coreLine })
        + text(52, 490, 'One list of tools', { size: 19, weight: 700, fill: c.coreText })
        + text(W - 52, 490, 'the same control for each tool, wherever it comes from', { fill: c.coreSoft, anchor: 'end' })
        + [['Traffic light', 'green runs, yellow asks,', 'red is blocked'], ['Limits', 'users, rules, risk,', 'time, audit log'], ['Used from', 'chat, editors, HTTP API,', 'programs that speak MCP']]
          .map(([t, ...lines], i) => card(inner[i].x, 510, inner[i].w, 102, t, lines, { accent: ['#4fd08a', '#ffb02e', '#8ea2ff'][i], fill: c.coreCard, stroke: c.coreLine, color: c.coreText, soft: c.coreSoft })).join('');
    },
  },

  /** docs/INTEGRATION_GUIDE.md */
  integrations: {
    title: 'What Mercury connects with',
    height: 540,
    draw: ({ c, text, rect, card, label, arrow }) => {
      const both = row(3, 28, W - 56, 16);
      const left = [['Editors', 'Zed, VS Code, Neovim'], ['Your own programs', 'over HTTP'], ['Programs that speak MCP', 'Claude Desktop ...']];
      const right = [['Language models', 'services, or on your computer'], ['MCP servers', 'Notion, PostgreSQL ...'], ['Calendar, speech, web', 'search engines, a browser']];
      const y = (i) => 54 + i * 86;
      return label(28, 40, 'They use Mercury', c.violet) + label(W - 28, 40, 'Mercury uses them', c.blue, 'end')
        + left.map(([t, s], i) => card(28, y(i), 268, 70, t, [s], { accent: c.violet }) + arrow([[300, y(i) + 35], [370, y(i) + 35]], { color: c.violet })).join('')
        + right.map(([t, s], i) => card(W - 296, y(i), 268, 70, t, [s], { accent: c.blue }) + arrow([[590, y(i) + 35], [W - 300, y(i) + 35]], { color: c.blue })).join('')
        + rect(374, 54, 212, 242, { r: 16, fill: c.core, stroke: c.coreLine })
        + text(480, 156, 'Mercury', { size: 21, weight: 700, fill: c.coreText, anchor: 'middle' })
        + text(480, 184, 'keys in .env', { fill: c.coreSoft, anchor: 'middle' }) + text(480, 204, 'settings in config.yaml', { fill: c.coreSoft, anchor: 'middle' })
        + arrow([[480, 298], [480, 350]], { color: c.green, both: true })
        + label(28, 342, 'Both directions', c.green)
        + [['Chat platforms', 'Telegram, Discord, Slack, WhatsApp'], ['Email', 'reads and sends'], ['Home Assistant', 'your home'], ['GitHub and CI', 'issues, reviews, build jobs'], ['Webhooks', 'every system with web requests'], ['Memory services', 'Mem0, Hindsight, Supermemory']]
          .map(([t, s], i) => card(both[i % 3].x, 356 + Math.floor(i / 3) * 86, both[i % 3].w, 70, t, [s], { accent: c.green })).join('');
    },
  },

  /** docs/EDITOR_GUIDE.md */
  editor: {
    title: 'Mercury as a code agent in an editor',
    height: 336,
    draw: ({ c, text, rect, card, label, arrow }) => rect(28, 28, 646, 280, { r: 16, fill: c.band, stroke: c.edge }) + label(48, 54, 'On your computer')
      + card(48, 70, 212, 100, 'Your editor', ['chat panel, questions,', 'changed lines'], { accent: c.violet })
      + text(311, 98, 'messages', { size: 12, fill: c.soft, anchor: 'middle' }) + arrow([[264, 120], [358, 120]], { color: c.violet, both: true }) + text(311, 144, 'questions', { size: 12, fill: c.soft, anchor: 'middle' })
      + card(362, 70, 292, 100, 'Mercury', ['mercury acp serve', 'started by the editor'], { accent: null, fill: c.core, stroke: c.coreLine, color: c.coreText, soft: c.coreSoft, mono: true })
      + arrow([[154, 174], [154, 212]], { both: true }) + arrow([[412, 174], [412, 212]], { both: true }) + arrow([[560, 174], [560, 212]], { both: true })
      + card(48, 216, 404, 74, 'Your project folder', ['both work on the same files; Mercury also runs the tests'], { accent: c.green })
      + card(466, 216, 188, 74, 'Your data folder', ['keys, models, memory'], { accent: c.gold })
      + arrow([[658, 120], [716, 120]], { color: c.blue, both: true })
      + card(720, 70, 212, 100, 'Language model', ['a service, or a program', 'on your computer'], { accent: c.blue })
      + ['What Mercury reads goes to the', 'model. With a model on your', 'computer it stays with you.'].map((l, i) => text(722, 236 + i * 19, l, { size: 12.5, fill: c.soft })).join(''),
  },

  /** docs/ARCHITECTURE.md §2 */
  layers: {
    title: 'The layers of Mercury',
    height: 704,
    draw: ({ c, text, rect, arrow }) => {
      const bands = [
        ['Frontends', 'translate and pass on', c.violet, [['Command line', 'and REPL'], ['HTTP server', 'web interface'], ['MCP server', 'stdio, HTTP'], ['Gateway', 'chat platforms'], ['Scheduler', 'by the clock']]],
        ['Composition', 'builds all services', c.blue, [['Runtime: createMercury()', 'the one root that every frontend calls']]],
        ['Orchestration', 'who does what, when', c.blue, [['Workflows', 'step by step'], ['Agent', 'loop, patterns'], ['Router', 'which model'], ['Tool executor', 'may it run?'], ['Reflection', 'how was it?']]],
        ['Judgment', 'small typed questions', c.gold, [['Decision engine', 'Jev or your language model; a fixed substitute in tests']]],
        ['Capabilities', 'no logic of their own', c.green, [['Models', 'providers'], ['Tools', 'own, MCP'], ['Memory', 'six kinds'], ['Skills', 'and composer']]],
        ['Foundation', 'may be used by all', c.soft, [['Config', 'zod schema'], ['Events', 'traces, metrics'], ['Database', 'SQLite, FTS5'], ['Security', 'guards, audit'], ['Accounts', 'rights, budgets']]],
      ];
      const y = (i) => 28 + i * 111;
      let out = '';
      bands.forEach(([name, line, color, chips], i) => {
        const side = i >= 2 && i <= 4;
        const w = side ? 762 : W - 56;
        out += rect(28, y(i), w, 91, { fill: c.band, stroke: c.edge }) + `<rect x="38" y="${y(i) + 14}" width="4" height="63" rx="2" fill="${color}"/>`
          + text(54, y(i) + 42, name, { size: 15, weight: 700, fill: color === c.soft ? c.text : color }) + text(54, y(i) + 62, line, { size: 12, fill: c.soft });
        const cells = row(chips.length, 196, w - 182, 10);
        chips.forEach(([t, s], k) => {
          const x = cells[k].x + cells[k].w / 2;
          out += rect(cells[k].x, y(i) + 14, cells[k].w, 63, { r: 9 }) + text(x, y(i) + 42, t, { size: chips.length > 4 && side ? 13 : 14, weight: 600, anchor: 'middle' }) + text(x, y(i) + 61, s, { size: 12, fill: c.soft, anchor: 'middle' });
        });
        if (i < 5) out += arrow([[480, y(i) + 92], [480, y(i) + 110]]);
      });
      const top = y(2);
      const h = y(4) + 91 - top;
      out += rect(812, top, 120, h, { fill: c.violetBg, stroke: c.violet }) + text(872, top + 118, 'Learning', { size: 15, weight: 700, fill: c.violet, anchor: 'middle' });
      ['watches the runs,', 'gives hints that', 'may be ignored'].forEach((l, i) => { out += text(872, top + 144 + i * 19, l, { size: 12.5, anchor: 'middle' }); });
      out += arrow([[791, top + 45], [811, top + 45]], { color: c.violet, both: true }) + arrow([[872, top + h + 1], [872, top + h + 19]]);
      return out;
    },
  },

  /** docs/ARCHITECTURE.md §4 */
  turn: {
    title: 'One turn of a conversation',
    height: 502,
    draw: ({ c, text, rect, label, arrow, number }) => {
      const step = (x, y, w, n, title, line, color = c.blue) => rect(x, y, w, 70) + number(x + 26, y + 35, n, color) + text(x + 50, y + 31, title, { size: 14.5, weight: 600 }) + text(x + 50, y + 50, line, { size: 12.5, fill: c.soft });
      const y = (i) => 54 + i * 102;
      const down = (x, i) => arrow([[x, y(i) + 72], [x, y(i + 1) - 2]]);
      return label(28, 38, 'Before') + label(344, 38, 'The loop, until the answer is ready', c.gold) + label(676, 38, 'After')
        + step(28, y(0), 256, 1, 'Message arrives', 'the sender is known')
        + step(28, y(1), 256, 2, 'Input is checked', 'injection, personal data', c.red)
        + step(28, y(2), 256, 3, 'Context is built', 'memory, skills, project')
        + step(28, y(3), 256, 4, 'Model is chosen', 'rules, costs, decision')
        + [0, 1, 2].map((i) => down(156, i)).join('')
        + rect(328, 48, 304, 406, { r: 16, fill: c.goldBg, stroke: c.gold })
        + step(344, y(0) + 8, 250, 5, 'Budget is checked', 'before the call', c.red)
        + step(344, y(1) + 8, 250, 6, 'Model answers', 'the text streams at once')
        + step(344, y(2) + 8, 250, 7, 'Usage is recorded', 'tokens and costs')
        + step(344, y(3) + 8, 250, 8, 'Tools run', 'rules, consent, sandbox', c.red)
        + [0, 1, 2].map((i) => arrow([[469, y(i) + 80], [469, y(i + 1) + 6]])).join('')
        + arrow([[596, y(3) + 43], [614, y(3) + 43], [614, y(0) + 43], [597, y(0) + 43]], { color: c.gold })
        + arrow([[286, y(3) + 35], [306, y(3) + 35], [306, y(0) + 43], [341, y(0) + 43]])
        + arrow([[634, y(1) + 43], [654, y(1) + 43], [654, y(0) + 35], [673, y(0) + 35]])
        + step(676, y(0), 256, 9, 'Output is checked', 'keys, personal data', c.red)
        + step(676, y(1), 256, 10, 'Answer is complete', 'saved with its receipt', c.green)
        + step(676, y(2), 256, 11, 'Look back', 'score, lessons, skills')
        + [0, 1].map((i) => down(804, i)).join('')
        + `<circle cx="684" cy="${y(3) + 35}" r="6" fill="${c.red}"/>` + text(698, y(3) + 39.5, 'a check: can stop or change the turn', { size: 12.5, fill: c.soft })
        + text(480, 480, 'Every step is an event with the id of the run. Traces, receipts and the audit are made from these events.', { size: 12.5, fill: c.soft, anchor: 'middle' });
    },
  },
};

/** @returns {Record<string, string>} path in the repository -> content */
export function diagrams() {
  const files = {};
  for (const [name, { title, height, draw }] of Object.entries(DIAGRAMS)) {
    for (const [suffix, colors] of Object.entries(THEMES)) {
      const p = pencil(colors);
      files[`docs/diagrams/${name}${suffix}.svg`] = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${height}" width="${W}" height="${height}" role="img" aria-label="${esc(title)}" font-family="${FONT}">\n<title>${esc(title)}</title>\n`
        + p.rect(0.5, 0.5, W - 1, height - 1, { r: 18, fill: colors.page, stroke: colors.edge }) + '\n' + draw(p).replace(/(<\/g>|<\/text>|\/>)(?=<)/g, '$1\n') + '\n</svg>\n';
    }
  }
  return files;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = join(dirname(fileURLToPath(import.meta.url)), '..');
  mkdirSync(join(root, 'docs/diagrams'), { recursive: true });
  for (const [path, content] of Object.entries(diagrams())) writeFileSync(join(root, path), content);
  console.log(`${Object.keys(diagrams()).length} files in docs/diagrams`);
}
