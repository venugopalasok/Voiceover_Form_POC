export type FieldName =
  | 'firstName'
  | 'lastName'
  | 'email'
  | 'phone'
  | 'dateOfBirth'
  | 'address'

// "name" / "full name" fill both first and last name.
type Target = FieldName | 'fullName'

// Spoken phrases that name a field, longest first so "email address"
// wins over "email" and "address", and "first name" over "name".
const ALIASES: [string, Target][] = (
  [
    ['date of birth', 'dateOfBirth'],
    ['email address', 'email'],
    ['phone number', 'phone'],
    ['mobile number', 'phone'],
    ['home address', 'address'],
    ['family name', 'lastName'],
    ['first name', 'firstName'],
    ['given name', 'firstName'],
    ['last name', 'lastName'],
    ['full name', 'fullName'],
    ['birthday', 'dateOfBirth'],
    ['surname', 'lastName'],
    ['address', 'address'],
    ['born on', 'dateOfBirth'],
    ['e-mail', 'email'],
    ['mobile', 'phone'],
    ['email', 'email'],
    ['phone', 'phone'],
    ['name', 'fullName'],
    ['dob', 'dateOfBirth'],
  ] as [string, Target][]
).sort((a, b) => b[0].length - a[0].length)

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const ALIAS_RE = ALIASES.map(([a]) => escapeRe(a)).join('|')

// Polite openers and filler: "can you", "please", "okay so", ...
const FILLER =
  "(?:(?:please|can you|could you|would you|will you|can we|i want to|i'd like to|i would like to|i need to|let's|let me|now|ok|okay|so|and|also|actually|hey|um|uh|oh)\\s+)*"
// Verbs that mean "put this value in a field".
const EDIT_VERB =
  '(?:change|set|update|make|put|fill in|fill|enter|type|write|correct|fix|replace|use|add|edit)'
// Whose field. Not "your": "can you tell me your name?" is someone
// asking, not answering.
const OWNER = '(?:(?:my|the|our|his|her|their)\\s+)?'
// Words between the field name and the value: "to", "is", "should be", ...
// Each must be a whole word, or "is Ashok" would lose its "As" to "as",
// "is Tom" its "To" to "to", and "is Isabel" its "Is" to "is".
const CONNECTOR =
  "(?:\\s*(?:(?:to be|should be|would be|will be|must be|needs to be|has to be|to|as|is|was|it's|equals|into|with)\\b|'s\\b|[=:,-]))*"
const TAIL = '[\\s.,!?]*(?:please|thanks|thank you)?[\\s.,!?]*$'

/*
 * A field mention: "my email is", "first name", "change my phone to",
 * "the address:". It has to start the sentence or follow punctuation,
 * a joining word, "my/the" or an edit verb, so a field word inside a
 * value ("5 Phone Lane") isn't mistaken for a new field.
 */
const MENTION = new RegExp(
  `(?:^|[,.;!?]\\s*|\\b(?:and|also|plus|then|so)\\s+)\\s*${FILLER}(?:${EDIT_VERB}\\s+)?${OWNER}(${ALIAS_RE})\\b${CONNECTOR}\\s*` +
    `|\\b(?:my|the|our)\\s+(${ALIAS_RE})\\b${CONNECTOR}\\s*` +
    `|\\b${EDIT_VERB}\\s+${OWNER}(${ALIAS_RE})\\b${CONNECTOR}\\s*`,
  'gi',
)

// "[please] set Alex as my first name"
const REVERSE = new RegExp(
  `^\\s*${FILLER}${EDIT_VERB}\\s+(.+?)\\s+(?:as|for|in|into|to|in the)\\s+${OWNER}(${ALIAS_RE})${TAIL}`,
  'i',
)

