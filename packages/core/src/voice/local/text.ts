/**
 * Getting text ready for Mercury's own voice: which language is it, how are signs and abbreviations
 * spoken, and where can it be cut. The speech model reads letters well, but guesses at signs: it says
 * "K" for the euro sign and nonsense for "$1,250.75", so those are written out first.
 */
import { numbersAsWords } from './numbers.js';

/** The languages the speech model knows. It ends the process on any other code. */
const LANGUAGES = new Set('en ko ja ar bg cs da de el es et fi fr hi hr hu id it lt lv nl pl pt ro ru sk sl sv tr uk vi'.split(' '));

/** A language code the model accepts: `de-AT` becomes `de`, anything it does not know `na`. */
export function modelLanguage(lang: string | undefined): string {
  const base = (lang ?? '').toLowerCase().split(/[-_]/)[0]!;
  return LANGUAGES.has(base) ? base : 'na';
}

/** Small words that give a language away. Words shared by several languages count for each of them. */
const COMMON: Record<string, string> = {
  en: 'the and is are you of to in that it for with this was have not on be your can what',
  de: 'der die das und ist nicht ich du sie wir ein eine mit für auf den dem zu von es im wie auch oder kann hier',
  fr: 'le la les et est une des vous pas que pour dans je nous sur avec ce il elle qui du au sont',
  es: 'el la los las y es una que de en por para con no se del como pero más está usted muy',
  it: 'il la che di è e un una per non con sono del della gli questo come più anche nel si',
  pt: 'o a os as e é um uma que de em para com não do da por mais como você está são no na',
  nl: 'de het een en is niet van ik je dat op te voor met zijn ook maar aan wordt deze naar',
  pl: 'i w nie to jest się na z że do jak ale czy co tak od po dla są przez',
  sv: 'och att det är en som på för inte med jag den ett av till har kan om vi från',
  da: 'og at det er en som på for ikke med jeg den et af til har kan om vi fra',
  cs: 'a je se na to že v s do jak ale by si jsem nebo jsou pro za ještě také',
  sk: 'a je sa na to že v s do ako ale by si som alebo sú pre za ešte tiež',
  fi: 'ja on ei se että hän olen mutta tämä kun niin myös ovat oli minä kuin joka sen voi',
  hu: 'a az és hogy nem is egy van ez de meg volt csak mint már vagy lehet ezt nagyon',
  tr: 've bir bu için da de ne ile çok daha gibi var ama olarak değil mi ben sen en',
  ro: 'și în este nu că la un o cu pe de din mai care sunt pentru sau ce fi acest',
  id: 'yang dan di ini itu dengan untuk tidak dari dalam akan pada juga saya ke adalah bisa ada atau',
  vi: 'và là của có không cho một được trong với này người các đã tôi những để khi',
  hr: 'i je u se na da za su ne što kao ali nije ili od sam smo može kako samo',
  sl: 'in je v se na da za so ne kot ali ni pa od sem smo lahko kako samo tudi',
  et: 'ja on ei see et ta ma mis kui aga oli nii ka selle võib või kes mida',
  lv: 'un ir es ka uz ar no par kas tas bet vai nav to kā var arī pie',
  lt: 'ir yra kad ne į su tai iš kaip bet ar aš jis buvo per labai gali už',
};
const WORDS = Object.entries(COMMON).map(([lang, words]) => [lang, new Set(words.split(' '))] as const);

/** Letters that point to one language more than any word does. */
const LETTERS: [RegExp, string][] = [
  [/[äöüß]/g, 'de'], [/ß/g, 'de'], [/[ñ¿¡]/g, 'es'], [/[ãõ]/g, 'pt'], [/[œêëîï]/g, 'fr'], [/[łąęśźż]/g, 'pl'], [/[řěů]/g, 'cs'], [/[ľĺŕô]/g, 'sk'],
  [/[őű]/g, 'hu'], [/[ğış]/g, 'tr'], [/[șțăş]/g, 'ro'], [/å/g, 'sv'], [/[øæå]/g, 'da'], [/[đơưạảấầẩậắằẳặẹẻẽếềểệỉịọỏốồổộớờởợụủứừửựỳỵỷỹ]/g, 'vi'], [/[āēīūģķļņ]/g, 'lv'], [/[ėįųū]/g, 'lt'],
];

/**
 * The language of a text, or `hint` when the text is too short to tell. Other alphabets are decided by
 * their letters, the Latin one by small words. `na` is an alphabet the voice cannot read, like Chinese.
 */
