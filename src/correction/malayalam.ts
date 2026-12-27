/*
 * Lets the parser read Malayalam. With translation off, Whisper writes
 * Malayalam speech in Malayalam script; this turns it into the English
 * the parser understands, without the meaning-level rewrite of Whisper's
 * translate mode (which mangles names and emails):
 *
 *   "എന്റെ പേര് വേണു ആണ്" → "my name Venu is"   → firstName "Venu"
 *   "ഫോൺ നമ്പർ ഒമ്പത് എട്ട് …" → "phone number nine eight …"
 *
 * 1. Field words, connecting words, numbers and months become English.
 * 2. Every other Malayalam word (names, places) is transliterated to the
 *    Latin spelling Keralites usually use: വേണു → "Venu".
 */

const MALAYALAM = /[\u0D00-\u0D7F]/
export const hasMalayalam = (text: string) => MALAYALAM.test(text)

/** Malayalam (and Malayalam-script English) words the parser needs in English. */
const WORDS: [string[], string][] = [
  // Field names.
  [['ഫസ്റ്റ് നെയിം', 'ആദ്യ പേര്'], 'first name'],
  [['ലാസ്റ്റ് നെയിം', 'സർനെയിം', 'സർ നെയിം', 'കുടുംബപ്പേര്'], 'last name'],
  [['ജനനത്തീയതി', 'ജനന തീയതി', 'ജനനതീയതി', 'ഡേറ്റ് ഓഫ് ബർത്ത്'], 'date of birth'],
  [['ജന്മദിനം', 'ബർത്ത്ഡേ'], 'birthday'],
  [['ഇമെയിൽ', 'ഈമെയിൽ', 'ഇ-മെയിൽ', 'ഇമെയിൽ ഐഡി', 'മെയിൽ ഐഡി'], 'email'],
  [['ഫോൺ നമ്പർ', 'ഫോൺ നമ്പര്', 'ഫോൺനമ്പർ'], 'phone number'],
  [['മൊബൈൽ നമ്പർ', 'മൊബൈൽ നമ്പര്'], 'mobile number'],
  [['ഫോൺ'], 'phone'],
  [['മൊബൈൽ'], 'mobile'],
  [['വിലാസം', 'മേൽവിലാസം', 'അഡ്രസ്', 'അഡ്രസ്സ്'], 'address'],
  [['പേര്', 'പേരു്', 'പേരു', 'നെയിം'], 'name'],
  // Joining words. Malayalam puts the verb last ("my name Venu is");
  // the parser ends a name at "is".
  [['എന്റെ', 'എൻ്റെ', 'എന്‍റെ'], 'my'],
  [['ആണ്', 'ആണു', 'ആകുന്നു'], 'is'],
  [['ഞാൻ', 'ഞാന്‍'], "I'm"],
  [['മാറ്റുക', 'മാറ്റണം', 'മാറ്റൂ'], 'change'],
  [['ആക്കുക', 'ആക്കണം', 'ആക്കൂ'], 'to'],
  // "Ashok എന്ന് ആണ്" = "it's Ashok": turned into the Manglish particles
  // that stripParticles() removes.
  [['എന്നാണ്', 'എന്നാണു', 'എന്നാ'], 'ennanu'],
  [['എന്ന്', 'എന്നു', 'എന്ന'], 'ennu'],
  [['വിളിക്കും', 'വിളിക്കുന്നു'], 'vilikkum'],
  [['പറയും', 'പറയുന്നു'], 'parayum'],
  // Voice commands (routeTranscript.ts).
  [['അടുത്തത്', 'അടുത്തതു', 'അടുത്ത', 'നെക്സ്റ്റ്'], 'next'],
  [['ഫീൽഡ്'], 'field'],
  [['പുറകോട്ട്', 'പിന്നോട്ട്', 'ബാക്ക്'], 'back'],
  [['മുമ്പത്തെ', 'മുൻപത്തെ'], 'previous'],
  [['മായ്ക്കുക', 'മായ്ക്കൂ', 'മായ്ച്ചു കളയുക', 'ക്ലിയർ'], 'clear'],
  [['അൺഡു'], 'undo'],
  // Spoken email and phone symbols.
  [['അറ്റ് ദ റേറ്റ്', 'അറ്റ്'], 'at'],
  [['ഡോട്ട്', 'ഡോട്', 'പുള്ളി'], 'dot'],
  [['അണ്ടർസ്കോർ'], 'underscore'],
  [['ഹൈഫൻ'], 'hyphen'],
  [['ജിമെയിൽ', 'ജി മെയിൽ'], 'gmail'],
  [['യാഹൂ'], 'yahoo'],
  [['ഹോട്ട്മെയിൽ'], 'hotmail'],
  [['കോം'], 'com'],
  [['പ്ലസ്'], 'plus'],
  [['ഡബിൾ'], 'double'],
  [['ട്രിപ്പിൾ'], 'triple'],
  // Numbers, as English words so runs become digits (normalize.ts).
  [['പൂജ്യം', 'സീറോ'], 'zero'],
  [['ഒന്ന്', 'ഒന്നു', 'വൺ'], 'one'],
  [['രണ്ട്', 'രണ്ടു'], 'two'],
  [['മൂന്ന്', 'മൂന്നു', 'ത്രീ'], 'three'],
  [['നാല്', 'നാലു'], 'four'],
  [['അഞ്ച്', 'അഞ്ചു', 'ഫൈവ്'], 'five'],
  [['ആറ്', 'ആറു', 'സിക്സ്'], 'six'],
  [['ഏഴ്', 'ഏഴു', 'സെവൻ'], 'seven'],
  [['എട്ട്', 'എട്ടു', 'എയ്റ്റ്'], 'eight'],
  [['ഒമ്പത്', 'ഒൻപത്', 'ഒമ്പതു', 'നൈൻ'], 'nine'],
  [['പത്ത്', 'പത്തു'], 'ten'],
  // English letters as written in Malayalam: "എം ജി റോഡ്" → "M G road".
  // Single-character ones (എ, ഇ, ഒ, ഐ) are left out: they're also words.
  ...(
    [
      ['ബി', 'B'], ['സി', 'C'], ['ഡി', 'D'], ['എഫ്', 'F'], ['ജി', 'G'], ['എച്ച്', 'H'],
      ['ജെ', 'J'], ['കെ', 'K'], ['എൽ', 'L'], ['എം', 'M'], ['എൻ', 'N'], ['പി', 'P'],
      ['ക്യു', 'Q'], ['ആർ', 'R'], ['എസ്', 'S'], ['ടി', 'T'], ['യു', 'U'], ['വി', 'V'],
      ['ഡബ്ല്യു', 'W'], ['എക്സ്', 'X'], ['വൈ', 'Y'], ['സെഡ്', 'Z'],
    ] as const
  ).map(([ml, en]): [string[], string] => [[ml], en]),
  // Address words said in English.
  [['റോഡ്'], 'Road'],
  [['ജംഗ്ഷൻ', 'ജംക്ഷൻ'], 'Junction'],
  [['ഹൗസ്'], 'House'],
  [['ഫ്ലാറ്റ്'], 'Flat'],
  [['സ്ട്രീറ്റ്'], 'Street'],
  [['പോസ്റ്റ്'], 'Post'],
  [['പിൻ', 'പിൻകോഡ്'], 'PIN'],
  [['നഗർ'], 'Nagar'],
  // Months.
  [['ജനുവരി'], 'January'],
  [['ഫെബ്രുവരി'], 'February'],
  [['മാർച്ച്'], 'March'],
  [['ഏപ്രിൽ'], 'April'],
  [['മേയ്', 'മെയ്'], 'May'],
  [['ജൂൺ'], 'June'],
  [['ജൂലൈ'], 'July'],
  [['ഓഗസ്റ്റ്', 'ആഗസ്റ്റ്'], 'August'],
  [['സെപ്റ്റംബർ'], 'September'],
  [['ഒക്ടോബർ'], 'October'],
  [['നവംബർ'], 'November'],
  [['ഡിസംബർ'], 'December'],
]

