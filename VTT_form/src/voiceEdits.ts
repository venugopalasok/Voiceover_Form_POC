import { FIELDS, labelOf, type PersonDetails } from './fields'
import type { FieldName } from './voiceParser'

/*
 * Spoken edits to what a field already holds, so a mistake can be fixed by
 * voice instead of being dictated into the field:
 *
 *   "remove the h from ashok"          venugopalashok@… → venugopalasok@…
 *   "delete the letter h"              (when the field has one h)
 *   "change ashok to asok" / "replace ashok with asok"
 *   "it's asok, not ashok" / "not ashok, asok"
 *   "add an h after as" / "add a k at the end"
 *   "remove gopal" / "remove the last letter"
 *   … "in my email" / "in the last name" picks the field.
 *
 * Without a field named, the edit goes to the field voice input is on, or
 * else to the one other field holding the word.
 */

export type EditResult = {
  /** The field edited (or that would have been), if any. */
  field: FieldName | null
  /** Its new value; null if nothing changed. */
  value: string | null
  message: string
}

const LETTER_NAMES: Record<string, string> = {
  aitch: 'h', haitch: 'h', age: 'h', edge: 'h', etch: 'h', ay: 'a', bee: 'b', be: 'b', see: 'c',
  sea: 'c', dee: 'd', ee: 'e', ef: 'f', eff: 'f', gee: 'g', ji: 'g', eye: 'i', jay: 'j', kay: 'k',
  el: 'l', ell: 'l', em: 'm', en: 'n', oh: 'o', pee: 'p', cue: 'q', queue: 'q', are: 'r', ar: 'r',
  ess: 's', tea: 't', tee: 't', you: 'u', vee: 'v', 'double you': 'w', 'double u': 'w', ex: 'x',
  why: 'y', wai: 'y', zed: 'z', zee: 'z',
}
const LETTER = `(?:[a-z]|${Object.keys(LETTER_NAMES).join('|')})`
const letterOf = (s: string) => (s.length === 1 ? s : LETTER_NAMES[s])

const FIELD_WORDS: [RegExp, FieldName][] = [
  [/^(?:first name|given name|name)$/, 'firstName'],
  [/^(?:last name|surname|family name)$/, 'lastName'],
  [/^(?:email|e-mail|email address|email id|mail id|mail)$/, 'email'],
  [/^(?:phone|phone number|mobile|mobile number|number)$/, 'phone'],
  [/^(?:date of birth|birthday|dob|birth date)$/, 'dateOfBirth'],
  [/^(?:address|home address)$/, 'address'],
]
export const FIELD_ALT =
  'first name|given name|last name|surname|family name|email address|email id|e-mail|email|mail id|phone number|mobile number|phone|mobile|number|date of birth|birth date|birthday|dob|home address|address|name'
const IN_FIELD = `(?:\\s+(?:in|from|of|on)\\s+(?:my\\s+|the\\s+)?(${FIELD_ALT}))?`
export const fieldFor = (words: string | undefined): FieldName | null =>
  words ? (FIELD_WORDS.find(([re]) => re.test(words))?.[1] ?? null) : null

/** Words that make a phrase a field request, not an edit ("change my first name to Alex"). */
const NOT_A_WORD = new RegExp(`^(?:my|the|your|it|that|this|${FIELD_ALT})(?:\\s|$)`)

const LEAD =
  /^(?:(?:ok|okay|so|now|please|and|no|sorry|actually|wait|can you|could you|would you|will you|i want to|i'd like to|i need to|let's|just)[\s,]+)+/
const WORD = `([a-z0-9@._'-]+(?:\\s+[a-z0-9@._'-]+)?)`

type Parsed =
  | { kind: 'removeLetter'; letter: string; word?: string; field: FieldName | null }
  | { kind: 'removeLast'; field: FieldName | null }
  | { kind: 'remove'; word: string; field: FieldName | null }
  | { kind: 'replace'; from: string; to: string; field: FieldName | null }
  | { kind: 'add'; letter: string; where: 'after' | 'before' | 'end' | 'start'; word?: string; field: FieldName | null }

