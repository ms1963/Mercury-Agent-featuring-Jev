/**
 * Numbers as words, for German and English (v5.21.0). The speech model misreads digits: "1250 Stück"
 * came out as "250 Stück" and "347" as "37 40". Written as words, the same numbers are read correctly.
 * Other languages keep their digits.
 */

const DE_ONES = 'null eins zwei drei vier fünf sechs sieben acht neun zehn elf zwölf dreizehn vierzehn fünfzehn sechzehn siebzehn achtzehn neunzehn'.split(' ');
const DE_TENS = '- - zwanzig dreißig vierzig fünfzig sechzig siebzig achtzig neunzig'.split(' ');
const EN_ONES = 'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split(' ');
const EN_TENS = '- - twenty thirty forty fifty sixty seventy eighty ninety'.split(' ');
const DE_MONTHS = 'Januar Februar März April Mai Juni Juli August September Oktober November Dezember'.split(' ');
const EN_MONTHS = 'January February March April May June July August September October November December'.split(' ');

/** "ein" instead of "eins" in front of another word part. */
const joined = (word: string): string => word.replace(/eins$/, 'ein');

function german(n: number): string {
  if (n < 20) return DE_ONES[n]!;
  if (n < 100) return (n % 10 ? `${joined(DE_ONES[n % 10]!)}und` : '') + DE_TENS[Math.floor(n / 10)]!;
  if (n < 1000) return `${joined(DE_ONES[Math.floor(n / 100)]!)}hundert${n % 100 ? german(n % 100) : ''}`;
  if (n < 1e6) return `${joined(german(Math.floor(n / 1000)))}tausend${n % 1000 ? (n < 10_000 ? '' : ' ') + german(n % 1000) : ''}`;
  const [size, one, many] = n < 1e9 ? [1e6, 'eine Million', 'Millionen'] as const : [1e9, 'eine Milliarde', 'Milliarden'] as const;
  const top = Math.floor(n / size);
  return `${top === 1 ? one : `${german(top)} ${many}`}${n % size ? ` ${german(n % size)}` : ''}`;
}

function english(n: number): string {
  if (n < 20) return EN_ONES[n]!;
  if (n < 100) return EN_TENS[Math.floor(n / 10)]! + (n % 10 ? `-${EN_ONES[n % 10]!}` : '');
  if (n < 1000) return `${EN_ONES[Math.floor(n / 100)]!} hundred${n % 100 ? ` ${english(n % 100)}` : ''}`;
  const [size, word] = n < 1e6 ? [1e3, 'thousand'] as const : n < 1e9 ? [1e6, 'million'] as const : [1e9, 'billion'] as const;
  return `${english(Math.floor(n / size))} ${word}${n % size ? ` ${english(n % size)}` : ''}`;
}

/** German ordinal without its ending: "dritt", "dreiundzwanzigst". */
function germanOrdinal(n: number): string {
  const odd: Record<number, string> = { 1: 'erst', 3: 'dritt', 7: 'siebt', 8: 'acht' };
  return odd[n] ?? german(n) + (n < 20 ? 't' : 'st');
}

function englishOrdinal(n: number): string {
  const odd: Record<string, string> = { one: 'first', two: 'second', three: 'third', five: 'fifth', eight: 'eighth', nine: 'ninth', twelve: 'twelfth' };
  return english(n).replace(/[a-z]+$/, (last) => odd[last] ?? `${last.replace(/y$/, 'ie')}th`);
}

/** A run of digits: a number, or digit by digit when it is an identifier such as 0171 or 20 digits long. */
function whole(digits: string, say: (n: number) => string): string {
  return digits.length > 12 || (digits.length > 1 && digits.startsWith('0')) ? [...digits].map((d) => say(Number(d))).join(' ') : say(Number(digits));
}

/** A year: "nineteen ninety-nine", "neunzehnhundertneunundneunzig", "two thousand six". */
function year(digits: string, lang: 'de' | 'en'): string {
  const n = Number(digits);
  const [head, tail] = [Math.floor(n / 100), n % 100];
  if (lang === 'de') return n >= 1100 && n < 2000 ? `${german(head)}hundert${tail ? german(tail) : ''}` : german(n);
  if (n < 1100 || n >= 2100 || (n >= 2000 && n < 2010)) return english(n);
  return `${english(head)} ${tail === 0 ? 'hundred' : tail < 10 ? `oh ${english(tail)}` : english(tail)}`;
}