export function detectLanguage(text: string, hint?: string): string {
  const s = text.slice(0, 3000).toLowerCase();
  const count = (re: RegExp): number => (s.match(re) ?? []).length;
  const latin = count(/\p{Script=Latin}/gu);
  const kana = count(/[\p{Script=Hiragana}\p{Script=Katakana}]/gu);
  const others: [string, number][] = [
    ['ko', count(/\p{Script=Hangul}/gu)], ['ar', count(/\p{Script=Arabic}/gu)], ['hi', count(/\p{Script=Devanagari}/gu)], ['el', count(/\p{Script=Greek}/gu)],
    ['ru', count(/\p{Script=Cyrillic}/gu)], ['ja', kana ? kana + count(/\p{Script=Han}/gu) : 0],
  ];
  const letters = count(/\p{L}/gu);
  if (letters && latin + others.reduce((sum, [, n]) => sum + n, 0) < letters / 2) return 'na';
  const [script, n] = others.reduce((a, b) => (b[1] > a[1] ? b : a));
  if (n > latin / 2) return script !== 'ru' ? script : count(/[іїєґ]/g) ? 'uk' : count(/[ыэё]/g) || !count(/ъ/g) ? 'ru' : 'bg';
  const words = s.match(/\p{L}+/gu) ?? [];
  const score = WORDS.map(([lang, set]): [string, number] => [
    lang,
    words.reduce((sum, w) => sum + (set.has(w) ? 1 : 0), 0) + LETTERS.reduce((sum, [re, l]) => sum + (l === lang ? Math.min(3, count(re)) : 0), 0),
  ]);
  const hinted = modelLanguage(hint);
  // A draw goes to the language the user works in, then to the order above.
  const [lang, best] = score.reduce((a, b) => (b[1] > a[1] || (b[1] === a[1] && b[0] === hinted) ? b : a));
  if (best >= 2 && best >= words.length / 25) return lang;
  if (hinted !== 'na') return hinted;
  return best ? lang : 'en';
}

interface Spoken {
  percent: string; and: string; euro: string; dollar: string; pound: string; degrees: string; plus: string; equals: string; at: string;
  short?: [RegExp, string][];
}

const SPOKEN: Record<string, Spoken> = {
  en: {
    percent: 'percent', and: 'and', euro: 'euros', dollar: 'dollars', pound: 'pounds', degrees: 'degrees', plus: 'plus', equals: 'equals', at: 'at',
    short: [[/\be\.\s?g\./gi, 'for example'], [/\bi\.\s?e\./gi, 'that is'], [/\betc\./gi, 'et cetera'], [/\bvs\./gi, 'versus'], [/\bapprox\./gi, 'approximately'], [/\bDr\.(?=\s)/g, 'Doctor'], [/\bMr\.(?=\s)/g, 'Mister'], [/\bMrs\.(?=\s)/g, 'Missis'], [/\bNo\.\s?(?=\d)/g, 'number ']],
  },
  de: {
    percent: 'Prozent', and: 'und', euro: 'Euro', dollar: 'Dollar', pound: 'Pfund', degrees: 'Grad', plus: 'plus', equals: 'gleich', at: 'ät',
    short: [
      [/\bz\.\s?B\./gi, 'zum Beispiel'], [/\bd\.\s?h\./gi, 'das heißt'], [/\bu\.\s?a\./g, 'unter anderem'], [/\bo\.\s?ä\./gi, 'oder ähnlich'], [/\bi\.\s?d\.\s?R\./gi, 'in der Regel'], [/\bz\.\s?T\./gi, 'zum Teil'],
      [/\busw\./gi, 'und so weiter'], [/\betc\./gi, 'et cetera'], [/\bbzw\./gi, 'beziehungsweise'], [/\bca\./gi, 'circa'], [/\bggf\./gi, 'gegebenenfalls'], [/\bevtl\./gi, 'eventuell'], [/\binkl\./gi, 'inklusive'], [/\bvgl\./gi, 'vergleiche'], [/\bmind\./gi, 'mindestens'],
      [/\bDr\.(?=\s)/g, 'Doktor'], [/\bNr\.\s?/g, 'Nummer '], [/\bStr\.(?=\s)/g, 'Straße'], [/\bMio\./g, 'Millionen'], [/\bMrd\./g, 'Milliarden'],
    ],
  },
  fr: { percent: 'pour cent', and: 'et', euro: 'euros', dollar: 'dollars', pound: 'livres', degrees: 'degrés', plus: 'plus', equals: 'égale', at: 'arobase' },
  es: { percent: 'por ciento', and: 'y', euro: 'euros', dollar: 'dólares', pound: 'libras', degrees: 'grados', plus: 'más', equals: 'igual a', at: 'arroba' },
  it: { percent: 'per cento', and: 'e', euro: 'euro', dollar: 'dollari', pound: 'sterline', degrees: 'gradi', plus: 'più', equals: 'uguale', at: 'chiocciola' },
  pt: { percent: 'por cento', and: 'e', euro: 'euros', dollar: 'dólares', pound: 'libras', degrees: 'graus', plus: 'mais', equals: 'igual a', at: 'arroba' },
  nl: { percent: 'procent', and: 'en', euro: 'euro', dollar: 'dollar', pound: 'pond', degrees: 'graden', plus: 'plus', equals: 'is gelijk aan', at: 'at' },
  pl: { percent: 'procent', and: 'i', euro: 'euro', dollar: 'dolarów', pound: 'funtów', degrees: 'stopni', plus: 'plus', equals: 'równa się', at: 'małpa' },
};