// Longest first, so "ഫോൺ നമ്പർ" wins over "ഫോൺ".
const PHRASES = WORDS.flatMap(([ml, en]) => ml.map((m) => [m, en] as const)).sort(
  (a, b) => b[0].length - a[0].length,
)
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
// \b doesn't work for Malayalam, so match whole words with lookarounds.
const PHRASE_RE = new RegExp(
  `(?<![\\p{L}\\p{M}])(?:${PHRASES.map(([m]) => escapeRe(m)).join('|')})(?![\\p{L}\\p{M}])`,
  'gu',
)
const PHRASE_MAP = new Map<string, string>(PHRASES)

// Malayalam written in Latin letters ("Manglish"). Only used when the
// phrase clearly is Manglish, since "Peru" is also a name.
const MANGLISH: Record<string, string> = {
  ente: 'my',
  ende: 'my',
  peru: 'name',
  per: 'name',
  aanu: 'is',
  aan: 'is',
  njan: "I'm",
  njaan: "I'm",
}
const MANGLISH_MARKER = /\b(?:ente|ende|njan|njaan)\b/i

// Manglish quoting words after a value: "Ashok enn aan", "Ashok ennanu",
// "Venu ennu vilikkum" all mean "it's Ashok" / "called Venu".
const QUOTE = new Set(
  'en enn ennu enu enna ena ennan ennaan ennanu ennaanu enanu ennano ennaa ennum'.split(' '),
)
// Also English words or names ("Ena Street", the letter "en"): only
// dropped when a word from AFTER_QUOTE follows ("Ashok en aan").
const AMBIGUOUS = new Set('en ena enna enu'.split(' '))
// Words that can follow it: "is", "(they) call", "(they) say".
const AFTER_QUOTE = new Set(
  'aan aanu anu aa ann aane aanallo is vilikkum vilikunnu vilikkunnu parayum parayunnu'.split(' '),
)
// "is" on its own after a value: "Ashok aanu". Not "anu", which is a name.
const TRAILING_IS = new Set('aan aanu aane aanallo'.split(' '))