const PATTERNS: [RegExp, (m: RegExpExecArray) => Parsed | null][] = [
  [
    new RegExp(
      `^(?:remove|delete|take out|drop|erase|cut)\\s+(?:the\\s+|an?\\s+)?(?:letter\\s+)?(${LETTER})(?:\\s+letter)?(?:\\s+(?:from|in|of)\\s+(?:the\\s+(?:word|name)\\s+)?(?!my\\s|the\\s)([a-z0-9@._'-]+))?${IN_FIELD}$`,
    ),
    (m) => ({ kind: 'removeLetter', letter: letterOf(m[1]), word: m[2], field: fieldFor(m[3]) }),
  ],
  [
    new RegExp(`^(?:remove|delete|erase)\\s+(?:the\\s+)?last\\s+(?:letter|character)${IN_FIELD}$`),
    (m) => ({ kind: 'removeLast', field: fieldFor(m[1]) }),
  ],
  [
    new RegExp(
      `^(?:add|put|insert)\\s+(?:an?\\s+|the\\s+)?(?:letter\\s+)?(${LETTER})\\s+(?:(after|before)\\s+(?:the\\s+)?([a-z0-9@._'-]+)|at\\s+the\\s+(end|start|beginning))${IN_FIELD}$`,
    ),
    (m) => ({
      kind: 'add',
      letter: letterOf(m[1]),
      where: (m[2] as 'after' | 'before') ?? (m[4] === 'end' ? 'end' : 'start'),
      word: m[3],
      field: fieldFor(m[5]),
    }),
  ],
  [
    new RegExp(`^(?:change|replace|correct|make|swap)\\s+${WORD}\\s+(?:to|with|into|as|for)\\s+(.+?)${IN_FIELD}$`),
    (m) => (NOT_A_WORD.test(m[1]) ? null : { kind: 'replace', from: m[1], to: m[2], field: fieldFor(m[3]) }),
  ],
  [
    new RegExp(`^(?:it'?s|its|it is|that's|thats)\\s+(.+?),?\\s+not\\s+${WORD}${IN_FIELD}$`),
    (m) => (NOT_A_WORD.test(m[2]) ? null : { kind: 'replace', from: m[2], to: m[1], field: fieldFor(m[3]) }),
  ],
  [
    new RegExp(`^not\\s+${WORD},?\\s+(?:it'?s\\s+|its\\s+|it is\\s+|but\\s+)?(.+?)${IN_FIELD}$`),
    (m) => (NOT_A_WORD.test(m[1]) ? null : { kind: 'replace', from: m[1], to: m[2], field: fieldFor(m[3]) }),
  ],
  [
    new RegExp(`^(?:remove|delete|take out|erase)\\s+(?:the\\s+word\\s+)?${WORD}${IN_FIELD}$`),
    (m) => (NOT_A_WORD.test(m[1]) ? null : { kind: 'remove', word: m[1], field: fieldFor(m[2]) }),
  ],
]