// "Hi, I'm Venu Gopal", "this is Venu", "call me Venu". The name itself
// must be capitalised (Whisper capitalises names), so "I'm calling
// about..." or "I am 30" don't count.
const INTRO =
  /(?:^|[,.!?]\s*|\b(?:hi|hello|hey|yes|yeah|so|and|well)\b[,!]?\s+)(?:[Ii]'m|[Ii] am|[Tt]his is|[Ii]t's|[Cc]all me|[Mm]y name's)\s+(\p{Lu}[\p{L}'-]*(?:\s+\p{Lu}[\p{L}'-]*){0,3})/u

const LOOKS_LIKE_REQUEST = new RegExp(`^\\s*${FILLER}${EDIT_VERB}\\b`, 'i')

const targetForAlias = (alias: string) =>
  ALIASES.find(([a]) => a === alias.toLowerCase())![1]

// Where a value stops: the start of small talk after it.
// "venu at gmail dot com and I'm calling about..." / "...com. Thanks!"
const CHATTER_START =
  "(?:i|i'm|i've|i'd|i'll|im|it|it's|that|this|we|you|please|thanks|thank|hope|bye|cheers|nice|so|and|but)\\b"
const VALUE_END = new RegExp(
  `(?:\\s*,?\\s+(?:and|but|so)\\s+(?=(?:i|i'm|i've|i'd|i'll|im|it|it's|that|we|you|please|thanks|thank)\\b)` +
    `|[.!?,;]+\\s+(?=${CHATTER_START})` +
    `|[\\s,]+(?:please|thanks|thank you|cheers)\\b)`,
  'i',
)

// Words that can't be part of a name; a name stops at the first of these.
const NOT_NAME = new Set(
  "and but so or i i'm im i've i'd from who my the a please thanks thank nice also here calling speaking okay ok is was".split(
    ' ',
  ),
)

const SPELLABLE = new Set<Target>(['firstName', 'lastName', 'fullName', 'address'])

/**
 * Cut a field's value out of what followed its mention. Spelled-out
 * letters are applied first, so "Ashok, that's A-S-H-O-K" isn't cut at
 * ", that's" as small talk.
 */
function trimValue(target: Target, raw: string): string {
  if (SPELLABLE.has(target)) {
    const { rest, spelled } = takeSpelling(raw)
    if (spelled.length) return applySpelling(trimSpoken(target, rest), spelled)
  }
  return trimSpoken(target, raw)
}

function trimSpoken(target: Target, raw: string): string {
  let value = raw
  const end = VALUE_END.exec(value)
  if (end) value = value.slice(0, end.index)
  // Emails and phone numbers never contain a comma, so one ends them.
  if (target === 'email' || target === 'phone') value = value.split(/[,;]/)[0]
  value = value.replace(/[\s,;:]*(?:\b(?:and|also|plus|then|so|um|uh)\b)?[\s,;:.!?]*$/i, '')

  if (target === 'firstName' || target === 'lastName' || target === 'fullName') {
    const words: string[] = []
    for (const w of value.split(/[,.!?;]/)[0].trim().split(/\s+/)) {
      // A capital "A" in a name is an initial ("A K Ashok"), not "a".
      if (!w || (NOT_NAME.has(w.toLowerCase()) && w !== 'A')) break
      words.push(w)
    }
    value = words.slice(0, target === 'fullName' ? 4 : 3).join(' ')
  }
  return value.trim()
}

export type FieldMention = {
  field: FieldName
  /** What was said for this field, before cleanup. Empty if no value was given. */
  spoken: string
}

/** "Venu Gopal Asok" → first "Venu Gopal", last "Asok". */
function splitFullName(name: string): FieldMention[] {
  const words = name.split(/\s+/).filter(Boolean)
  if (words.length === 0) return [{ field: 'firstName', spoken: '' }]
  if (words.length === 1) return [{ field: 'firstName', spoken: words[0] }]
  return [
    { field: 'firstName', spoken: words.slice(0, -1).join(' ') },
    { field: 'lastName', spoken: words[words.length - 1] },
  ]
}

const expand = (target: Target, spoken: string): FieldMention[] =>
  target === 'fullName' ? splitFullName(spoken) : [{ field: target, spoken }]

/**
 * Find every field the speaker gave a value for, anywhere in the phrase.
 *   "Hi, my name is Venu Gopal and my email is venu at gmail dot com"
 *     → firstName "Venu", lastName "Gopal", email "venu at gmail dot com"
 *   "can you change my first name to Alex" → firstName "Alex"
 *   "please set Alex as my first name"     → firstName "Alex"
 *   "Hello, I'm Venu"                      → firstName "Venu"
 * Returns [] if no field is mentioned. Later mentions of the same field win.
 */
export function extractFields(text: string): FieldMention[] {
  const reverse = REVERSE.exec(text)
  if (reverse) return expand(targetForAlias(reverse[2]), trimValue(targetForAlias(reverse[2]), reverse[1]))

  const found: { target: Target; start: number; valueStart: number }[] = []
  MENTION.lastIndex = 0
  for (let m; (m = MENTION.exec(text)); ) {
    const alias = m[1] ?? m[2] ?? m[3]
    found.push({ target: targetForAlias(alias), start: m.index, valueStart: m.index + m[0].length })
    if (m[0].length === 0) MENTION.lastIndex++
  }

  const results: FieldMention[] = []
  // Full names are split at the end, once we know whether a last name
  // was also given separately.
  let fullName: string | null = null
  found.forEach((f, i) => {
    const raw = text.slice(f.valueStart, found[i + 1]?.start ?? text.length)
    const value = trimValue(f.target, raw)
    if (f.target === 'fullName') {
      if (value || fullName === null) fullName = value
    } else {
      results.push({ field: f.target, spoken: value })
    }
  })

  if (fullName === null && !found.some((f) => f.target === 'firstName')) {
    const intro = INTRO.exec(text)
    if (intro) {
      // "I'm Venu, V-E-N-U": apply a spelling that follows the name.
      const { spelled } = takeSpelling(text.slice(intro.index + intro[0].length))
      fullName = applySpelling(trimValue('fullName', intro[1]), spelled)
    }
  }

  if (fullName !== null) {
    const lastGiven = results.findLast((r) => r.field === 'lastName' && r.spoken)
    const firstGiven = results.some((r) => r.field === 'firstName' && r.spoken)
    if (lastGiven && !firstGiven) {
      // "My name is Venu Gopal … my last name is Ashok": the name given
      // first is the first name (minus the last name, if it was repeated).
      const words = (fullName as string).split(/\s+/).filter(Boolean)
      if (words.at(-1)?.toLowerCase() === lastGiven.spoken.toLowerCase()) words.pop()
      if (words.length) results.unshift({ field: 'firstName', spoken: words.join(' ') })
    } else {
      results.unshift(...splitFullName(fullName))
    }
  }

  // Keep the last value given for each field.
  const byField = new Map<FieldName, FieldMention>()
  for (const r of results) {
    if (r.spoken || !byField.has(r.field)) byField.set(r.field, r)
  }
  return [...byField.values()]
}

/**
 * True for phrases like "can you change it" that are clearly a request
 * rather than a value, so they shouldn't be typed into a field.
 */
export const looksLikeRequest = (text: string) => LOOKS_LIKE_REQUEST.test(text)

// Things people say between answers that are never a field's value.
// Real first names that double as words ("Will", "Sunny") aren't here.
const FILLER_PHRASES =
  /\b(?:thank you|thanks a lot|you know|i mean|hold on|let me see|let me think|let's see|one second|one moment|just a (?:second|moment)|that's it|that's all|go ahead|got it|all right|uh huh|mm hmm)\b/g
const FILLER_WORDS = new Set(
  'so um umm uh uhh uhm huh er erm ah ahh oh hmm hm mm mhm okay ok yeah yes yep yup no nope right alright well and also then now sure hi hello hey thanks bye wait sorry actually basically like anyway next done fine cool great good perfect'.split(
    ' ',
  ),
)

/**
 * True for a phrase made only of filler, like "So.", "Um, okay" or
 * "Yeah, thank you". These go nowhere rather than into an empty field.
 */
export function isFiller(text: string): boolean {
  const words = text
    .toLowerCase()
    .replace(/[’]/g, "'")
    .replace(FILLER_PHRASES, ' ')
    .replace(/[^\p{L}\p{N}'\s-]/gu, ' ')
    .split(/[\s-]+/)
    .filter(Boolean)
  return words.every((w) => FILLER_WORDS.has(w))
}

const NUMBER_WORDS: Record<string, string> = {
  zero: '0', oh: '0', o: '0', one: '1', two: '2', three: '3', four: '4',
  five: '5', six: '6', seven: '7', eight: '8', nine: '9',
}

const stripTrailingPunctuation = (s: string) => s.trim().replace(/[.,!?]+$/, '')

const titleCase = (s: string) =>
  s.toLowerCase().replace(/(^|[\s'-])\p{L}/gu, (m) => m.toUpperCase())

/* ---------------------------------------------------------------- email */

// Words around an email that are never part of it.
const EMAIL_STOP = new Set(
  "my is it's its it that's thats that the email e-mail address mail and yeah yes so please thanks thank you okay ok um uh er also".split(
    ' ',
  ),
)
const EMAIL_RE =
  /[a-z0-9](?:[a-z0-9._%+-]*[a-z0-9])?@[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*\.[a-z]{2,}/

const isSymbol = (t: string) => t === '.' || t === '_' || t === '-'
const isLocalWord = (t: string) => /^[a-z0-9._%+-]+$/.test(t) && !EMAIL_STOP.has(t)
const isDomainLabel = (t: string) => /^[a-z0-9-]+(?:\.[a-z0-9-]+)*$/.test(t)

/**
 * Find the email address in a phrase like "it's venu dot k at gmail dot
 * com, thanks", including spelled-out letters ("v e n u", "V-E-N-U").
 */
function toEmail(s: string): string {
  const spoken = s
    .toLowerCase()
    // "V-E-N-U" → "venu"
    .replace(/\b([a-z0-9])-(?=[a-z0-9]\b)/g, '$1')
    .replace(/\b(?:at sign|at)\b/g, ' @ ')
    .replace(/\b(?:dot|point)\b/g, ' . ')
    .replace(/\bunderscore\b/g, ' _ ')
    .replace(/\b(?:dash|hyphen)\b/g, ' - ')
    // Separate a typed "@" too, so both forms are handled the same way.
    .replace(/@/g, ' @ ')

  const tokens = spoken
    .split(/\s+/)
    .map((t) => t.replace(/^[,!?;:"'()]+|[,!?;:"'()]+$/g, ''))
    .map((t) => (t.length > 1 ? t.replace(/\.+$/, '') : t))
    .filter(Boolean)

  const at = tokens.indexOf('@')
  if (at === -1) return tokens.filter(isLocalWord).join('')

  // Walk left from "@" for the local part. Single letters chain (spelling);
  // a whole word only continues past a "." / "_" / "-".
  const local: string[] = []
  for (let i = at - 1; i >= 0; i--) {
    const t = tokens[i]
    const prev = local[0]
    if (isSymbol(t)) {
      if (!prev || isSymbol(prev)) break
    } else if (!isLocalWord(t)) {
      break
    } else if (prev && !isSymbol(prev) && t.length > 1 && prev.length > 1) {
      break // two whole words in a row: "contact venu at ..." keeps "venu"
    }
    local.unshift(t)
  }
  while (local.length && isSymbol(local[0])) local.shift()

  // Walk right for the domain: labels joined by dots.
  const domain: string[] = []
  for (let i = at + 1; i < tokens.length; i++) {
    const t = tokens[i]
    const prev = domain[domain.length - 1]
    if (t === '.') {
      if (!prev || prev === '.') break
    } else if (!isDomainLabel(t) || (prev && prev !== '.')) {
      break
    }
    domain.push(t)
  }
  while (domain.length && domain[domain.length - 1] === '.') domain.pop()

  const candidate = `${local.join('')}@${domain.join('')}`
  return EMAIL_RE.exec(candidate)?.[0] ?? candidate
}

/* ---------------------------------------------------------------- phone */

/**
 * Find the phone number in a phrase like "it's oh seven seven double one
 * 234 567, that's my mobile". Picks the longest run of digits, so stray
 * numbers in the chatter ("I have one at work") are ignored.
 */
function toPhone(s: string): string {
  const tokens = s
    .toLowerCase()
    .replace(/\bplus\b/g, '+')
    .replace(/\bdouble\s+(\w+)/g, '$1 $1')
    .replace(/\btriple\s+(\w+)/g, '$1 $1 $1')
    .split(/\s+/)
    .filter(Boolean)

  const runs: string[] = []
  let run = ''
  for (const raw of tokens) {
    // Punctuation after a token ("567," / "567.") ends the number there.
    const endsRun = /[,;.!?]$/.test(raw)
    const word = raw.replace(/[,;.!?]+$/, '')
    const digits =
      NUMBER_WORDS[word] ??
      (/^\+?[\d()\-.]*\d[\d()\-.]*$/.test(word) || (word === '+' && !run) ? word : null)
    if (digits === null) {
      if (run) runs.push(run)
      run = ''
      continue
    }
    // "+" only makes sense at the start of a number.
    run += run ? digits.replace(/\+/g, '') : digits
    if (endsRun) {
      runs.push(run)
      run = ''
    }
  }
  if (run) runs.push(run)

  // Keep a leading "+", drop every other non-digit.
  const clean = (r: string) => r.replace(/(?!^\+)\D/g, '')
  const digitCount = (r: string) => r.replace(/\D/g, '').length
  return runs.map(clean).sort((a, b) => digitCount(b) - digitCount(a))[0] ?? ''
}

/* ----------------------------------------------------------------- date */

const MONTHS: Record<string, number> = {
  january: 1, jan: 1, february: 2, feb: 2, march: 3, mar: 3, april: 4, apr: 4,
  may: 5, june: 6, jun: 6, july: 7, jul: 7, august: 8, aug: 8,
  september: 9, sept: 9, sep: 9, october: 10, oct: 10, november: 11, nov: 11,
  december: 12, dec: 12,
}
const MONTH_RE = Object.keys(MONTHS)
  .sort((a, b) => b.length - a.length)
  .join('|')

const ORDINALS: Record<string, number> = {
  first: 1, second: 2, third: 3, fourth: 4, fifth: 5, sixth: 6, seventh: 7,
  eighth: 8, ninth: 9, tenth: 10, eleventh: 11, twelfth: 12, thirteenth: 13,
  fourteenth: 14, fifteenth: 15, sixteenth: 16, seventeenth: 17,
  eighteenth: 18, nineteenth: 19, twentieth: 20, thirtieth: 30,
}

// 03/04/1990: US English reads month first, everyone else day first.
const DAY_FIRST =
  typeof navigator === 'undefined' || !/^en-US$/i.test(navigator.language ?? '')

const YEAR = "(\\d{4}|'?\\d{2})"
const DAY_MONTH_YEAR = new RegExp(
  `\\b(\\d{1,2})\\s+(?:of\\s+)?(${MONTH_RE})\\.?,?\\s+(?:of\\s+|in\\s+)?${YEAR}\\b`,
)
const MONTH_DAY_YEAR = new RegExp(
  `\\b(${MONTH_RE})\\.?\\s+(?:the\\s+)?(\\d{1,2}),?\\s+(?:of\\s+|in\\s+)?${YEAR}\\b`,
)
const ISO = /\b(\d{4})-(\d{1,2})-(\d{1,2})\b/
const NUMERIC = /\b(\d{1,2})[/.-](\d{1,2})[/.-](\d{4}|\d{2})\b/

function fullYear(y: string): number {
  const n = Number(y.replace("'", ''))
  if (y.replace("'", '').length === 4) return n
  const thisYear = new Date().getFullYear() % 100
  return n > thisYear ? 1900 + n : 2000 + n
}

function validDate(year: number, month: number, day: number): string | null {
  const thisYear = new Date().getFullYear()
  if (year < 1900 || year > thisYear || month < 1 || month > 12 || day < 1) return null
  const daysInMonth = new Date(year, month, 0).getDate()
  if (day > daysInMonth) return null
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${year}-${pad(month)}-${pad(day)}`
}

/**
 * Find a date of birth in a phrase like "it's the twelfth of March 1990,
 * I think" and return the YYYY-MM-DD a date input wants. Returns null if
 * there's no complete, real date (no guessing "31 February" into March).
 */
function toIsoDate(s: string): string | null {
  const t = s
    .toLowerCase()
    .replace(/\b(twenty|thirty)[\s-](first|second|third|fourth|fifth|sixth|seventh|eighth|ninth)\b/g,
      (_, tens: string, unit: string) => String((tens === 'twenty' ? 20 : 30) + ORDINALS[unit]))
    .replace(new RegExp(`\\b(${Object.keys(ORDINALS).join('|')})\\b`, 'g'), (w) => String(ORDINALS[w]))
    .replace(/(\d+)(?:st|nd|rd|th)\b/g, '$1')
    .replace(/\s+/g, ' ')

  let m = ISO.exec(t)
  if (m) return validDate(+m[1], +m[2], +m[3])

  m = DAY_MONTH_YEAR.exec(t)
  if (m) return validDate(fullYear(m[3]), MONTHS[m[2]], +m[1])

  m = MONTH_DAY_YEAR.exec(t)
  if (m) return validDate(fullYear(m[3]), MONTHS[m[1]], +m[2])

  m = NUMERIC.exec(t)
  if (m) {
    const a = +m[1]
    const b = +m[2]
    const dayFirst = a > 12 ? true : b > 12 ? false : DAY_FIRST
    return dayFirst
      ? validDate(fullYear(m[3]), b, a)
      : validDate(fullYear(m[3]), a, b)
  }
  return null
}

/* ------------------------------------------------------------- spelling */

/*
 * Names and addresses spelled out letter by letter: "my last name is
 * Ashok, A-S-H-O-K". Whisper writes the letters as "A-S-H-O-K",
 * "V, E, N, U" or "S U B R A M", and keeps "double L", "G for Goa",
 * "O'B-R-I-E-N" and "hyphen".
 */

// "that's V-E-N-U", "spelled A-S-H-O-K": words before a spelling, dropped
// along with it.
const SPELL_INTRO =
  /(?:[\s,.;:]*\b(?:that's|that is|thats|it's|it is|which is|spelled|spelt|spelling)(?:\s+as)?)*[\s,.;:]*$/i

const SYMBOL_WORDS: Record<string, string> = {
  hyphen: '-',
  dash: '-',
  apostrophe: "'",
}

// One letter of a spelling: "A", "O'B" (O'Brien), "O'".
const isLetterPart = (p: string) =>
  (p.replace(/'/g, '').length === 1 && /[a-z]/i.test(p)) || /^[a-z]'[a-z]$/i.test(p)

type Run = { start: number; end: number; word: string }

/**
 * Find letter-by-letter spellings. A spelling is letters joined by
 * hyphens or commas ("A-S-H-O-K", "V, E, N, U"), or at least four
 * spaced-out letters ("S U B R"). Fewer spaced letters, or letters
 * straight before a name ("A K Ashok"), are initials.
 */
function findSpelledRuns(s: string): Run[] {
  const tokens = [...s.matchAll(/\S+/g)].map((m) => {
    const raw = m[0]
    const lead = /^["(]*/.exec(raw)![0].length
    const core = raw.slice(lead).replace(/[,.;:!?")]+$/, '')
    const trailing = raw.slice(lead + core.length)
    const symbol = SYMBOL_WORDS[core.toLowerCase()]
    const parts = core.split('-')
    const isLetters = !symbol && core !== '' && parts.every(isLetterPart)
    return {
      start: m.index + lead,
      end: m.index + lead + core.length,
      core,
      symbol,
      isLetters,
      letterCount: core.replace(/[-']/g, '').length,
      hyphenated: parts.length > 1,
      comma: trailing.startsWith(','),
      // A full stop, question mark etc. ends a spelling.
      stops: /[.;:!?]/.test(trailing),
    }
  })
  type Tok = (typeof tokens)[number]
  const single = (t: Tok | undefined) => !!t?.isLetters && !t.hyphenated
  const wordChunk = (t: Tok) => t.isLetters && t.hyphenated && t.letterCount >= 3

  const runs: Run[] = []
  for (let i = 0; i < tokens.length; ) {
    if (!tokens[i].isLetters) {
      i++
      continue
    }
    let j = i
    let word = ''
    let letters = 0
    let joined = false
    for (; j < tokens.length; j++) {
      const t = tokens[j]
      if (t.symbol) word += t.symbol
      else if (t.isLetters) {
        word += t.core.replace(/-/g, '')
        letters += t.letterCount
        joined ||= t.hyphenated || t.comma
      } else break
      const next = tokens[j + 1]
      if (t.stops || !next) {
        j++
        break
      }
      // "V, E, N, U": after a comma, only a single letter carries on.
      // "V-E-N-U, G-O-P-A-L" / "V-E-N-U G-O-P-A-L" are two words.
      if ((t.comma && !single(next)) || (wordChunk(t) && wordChunk(next))) {
        j++
        break
      }
    }
    // Ignore a dangling "hyphen" at either end.
    const first = i
    let last = j - 1
    while (last > first && tokens[last].symbol) {
      last--
      word = word.slice(0, -1)
    }
    const next = tokens[last + 1]
    const end = tokens[last]
    const initials =
      next && !end.stops && !end.comma && !next.symbol && /^\p{L}/u.test(next.core)
    const enough = joined ? letters >= 2 : letters >= 4
    if (enough && !initials && !tokens[first].symbol) {
      runs.push({ start: tokens[first].start, end: end.end, word: titleCase(word) })
    }
    i = j
  }
  return runs
}

/**
 * Pull spellings out of a phrase. Returns the phrase without them (and
 * without "that's" / "spelled" before them) plus the spelled words.
 */
function takeSpelling(input: string): { rest: string; spelled: string[] } {
  const s = input
    // "G for Goa, O-P-A-L" → "G-O-P-A-L"
    .replace(/\b([A-Za-z])\s+(?:for|as in)\s+[A-Za-z]+\b,?\s*(?=[A-Za-z]\b)/g, '$1-')
    // "P-I-double-L-A-I", "I double L" → "L-L"
    .replace(/\bdouble[\s-]+([A-Za-z])\b/gi, '$1-$1')
  const runs = findSpelledRuns(s)
  if (!runs.length) return { rest: input, spelled: [] }
  let rest = ''
  let pos = 0
  for (const run of runs) {
    rest += s.slice(pos, run.start).replace(SPELL_INTRO, '')
    pos = run.end
  }
  rest += s.slice(pos)
  return { rest, spelled: runs.map((r) => r.word) }
}

function editDistance(a: string, b: string): number {
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    const cur = [i]
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
    }
    prev = cur
  }
  return prev[b.length]
}

const lettersOf = (s: string) => s.toLowerCase().replace(/[^\p{L}]/gu, '')

/**
 * Put spelled words in place of the words they spell: the closest match
 * among the spoken words (up to three, for "Mary Ann" → "Mary-Ann").
 * With nothing to replace, the spelled words are the value.
 */
function applySpelling(value: string, spelled: string[]): string {
  if (!spelled.length) return value
  const words = [...value.matchAll(/[\p{L}\p{N}'-]+/gu)].map((m) => ({
    start: m.index,
    end: m.index + m[0].length,
    text: m[0],
  }))
  const used = new Set<number>()
  const swaps: { from: number; to: number; text: string }[] = []
  const extra: string[] = []

  for (const word of spelled) {
    const target = lettersOf(word)
    let best: { i: number; n: number; score: number } | null = null
    for (let i = 0; i < words.length; i++) {
      for (let n = 1; n <= 3 && i + n <= words.length; n++) {
        const span = words.slice(i, i + n)
        if (span.some((_, k) => used.has(i + k))) break
        const spoken = lettersOf(span.map((w) => w.text).join(''))
        if (!spoken) continue
        const score = editDistance(spoken, target) / Math.max(spoken.length, target.length)
        if (!best || score < best.score) best = { i, n, score }
      }
    }
    if (!best) {
      extra.push(word)
      continue
    }
    for (let k = 0; k < best.n; k++) used.add(best.i + k)
    const first = words[best.i]
    // Keep a house number stuck to the word: "12indiranagar" → "12 Indiranagar".
    const digits = /^\d+/.exec(first.text)?.[0]
    swaps.push({
      from: first.start,
      to: words[best.i + best.n - 1].end,
      text: digits ? `${digits} ${word}` : word,
    })
  }

  let out = value
  for (const s of swaps.sort((a, b) => b.from - a.from)) {
    out = out.slice(0, s.from) + s.text + out.slice(s.to)
  }
  // Only punctuation left ("A-S-H-O-K." → "."): the spelling is the value.
  const kept = /[\p{L}\p{N}]/u.test(out) ? out.trim() : ''
  return [kept, ...extra].filter(Boolean).join(' ')
}

/**
 * Resolve spelled-out letters in a name or address:
 * "Ashok, A-S-H-O-K" → "Ashok", "Gopalan, G-O-P-A-L" → "Gopal".
 */
export function resolveSpelling(text: string): string {
  const { rest, spelled } = takeSpelling(text)
  return applySpelling(rest, spelled)
}

/**
 * Clean up dictated text for a given field.
 * Returns null when the text can't be turned into a valid value (dates).
 */
export function normalizeForField(field: FieldName, text: string): string | null {
  switch (field) {
    case 'firstName':
    case 'lastName':
      return titleCase(stripTrailingPunctuation(resolveSpelling(text)))
    case 'email':
      return toEmail(text)
    case 'phone':
      return toPhone(text)
    case 'dateOfBirth':
      return toIsoDate(text)
    case 'address':
      return stripTrailingPunctuation(resolveSpelling(text))
  }
}