/**
 * Drop Manglish particles that follow a value, so they don't become part
 * of it: "Ashok enn aan" → "Ashok", "my name is Ashok ennanu, …" → "my
 * name is Ashok, …". A particle at the very start is left alone.
 */
export function stripParticles(text: string): string {
  const parts = text.split(/(\s+|[,.!?;:]+)/).filter((p) => p !== '')
  const isWord = (p: string | undefined) => !!p && /\S/.test(p) && !/^[,.!?;:]+$/.test(p)
  const words = parts.filter(isWord).map((w) => w.toLowerCase())
  // Nothing but particles ("enn aan"): nothing was said. "Anu" alone is a name.
  const particle = (w: string) => QUOTE.has(w) || AFTER_QUOTE.has(w)
  if (words.length && words.every(particle) && words.some((w) => w !== 'anu' && !AMBIGUOUS.has(w))) return ''

  const out: string[] = []
  let afterWord = false
  let quoted = false
  parts.forEach((part, i) => {
    if (!isWord(part)) {
      if (/[,.!?;:]/.test(part)) {
        quoted = false
        afterWord = false
      }
      out.push(part)
      return
    }
    const w = part.toLowerCase()
    // Last word of the phrase, or of a clause ("Ashok aanu, …").
    const rest = parts.slice(i + 1)
    const ends = !rest.some(isWord) || /[,.!?;:]/.test(rest.find((p) => !/^\s+$/.test(p)) ?? '')
    const next = rest.find(isWord)?.toLowerCase()
    if (afterWord && QUOTE.has(w) && (!AMBIGUOUS.has(w) || AFTER_QUOTE.has(next ?? ''))) {
      quoted = true
      return
    }
    if (quoted && AFTER_QUOTE.has(w)) return
    if (afterWord && !quoted && TRAILING_IS.has(w) && ends) return
    quoted = false
    afterWord = true
    out.push(part)
  })
  return out
    .join('')
    .replace(/\s+([,.!?;:])/g, '$1')
    .replace(/\s+/g, ' ')
    .trim()
}

/* -------------------------------------------------------- transliteration */