const validDate = (day: string, month: string): boolean => Number(day) >= 1 && Number(day) <= 31 && Number(month) >= 1 && Number(month) <= 12;
const validTime = (hour: string, minute: string): boolean => Number(hour) <= 24 && Number(minute) <= 59;
/** Not in the middle of a longer number. */
const START = String.raw`(?<![\d.,:/-])`;
const END = String.raw`(?![\d]|[.,:/-]\d)`;

/** "1 Termin" is "ein Termin", "1 neue Datei" is "eine neue Datei", but "Punkt 1 ist" stays "Punkt eins ist". */
function one(next: string): string {
  const noun = /^\p{Lu}/u.test(next);
  if (noun ? /(?:e|ung|heit|keit|schaft|ion|tät|datei|nachricht|mail|antwort|person)$/iu.test(next) : /..e$/u.test(next)) return 'eine';
  return noun || /..e[rs]$/u.test(next) ? 'ein' : 'eins';
}

function germanText(text: string): string {
  const months = DE_MONTHS.join('|');
  // "am dreiundzwanzigsten Dezember", but "Dienstag, dreiundzwanzigster Dezember".
  const day = (before: string | undefined, d: string) => `${before ?? ''}${germanOrdinal(Number(d))}${/^(?:am|vom|zum|bis|seit|ab|dem|den|der|im)\s/i.test(before ?? '') ? 'en' : 'er'}`;
  const BEFORE = String.raw`((?<!\p{L})(?:am|vom|zum|bis|seit|ab|dem|den|der)\s+)?`;
  return text
    .replace(new RegExp(`${BEFORE}${START}(\\d{1,2})\\.\\s?(\\d{1,2})\\.\\s?(\\d{4})${END}`, 'giu'), (all, b, d, m, y) => (validDate(d, m) ? `${day(b, d)} ${DE_MONTHS[Number(m) - 1]} ${year(y, 'de')}` : all))
    // "am 23.12. um neun"; without such a word it could be a version number.
    .replace(/(?<!\p{L})((?:am|vom|zum|bis|seit|ab|dem|den|der)\s+)(\d{1,2})\.\s?(\d{1,2})\.(?!\d)(?=\s*(\S?))/giu, (all, b, d, m, next: string) => (validDate(d, m) ? `${day(b, d)} ${DE_MONTHS[Number(m) - 1]}${/^\p{Ll}/u.test(next) ? '' : '.'}` : all))
    .replace(new RegExp(`${BEFORE}${START}(\\d{1,2})\\.\\s?(${months})(?:\\s(\\d{4})(?!\\d))?`, 'giu'), (all, b, d, m, y) => (validDate(d, '1') ? `${day(b, d)} ${m}${y ? ` ${year(y, 'de')}` : ''}` : all))
    .replace(new RegExp(`((?:${months}|Jahre?s?|seit|Anno)\\s)(\\d{4})(?![\\d.,]\\d|\\d)`, 'giu'), (_, b, y) => b + year(y, 'de'))
    .replace(new RegExp(`${START}(\\d{1,2}):(\\d\\d)(?:\\sUhr)?${END}`, 'g'), (all, h, m) => (validTime(h, m) ? `${joined(german(Number(h)))} Uhr${Number(m) ? ` ${german(Number(m))}` : ''}` : all))
    .replace(/(?<![\d.,])(\d{1,12}),(\d\d) (Euro|Dollar|Pfund)/g, (_, a, c, unit) => `${joined(whole(a, german))} ${unit}${Number(c) ? ` ${german(Number(c))}` : ''}`)
    .replace(/\d+(?:\.\d+)+/g, (v) => v.split('.').map((d) => whole(d, german)).join(' Punkt '))
    .replace(/(\d+),(\d+)/g, (_, a, b) => `${whole(a, german)} Komma ${[...b].map((d) => german(Number(d))).join(' ')}`)
    .replace(/(?<![\d\p{L}])1(?= (\p{L}+))/gu, (_, next: string) => one(next))
    .replace(/\d+/g, (d) => whole(d, german));
}

