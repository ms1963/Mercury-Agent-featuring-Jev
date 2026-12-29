/**
 * Turns a learned interest into the subject it is about.
 *
 * Session reflection writes free-form sentences about the user ("The user is interested in current
 * agentic AI developments and explicitly requested an extended report."). The interest skills search
 * the news for that text and show it as a title, so only the subject may be passed on ("current
 * agentic AI developments"), and sentences about HOW the user works ("uses terse follow-up
 * questions") must not be treated as a subject at all.
 *
 * Pure and deterministic: no I/O, no LLM.
 */

/** Phrases that announce a subject. `follow-up` / `follows up` is not one of them. */
const ANNOUNCES = /\b(?:interest(?:ed)?(?:\s+\w+ly)?\s+(?:is\s+|lies\s+)?in|cares?\s+about|curious\s+about|keeps?\s+up\s+with|follows(?!\s+up\b))\s+(.+)$/is;

/** Where the subject ends and a remark about the user or the request begins. */
const REMARK = /(?:\s+[—–-]\s+|\s*[;(]|\.\s|,?\s+(?:particularly|especially|specifically|including|implying|suggesting|indicating|rather than|but|because|since|so that|with a focus on|and\s+(?:\w+ly\s+|also\s+|may\s+|would\s+)*(?:request|ask|want|expect|prefer|value|need)\w*)\b).*$/is;

/** Wording around a subject that adds nothing to a search or a title. */
const LEAD_IN = /^(?:learning\s+(?:more\s+)?about|(?:an?|the)\s+(?:[\w-]+\s+)?(?:overview|summary|explanation|introduction)\s+(?:of|to)|the\s+most\s+(?:important|current|recent|interesting)|news\s+(?:about|on))\s+/i;

/** Words that describe a way of working, not something there is news about. */
const WORKING_STYLE = /\b(?:exact(?:ly|ness)?|verbatim|precis(?:e|ely|ion)|instructions?|constraints?|output[\s-]formats?|word\s+counts?|file\s+contents?|overwrit\w+|concise(?:ness|ly)?|brevity|confirmations?|terse|follow-?ups?)\b/i;

/** A sentence about the user or about a request, as opposed to a plain subject such as "rust". */
const ABOUT_THE_USER = /^(?:(?:the\s+)?user\b|(?:an?\s+|the\s+)?(?:follow-?up|request|question)\b|(?:prefers?|values?|wants?|asks?|asked|expects?|uses?|gives?|likely|may|should)\b)/i;

const MAX_LENGTH = 80;

/** The subject of a learned interest, or undefined when the text is not about a subject. */
export function interestTopic(text: string): string | undefined {
  const value = text.trim();
  if (value.length > 500) return undefined;
  const announced = ANNOUNCES.exec(value)?.[1];
  if (!announced && (ABOUT_THE_USER.test(value) || value.split(/\s+/).length > 6)) return undefined;

  let topic = (announced ?? value).replace(REMARK, '').replace(/[\s.,:;!?]+$/, '').trim();
  while (LEAD_IN.test(topic)) topic = topic.replace(LEAD_IN, '');
  if (topic.length < 2 || WORKING_STYLE.test(topic)) return undefined;
  if (topic.length > MAX_LENGTH) topic = topic.slice(0, MAX_LENGTH + 1).replace(/\s+\S*$/, '').replace(/[,\s]+$/, '');
  return topic;
}