const VOWELS: Record<string, string> = {
  'അ': 'a', 'ആ': 'a', 'ഇ': 'i', 'ഈ': 'ee', 'ഉ': 'u', 'ഊ': 'oo', 'ഋ': 'ru',
  'എ': 'e', 'ഏ': 'e', 'ഐ': 'ai', 'ഒ': 'o', 'ഓ': 'o', 'ഔ': 'au',
}
const SIGNS: Record<string, string> = {
  'ാ': 'a', 'ി': 'i', 'ീ': 'ee', 'ു': 'u', 'ൂ': 'oo', 'ൃ': 'ru',
  'െ': 'e', 'േ': 'e', 'ൈ': 'ai', 'ൊ': 'o', 'ോ': 'o', 'ൌ': 'au', 'ൗ': 'au',
}
// Consonant clusters with their own usual spelling, longest first.
const CLUSTERS: [string, string][] = [
  ['ന്റ', 'nt'],
  ['ൻ്റ', 'nt'],
  ['റ്റ', 'tt'],
  ['ങ്ങ', 'ng'],
  ['ഞ്ഞ', 'nj'],
  ['ക്ഷ', 'ksh'],
  ['ത്ത', 'tth'],
  ['ച്ച', 'ch'],
  ['ശ്ര', 'sr'],
]
const CONSONANTS: Record<string, string> = {
  'ക': 'k', 'ഖ': 'kh', 'ഗ': 'g', 'ഘ': 'gh', 'ങ': 'ng', 'ച': 'ch', 'ഛ': 'chh',
  'ജ': 'j', 'ഝ': 'jh', 'ഞ': 'nj', 'ട': 't', 'ഠ': 'th', 'ഡ': 'd', 'ഢ': 'dh',
  'ണ': 'n', 'ത': 'th', 'ഥ': 'th', 'ദ': 'd', 'ധ': 'dh', 'ന': 'n', 'പ': 'p',
  'ഫ': 'ph', 'ബ': 'b', 'ഭ': 'bh', 'മ': 'm', 'യ': 'y', 'ര': 'r', 'റ': 'r',
  'ല': 'l', 'ള': 'l', 'ഴ': 'zh', 'വ': 'v', 'ശ': 'sh', 'ഷ': 'sh', 'സ': 's', 'ഹ': 'h',
}
// Chillu letters: consonants with no vowel.
const CHILLU: Record<string, string> = {
  'ൺ': 'n', 'ൻ': 'n', 'ർ': 'r', 'ൽ': 'l', 'ൾ': 'l', 'ൿ': 'k',
}
const VIRAMA = '്'
const ZW = /[\u200C\u200D]/g

/** One Malayalam word in Latin letters: "വേണുഗോപാൽ" → "venugopal". */
export function transliterate(word: string): string {
  const s = word.replace(ZW, '')
  let out = ''
  for (let i = 0; i < s.length; ) {
    const ch = s[i]
    const cluster = CLUSTERS.find(([c]) => s.startsWith(c, i))
    const consonant = cluster ? cluster[1] : CONSONANTS[ch]
    if (consonant !== undefined) {
      i += cluster ? cluster[0].length : 1
      out += consonant
      const next = s[i]
      if (next !== undefined && SIGNS[next] !== undefined) {
        out += SIGNS[next]
        i++
      } else if (next === VIRAMA) {
        // A virama joins to the next consonant, or ends the word silently
        // ("അശോക്" → "ashok").
        i++
      } else {
        out += 'a'
      }
      continue
    }
    if (VOWELS[ch] !== undefined) out += VOWELS[ch]
    else if (CHILLU[ch] !== undefined) out += CHILLU[ch]
    else if (ch === 'ം') out += 'm'
    else if (ch === 'ഃ') out += 'h'
    else if (ch >= '൦' && ch <= '൯') out += String(ch.charCodeAt(0) - 0x0d66)
    else if (ch !== VIRAMA && !SIGNS[ch]) out += ch
    i++
  }
  return out
}

const capitalise = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)

/**
 * Malayalam (or Manglish) phrase → English-ish text for the parser, plus
 * the words that had to be transliterated (names, places, and anything
 * not in the word list). English text passes through unchanged.
 */
export function readMalayalam(text: string): { text: string; transliterated: string[] } {
  let out = text
  if (MANGLISH_MARKER.test(out)) {
    out = out.replace(/\b[a-z]+\b/gi, (w) => MANGLISH[w.toLowerCase()] ?? w)
  }
  if (!hasMalayalam(out)) return { text: stripParticles(out), transliterated: [] }
  out = out.replace(PHRASE_RE, (m) => ` ${PHRASE_MAP.get(m)!} `)
  // Whatever Malayalam is left is names and places.
  const transliterated: string[] = []
  out = out.replace(/[\u0D00-\u0D7F\u200C\u200D]+/g, (w) => {
    const latin = capitalise(transliterate(w))
    transliterated.push(latin)
    return latin
  })
  // Malayalam punctuation is ASCII already; tidy spacing from the swaps.
  const tidy = out
    .replace(/\s+([,.!?])/g, '$1')
    .replace(/\s+/g, ' ')
    .trim()
  return { text: stripParticles(tidy), transliterated }
}

export const fromMalayalam = (text: string) => readMalayalam(text).text