function englishText(text: string): string {
  const months = EN_MONTHS.join('|');
  return text
    .replace(new RegExp(`(${months}) (\\d{1,2})(?:st|nd|rd|th)?(,? \\d{4})?(?![\\d:]|[.,]\\d)`, 'gi'), (all, m, d, y) => (validDate(d, '1') ? `${m} ${englishOrdinal(Number(d))}${y ? `, ${year(y.replace(/\D/g, ''), 'en')}` : ''}` : all))
    .replace(new RegExp(`(?<![\\d.,])(\\d{1,2})(?:st|nd|rd|th)?( (?:${months}))( \\d{4})?(?!\\d)`, 'gi'), (all, d, m, y) => (validDate(d, '1') ? `${englishOrdinal(Number(d))}${m}${y ? ` ${year(y.trim(), 'en')}` : ''}` : all))
    .replace(/(?<![\d.,])(\d{1,4})(?:st|nd|rd|th)\b/gi, (_, d) => englishOrdinal(Number(d)))
    .replace(new RegExp(`((?:${months}|years?|since|in|by|until|from) )((?:1[1-9]|20)\\d\\d)(?!\\d|[.,]\\d)(?! \\p{L}+s(?!\\p{L}))`, 'giu'), (_, b, y) => b + year(y, 'en'))
    .replace(new RegExp(`${START}(\\d{1,2}):(\\d\\d)(\\s?[ap]\\.?m\\b)?${END}`, 'gi'), (all, h, m, half) =>
      validTime(h, m) ? `${english(Number(h))}${Number(m) ? ` ${m.startsWith('0') ? 'oh ' : ''}${english(Number(m))}` : half ? '' : " o'clock"}${half ? ` ${half.trim()}` : ''}` : all)
    .replace(/(?<![\d.,])(\d{1,12})\.(\d\d) (euro|dollar|pound)s/g, (_, a, c, unit) => {
      const small = Number(c) ? `${english(Number(c))} ${unit === 'pound' ? 'pence' : Number(c) === 1 ? 'cent' : 'cents'}` : '';
      return a === '0' && small ? small : `${whole(a, english)} ${unit}${a === '1' ? '' : 's'}${small && ` and ${small}`}`;
    })
    .replace(/(?<![\d.,])1 (euro|dollar|pound)s\b/g, 'one $1')
    .replace(/\d+(?:\.\d+){2,}/g, (v) => v.split('.').map((d) => whole(d, english)).join(' point '))
    .replace(/(\d+)\.(\d+)/g, (_, a, b) => `${whole(a, english)} point ${[...b].map((d) => english(Number(d))).join(' ')}`)
    .replace(/\d+/g, (d) => whole(d, english));
}

/** Write the numbers of a text as words. Languages other than German and English come back unchanged. */
export function numbersAsWords(text: string, lang: string): string {
  if (lang !== 'de' && lang !== 'en') return text;
  const de = lang === 'de';
  const [minus, to, times] = de ? ['minus', 'bis', 'mal'] : ['minus', 'to', 'times'];
  const s = text
    // 2026-12-23 becomes an ordinary date, which is written out below.
    .replace(/(?<![\d-])(\d{4})-(\d\d)-(\d\d)(?![\d-])/g, (all, y, m, d) => (!validDate(d, m) ? all : de ? `${Number(d)}. ${DE_MONTHS[Number(m) - 1]} ${y}` : `${EN_MONTHS[Number(m) - 1]} ${Number(d)}, ${y}`))
    .replace(/\d+(?:-\d+){2,}/g, (group) => group.replaceAll('-', ', '))
    .replace(/(\d+) - (?=(\d+))/g, (_, a, b) => `${a} ${Number(b) > Number(a) ? to : minus} `)
    .replace(/(\d)(?:-|\s?–\s?)(?=\d)/g, `$1 ${to} `)
    .replace(/(^|[\s(])[-−](?=\d)/g, `$1${minus} `)
    .replace(/(\d)\s?[x×]\s?(?=\d)/g, `$1 ${times} `)
    .replace(/(\d)x(?!\p{L})/gu, `$1 ${times}`)
    .replace(/(\d)\/(?=\d)/g, '$1 ')
    // Letters and digits apart, so that "MP3" does not become "MPdrei"; "80er" and "21st" stay whole.
    .replace(/(\p{L})-?(?=\d)/gu, '$1 ')
    .replace(de ? /(\d)-?(?=\p{L})(?!(?:er|ern|fach|mal)(?!\p{L}))/gu : /(\d)-?(?=\p{L})(?!(?:st|nd|rd|th)(?!\p{L}))/gu, '$1 ');
  return de ? germanText(s) : englishText(s);
}
