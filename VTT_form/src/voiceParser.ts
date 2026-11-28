export type FieldName =
  | 'firstName'
  | 'lastName'
  | 'email'
  | 'phone'
  | 'dateOfBirth'
  | 'address'

// Spoken phrases that name a field, longest first so "email address"
// wins over "email" and "address".
const ALIASES: [string, FieldName][] = (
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
    ['birthday', 'dateOfBirth'],
    ['surname', 'lastName'],
    ['address', 'address'],
    ['born on', 'dateOfBirth'],
    ['e-mail', 'email'],
    ['mobile', 'phone'],
    ['email', 'email'],
    ['phone', 'phone'],
    ['dob', 'dateOfBirth'],
  ] as [string, FieldName][]
).sort((a, b) => b[0].length - a[0].length)

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const ALIAS_RE = ALIASES.map(([a]) => escapeRe(a)).join('|')

// Polite openers and filler: "can you", "please", "okay so", ...
const FILLER =
  "(?:(?:please|can you|could you|would you|will you|can we|i want to|i'd like to|i would like to|i need to|let's|let me|now|ok|okay|so|and|also|actually|hey|um|uh|oh)\\s+)*"
// Verbs that mean "put this value in a field".
const EDIT_VERB =
  '(?:change|set|update|make|put|fill in|fill|enter|type|write|correct|fix|replace|use|add|edit)'
const OWNER = '(?:(?:my|the|our|his|her|their)\\s+)?'
// Words between the field name and the value: "to", "is", "should be", ...
const CONNECTOR =
  "(?:\\s*(?:to be|should be|will be|needs to be|has to be|to|as|is|was|it's|equals|into|with|=|:|-|,))*"
const TAIL = '[\\s.,!?]*(?:please|thanks|thank you)?[\\s.,!?]*$'

// "[can you] [change] [my] first name [to] Alex [please]"
const FORWARD = new RegExp(
  `^\\s*${FILLER}(?:${EDIT_VERB}\\s+)?${OWNER}(${ALIAS_RE})\\b${CONNECTOR}\\s*(.*?)${TAIL}`,
  'i',
)
// "[please] set Alex as my first name"
const REVERSE = new RegExp(
  `^\\s*${FILLER}${EDIT_VERB}\\s+(.+?)\\s+(?:as|for|in|into|to|in the)\\s+${OWNER}(${ALIAS_RE})${TAIL}`,
  'i',
)
const LOOKS_LIKE_REQUEST = new RegExp(`^\\s*${FILLER}${EDIT_VERB}\\b`, 'i')

const fieldForAlias = (alias: string) =>
  ALIASES.find(([a]) => a === alias.toLowerCase())![1]

/**
 * Work out whether a phrase names a field, and if so which one and what
 * value it gives. Handles:
 *   "first name Alex", "my email is ..."
 *   "can you change my first name to Alex"
 *   "please set Alex as my first name"
 */
export function matchFieldLabel(
  text: string,
): { field: FieldName; rest: string } | null {
  const reverse = REVERSE.exec(text)
  if (reverse) return { field: fieldForAlias(reverse[2]), rest: reverse[1] }

  const forward = FORWARD.exec(text)
  if (forward) return { field: fieldForAlias(forward[1]), rest: forward[2] }

  return null
}

/**
 * True for phrases like "can you change it" that are clearly a request
 * rather than a value, so they shouldn't be typed into a field.
 */
export const looksLikeRequest = (text: string) => LOOKS_LIKE_REQUEST.test(text)

const NUMBER_WORDS: Record<string, string> = {
  zero: '0', oh: '0', o: '0', one: '1', two: '2', three: '3', four: '4',
  five: '5', six: '6', seven: '7', eight: '8', nine: '9',
}

const stripTrailingPunctuation = (s: string) => s.trim().replace(/[.,!?]+$/, '')

const titleCase = (s: string) =>
  s.toLowerCase().replace(/(^|[\s'-])\p{L}/gu, (m) => m.toUpperCase())

function toEmail(s: string) {
  return stripTrailingPunctuation(s)
    .toLowerCase()
    .replace(/\s+at\s+/g, '@')
    .replace(/\s+dot\s+/g, '.')
    .replace(/\s*(underscore)\s*/g, '_')
    .replace(/\s*(dash|hyphen)\s*/g, '-')
    .replace(/\s+/g, '')
}

function toPhone(s: string) {
  const words = stripTrailingPunctuation(s)
    .toLowerCase()
    .replace(/\bplus\b/g, '+')
    .replace(/\bdouble\s+(\w+)/g, '$1 $1')
    .replace(/\btriple\s+(\w+)/g, '$1 $1 $1')
    .split(/\s+/)
    .map((w) => NUMBER_WORDS[w] ?? w)
    .join('')
  return words.replace(/[^+\d]/g, '')
}

/** Turn "12th of March 1990" etc. into the YYYY-MM-DD a date input wants. */
function toIsoDate(s: string): string | null {
  const cleaned = stripTrailingPunctuation(s)
    .replace(/(\d+)(st|nd|rd|th)\b/gi, '$1')
    .replace(/\bof\b/gi, '')
    .replace(/\s+/g, ' ')
  const d = new Date(cleaned)
  if (Number.isNaN(d.getTime())) return null
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

/**
 * Clean up dictated text for a given field.
 * Returns null when the text can't be turned into a valid value (dates).
 */
export function normalizeForField(field: FieldName, text: string): string | null {
  switch (field) {
    case 'firstName':
    case 'lastName':
      return titleCase(stripTrailingPunctuation(text))
    case 'email':
      return toEmail(text)
    case 'phone':
      return toPhone(text)
    case 'dateOfBirth':
      return toIsoDate(text)
    case 'address':
      return stripTrailingPunctuation(text)
  }
}