export function clean(text: string): string {
  return text
    .toLowerCase()
    .replace(/[‘’`]/g, "'")
    .replace(/["“”]/g, ' ')
    .replace(/(^|\s)'|'(?=\s|$)/g, '$1 ')
    .replace(/[,;:!?]/g, ' ')
    .replace(/\.(?=\s|$)/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(LEAD, '')
}

const CLEAR_VERB = '(?:clear|delete|erase|empty|remove|reset|wipe|blank)(?:\\s+out)?'
const CLEAR_FIELD = [
  // "clear the email", "delete my phone number", "empty the address field"
  new RegExp(`^${CLEAR_VERB}\\s+(?:the\\s+|my\\s+|your\\s+)?(${FIELD_ALT})(?:\\s+(?:field|box))?(?:\\s+please)?$`),
  // "email clear" (Malayalam order: ഇമെയിൽ മായ്ക്കുക), "start the email over"
  new RegExp(`^(?:the\\s+|my\\s+)?(${FIELD_ALT})(?:\\s+(?:field|box))?\\s+${CLEAR_VERB}$`),
  new RegExp(`^start\\s+(?:the\\s+|my\\s+)?(${FIELD_ALT})\\s+(?:again|over)$`),
]

/**
 * The fields a "clear the …" phrase names, or null if it isn't one.
 * "clear my name" clears both name fields.
 */
export function clearedFields(text: string): FieldName[] | null {
  const c = clean(text)
  for (const re of CLEAR_FIELD) {
    const m = re.exec(c)
    if (!m) continue
    if (m[1] === 'name') return ['firstName', 'lastName']
    const f = fieldFor(m[1])
    if (f) return [f]
  }
  return null
}

/** Parse a spoken edit. Null if the phrase isn't one. */
export function parseEdit(text: string): Parsed | null {
  const c = clean(text)
  for (const [re, make] of PATTERNS) {
    const m = re.exec(c)
    if (m) {
      const parsed = make(m)
      if (parsed) return parsed
    }
  }
  return null
}

/** "a-s-o-k", "a s o k", "A, S, O, K" → "asok". */
function unspell(s: string): string {
  const t = s.trim()
  return /^[a-z0-9](?:[\s,.-]+[a-z0-9])+$/i.test(t) ? t.replace(/[\s,.-]+/g, '') : t
}

/** Where `word` is in `value` (last match, ignoring case and spaces), or null. */
function find(value: string, word: string): { start: number; end: number } | null {
  const v = value.toLowerCase()
  const w = word.toLowerCase()
  let i = v.lastIndexOf(w)
  if (i >= 0) return { start: i, end: i + w.length }
  // "venu gopal" said for "venugopal" in an email.
  const squeezed = w.replace(/\s+/g, '')
  i = v.lastIndexOf(squeezed)
  return i >= 0 ? { start: i, end: i + squeezed.length } : null
}

/** Match the case of what's replaced: "Ashok" → "Asok", in an email all lower case. */
function cased(field: FieldName, old: string, next: string): string {
  if (field === 'email') return next.toLowerCase().replace(/\s+/g, '')
  if (field === 'phone') return next.replace(/\s+/g, '')
  if (/^\p{Lu}/u.test(old)) return next.replace(/(^|\s)(\p{L})/gu, (_, sp, ch) => sp + ch.toUpperCase())
  return next
}

/** The text an edit looks for, to pick a field when none was named. */
function lookFor(p: Parsed): string | null {
  if (p.kind === 'replace') return p.from
  if (p.kind === 'remove') return p.word
  if (p.kind === 'removeLetter' || p.kind === 'add') return p.word ?? null
  return null
}

/**
 * Apply a spoken edit to the form, or return null if the phrase isn't one.
 * `onField` is the field voice input is on.
 */
export function applyEdit(text: string, values: PersonDetails, onField: FieldName | null): EditResult | null {
  const p = parseEdit(text)
  if (!p) return null

  let field = p.field ?? onField
  const target = lookFor(p)
  if (!p.field && target && (!field || !find(values[field], unspell(target)))) {
    // Not in the field we're on: the one other field holding it, if exactly one.
    const holders = FIELDS.map((f) => f.name).filter((f) => find(values[f], unspell(target)))
    if (holders.length === 1) field = holders[0]
    else if (holders.length > 1) {
      const names = holders.map(labelOf)
      return {
        field,
        value: null,
        message: `"${target}" is in ${names.slice(0, -1).join(', ')} and ${names.at(-1)}. Say e.g. "${text.trim().replace(/[.!?]+$/, '')} in my ${names.at(-1)!.toLowerCase()}".`,
      }
    }
  }
  if (!field) return { field: null, value: null, message: 'Which field? Say e.g. "in my email".' }

  const value = values[field]
  const label = labelOf(field)
  const done = (next: string): EditResult =>
    next === value
      ? { field, value: null, message: `${label} is unchanged.` }
      : { field, value: next.replace(/\s{2,}/g, ' ').trim(), message: `${label}: ${next.replace(/\s{2,}/g, ' ').trim()}` }
  const missing = (w: string): EditResult => ({ field, value: null, message: `Couldn't find "${w}" in ${label}.` })
  if (!value) return { field, value: null, message: `${label} is empty.` }

  switch (p.kind) {
    case 'removeLast': {
      // In an email, the last letter of the name part, not of ".com".
      const at = field === 'email' ? value.indexOf('@') : -1
      return at > 0 ? done(value.slice(0, at - 1) + value.slice(at)) : done(value.slice(0, -1))
    }
    case 'removeLetter': {
      const span = p.word ? find(value, unspell(p.word)) : { start: 0, end: value.length }
      if (!span) return missing(p.word!)
      const part = value.slice(span.start, span.end)
      const hits = [...part.toLowerCase()].flatMap((ch, i) => (ch === p.letter ? [i] : []))
      if (hits.length === 0) return { field, value: null, message: `There's no ${p.letter.toUpperCase()} in "${part}".` }
      if (hits.length > 1) {
        return {
          field,
          value: null,
          message: `"${part}" has more than one ${p.letter.toUpperCase()}. Say e.g. "change ${part.toLowerCase()} to …".`,
        }
      }
      const at = span.start + hits[0]
      return done(value.slice(0, at) + value.slice(at + 1))
    }
    case 'add': {
      if (p.where === 'end') return done(value + p.letter)
      if (p.where === 'start') return done(p.letter + value)
      const span = find(value, unspell(p.word!))
      if (!span) return missing(p.word!)
      const at = p.where === 'after' ? span.end : span.start
      return done(value.slice(0, at) + p.letter + value.slice(at))
    }
    case 'remove': {
      const span = find(value, unspell(p.word))
      if (!span) return missing(p.word)
      return done(value.slice(0, span.start) + value.slice(span.end))
    }
    case 'replace': {
      const from = unspell(p.from)
      const span = find(value, from)
      if (!span) return missing(p.from)
      const old = value.slice(span.start, span.end)
      return done(value.slice(0, span.start) + cased(field, old, unspell(p.to)) + value.slice(span.end))
    }
  }
}
