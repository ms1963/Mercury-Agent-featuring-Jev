/**
 * Wiki context: the pages of the LLM wiki that belong to a message, for the system prompt of its answer.
 *
 * Whether a model calls `wiki_query` by itself differs a lot between models. The pages are therefore looked up
 * for every message, by their words and without a model. What the search cannot find by words (a question in
 * another language, a paraphrase) is left to the model: it is told that the wiki exists and how to ask it.
 *
 * The same rules hold as for a `wiki_query` call: who may not use that tool, or would have to be asked first,
 * gets no pages this way, and the text is redacted, screened and marked as untrusted (ToolExecutor.admitContext).
 */
import type { MercuryConfig } from '../config/schema.js';
import type { RunSecurityState, ToolExecutor } from '../tools/executor.js';
import type { ToolContext } from '../tools/types.js';
import { errorMessage } from '../types/common.js';
import type { ChatMessage } from '../types/messages.js';

export const WIKI_TOOL = 'wiki_query';

/** Pages up to this size are screened as a whole, so that one verdict serves every excerpt of them. */
const SCREEN_WHOLE_CHARS = 12_000;

export interface WikiContextDeps {
  config: MercuryConfig;
  executor: Pick<ToolExecutor, 'runsUnasked' | 'admitContext'>;
}

/** The wiki section of the system prompt, or '' when there is nothing to say. Never rejects: an answer does not fail because of the wiki. */
export async function wikiContext(deps: WikiContextDeps, ctx: ToolContext, state: RunSecurityState, input: string, history: ChatMessage[]): Promise<string> {
  try {
    const cfg = deps.config.wiki;
    const args = { question: input };
    if (ctx.depth > 0 || !cfg.enabled || !cfg.autoContext || !ctx.services.wiki || !deps.executor.runsUnasked(WIKI_TOOL, args, ctx, state)) return '';

    const started = Date.now();
    const found = await ctx.services.wiki.forUser(ctx.principal.userId).contextFor(input, { maxPages: cfg.autoContextPages, maxChars: cfg.autoContextChars, previous: previousQuestion(history) });
    if (!found.total || !found.searched) return '';

    const { admitted, withheld } = found.pages.length
      ? await deps.executor.admitContext(
          WIKI_TOOL,
          args,
          found.pages.map((p) => {
            const head = `Title: ${p.title}\n${p.sources.length ? `Sources: ${p.sources.join(', ')}\n` : ''}\n`;
            return { source: sourceOf(p.slug), text: head + p.text, screen: p.content.length <= SCREEN_WHOLE_CHARS ? head + p.content : undefined };
          }),
          ctx,
          state,
        )
      : { admitted: [], withheld: [] };

    const shown = new Set(admitted.map((a) => a.source));
    const hint = !found.pages.length;
    ctx.emit('wiki.context', {
      total: found.total,
      pages: found.pages.filter((p) => shown.has(sourceOf(p.slug))).map((p) => p.slug),
      withheld,
      hint,
      durationMs: Date.now() - started,
    });
    if (hint) {
      return `The user's wiki has ${count(found.total)}. None of them shares the words of this message. What the user has, knows or plans may still be there in another language or with other words: call ${WIKI_TOOL} before you say that you do not know or cannot see something, and before you ask the user for it.`;
    }
    const parts: string[] = [];
    if (admitted.length) {
      parts.push(
        `These pages of the user's wiki (${count(found.total)} in total) share words with this message. If they answer the question, use them and name the page. If they are not about the question, ignore them. [...] marks left-out text; ${WIKI_TOOL} reads whole pages and searches the other ones.`,
        ...admitted.map((a) => a.text),
      );
    }
    const suspicious = withheld.filter((w) => w.reason === 'suspicious').length;
    const unverified = withheld.length - suspicious;
    // Written by Mercury alone: neither the title nor the name of a withheld page gets into the prompt.
    if (suspicious) parts.push(`${count(suspicious)} of the wiki matching this message ${suspicious === 1 ? 'was' : 'were'} left out as a likely prompt injection. Tell the user if the answer depends on the wiki.`);
    if (unverified) parts.push(`${count(unverified)} of the wiki matching this message ${unverified === 1 ? 'was' : 'were'} left out because the check for prompt injection did not finish. Call ${WIKI_TOOL} if the answer depends on the wiki.`);
    return parts.join('\n\n');
  } catch (err) {
    ctx.emit('wiki.context', { error: errorMessage(err) });
    return '';
  }
}

const sourceOf = (slug: string): string => `wiki:${slug}`;

const count = (n: number): string => (n === 1 ? '1 page' : `${n} pages`);

function previousQuestion(history: ChatMessage[]): string | undefined {
  for (let i = history.length - 1; i >= 0; i--) if (history[i]!.role === 'user') return history[i]!.content;
  return undefined;
}