const AMOUNT = String.raw`(\d+(?:[.,]\d+)*)`;

/** Write signs out as words, expand abbreviations, and take out what is only made for the eye. */
export function spokenText(text: string, lang: string): string {
  const w = SPOKEN[lang];
  let s = text
    .replace(/```[\s\S]*?(?:```|$)/g, '\n')
    .replace(/!?\[([^\]]*)\]\([^)\s]*\)/g, '$1')
    .replace(/[`*~|]+/g, ' ')
    .replace(/^\s{0,3}(?:#{1,6}|>|[-+•·]|=+|-{3,})\s+/gm, '')
    .replace(/(?<![\p{L}\p{N}])_+|_+(?![\p{L}\p{N}])/gu, ' ')
    .replace(/(?:\p{Extended_Pictographic}|\p{Emoji_Modifier}|[\u{1F1E6}-\u{1F1FF}]|\u{200D}|\u{FE0F}|\u{20E3}|©|®|™)/gu, ' ');
  // 1,250.75 in English is one number; the voice would read two.
  if (lang === 'en') s = s.replace(/\b\d{1,3}(?:,\d{3})+(?!\d)/g, (n) => n.replaceAll(',', ''));
  else if (lang === 'de') s = s.replace(/\b\d{1,3}(?:\.\d{3})+(?![\d.])/g, (n) => n.replaceAll('.', ''));
  if (w) {
    for (const [re, word] of w.short ?? []) s = s.replace(re, word);
    for (const [sign, word] of [['€', w.euro], ['\\$', w.dollar], ['£', w.pound]] as const) {
      s = s.replace(new RegExp(`${sign}\\s?${AMOUNT}(\\s(?:thousand|million|billion|trillion)\\b)?`, 'g'), (_, n, size) => `${n}${size ?? ''} ${word}`).replace(new RegExp(`${AMOUNT}\\s?${sign}`, 'g'), `$1 ${word}`);
    }
    s = s
      .replaceAll('€', ` ${w.euro} `)
      .replace(/\s?%/g, ` ${w.percent}`)
      .replace(/\s?°\s?C\b/g, ` ${w.degrees} Celsius`).replace(/\s?°\s?F\b/g, ` ${w.degrees} Fahrenheit`).replace(/\s?°/g, ` ${w.degrees}`)
      .replace(/\s&\s/g, ` ${w.and} `)
      .replace(/(\d)\s?\+\s?(?=\d)/g, `$1 ${w.plus} `)
      .replace(/\s=\s/g, ` ${w.equals} `)
      .replace(/(?<=[\p{L}\p{N}])@(?=[\p{L}\p{N}])/gu, ` ${w.at} `);
  }
  return numbersAsWords(s, lang)
    .replace(/\s*(?:->|=>|[→⇒➜])\s*/g, ', ')
    .replace(/\s+[–—]\s+/g, ', ')
    .replace(/[<>{}\\^]/g, ' ')
    .replace(/[„“”«»"]/g, '')
    .replace(/[ \t]+/g, ' ')
    .replace(/ +([,.;:!?])/g, '$1')
    .trim();
}

/** Is there anything to say? A lone emoji or a row of dashes would come out as noise. */
export const speakable = (text: string): boolean => /[\p{L}\p{N}]/u.test(text);

/** Cut text into pieces of whole sentences, each at most `max` characters; a longer sentence is cut at a comma or a space. */
export function sentenceChunks(text: string, max: number): string[] {
  const out: string[] = [];
  let piece = '';
  const push = () => { if (speakable(piece)) out.push(piece.trim()); piece = ''; };
  const sentences = text.split(/\n+/).flatMap((line) => line.match(/.+?(?:[.!?…。！？]+["')\]]*(?=\s|$)|$)/gu) ?? []);
  for (let s of sentences.map((x) => x.trim()).filter(Boolean)) {
    while (s.length > max) {
      push();
      const head = s.slice(0, max);
      const comma = Math.max(head.lastIndexOf(', '), head.lastIndexOf('; '), head.lastIndexOf(': '));
      const cut = comma > max / 3 ? comma + 1 : head.lastIndexOf(' ') > max / 3 ? head.lastIndexOf(' ') : max;
      piece = s.slice(0, cut);
      push();
      s = s.slice(cut).trim();
    }
    if (piece && piece.length + 1 + s.length > max) push();
    // Lines without a full stop (list items, headings) still need a pause between them.
    piece = piece ? `${piece}${/[\p{L}\p{N})]$/u.test(piece) ? '.' : ''} ${s}` : s;
  }
  push();
  return out;
}
