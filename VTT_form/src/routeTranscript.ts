import { FIELDS, labelOf, type PersonDetails } from './fields'
import { applyEdit, clearedFields } from './voiceEdits'
import {
  extractFields,
  isFiller,
  looksLikeRequest,
  normalizeForField,
  resolveSpelling,
  type FieldName,
} from './voiceParser'

export type RouteResult = {
  /** Every field value after this phrase (unchanged fields included). */
  values: PersonDetails
  /** Fields the phrase changed. */
  changed: FieldName[]
  /** Fields whose spoken value couldn't be used, with why. */
  errors: Partial<Record<FieldName, string>>
  /** What to show as "last heard", or null to leave it as it was. */
  message: string | null
  /** The phrase had words but the rules couldn't tell which field they're for. */
  unrouted: boolean
  /**
   * The field voice input is on after this phrase. Dictation stays on it
   * until the speaker says "next" / "back" or names another field.
   */
  field: FieldName | null
  /** Fields filled by dictation into the current field (no field named). */
  dictated: FieldName[]
  /** A spoken command the phrase was, if any. "undo" is left to the caller. */
  command: VoiceCommand | null
}

export type VoiceCommand = 'next' | 'back' | 'clear' | 'undo' | 'edit'

// Whole-phrase commands, after punctuation and filler around them are gone.
const COMMANDS: [VoiceCommand, RegExp][] = [
  [
    'next',
    /^(?:(?:go |move )?(?:on )?to the next(?: field| one| box)?|next(?: field| one| box| please)?|go next|move on|go on|skip(?: it| this| that)?(?: one| field)?|(?:i'm |i am )?done|finished|that's (?:it|done|all))$/,
  ],
  ['back', /^(?:(?:go )?back(?: one)?|previous(?: field| one)?|go to the previous(?: field| one)?)$/],
  [
    'undo',
    /^(?:undo(?: it| that| this)?|scratch that|take that back|(?:delete|remove) the last (?:part|bit|word|one|thing))$/,
  ],
  [
    'clear',
    /^(?:clear(?: it| that| this| all| the field| field| everything)?|(?:delete|erase|remove|empty)(?: it| that| this| all| everything| the field)?|start (?:it )?over)$/,
  ],
]
const LEAD = /^(?:(?:ok|okay|so|um|uh|and|now|alright|all right|right|yes|yeah|please|then)\s+)+/
const TRAIL = /(?:\s+(?:please|thanks|thank you|now))+$/

/** The command a phrase is, if it's only a command ("Next.", "OK, go back"). */
export function voiceCommand(text: string): VoiceCommand | null {
  const plain = text
    .toLowerCase()
    .replace(/[’]/g, "'")
    .replace(/[^\p{L}\p{N}'\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(LEAD, '')
    .replace(TRAIL, '')
  return COMMANDS.find(([, re]) => re.test(plain))?.[0] ?? null
}

// "Venu Gopal, next." / "next: Ashok": a value with "next" before or after it.
const TRAILING_NEXT = /^(.*\p{L}.*?)[\s,.;:!-]+(?:and\s+)?(?:next(?: field| one)?|move on)[\s.!]*$/iu
const LEADING_NEXT = /^\s*(?:(?:ok|okay|so)[\s,]+)?(?:next(?: field| one)?|move on)[\s,.:;!-]+(.*\p{L}.*)$/iu

/** Where "next" or "back" goes from a field. Stays put at either end. */
function step(from: FieldName | null, by: 1 | -1): FieldName {
  const i = FIELDS.findIndex((f) => f.name === from)
  if (i === -1) return FIELDS[0].name
  return FIELDS[Math.min(FIELDS.length - 1, Math.max(0, i + by))].name
}

/**
 * Add a new piece of dictation to what a field already holds. Names and
 * addresses get a space; email and phone pieces are read together, so
 * "venu" then "at gmail dot com" makes venu@gmail.com. A date is replaced.
 */
function joinValue(field: FieldName, existing: string, spoken: string): string | null {
  if (!existing.trim() || field === 'dateOfBirth') return normalizeForField(field, spoken)
  if (field === 'email' || field === 'phone') return normalizeForField(field, `${existing} ${spoken}`)
  const piece = normalizeForField(field, spoken)
  return piece ? `${existing} ${piece}` : existing
}

/**
 * Decide what one finished phrase does to the form. No React here, so the
 * app and the eval script (scripts/eval.ts) route phrases the same way.
 *
 * 1. "next", "back", "clear that" and "undo" are commands.
 * 2. Every field named anywhere in the phrase ("Hi, my name is Venu Gopal
 *    and my email is ...") gets its value, and voice input moves to the
 *    last one named.
 * 3. Otherwise the phrase is added to the field voice input is on
 *    (`activeField`), or the first empty field if it's on none. It stays
 *    there for the next phrase.
 */
export function routeTranscript(
  text: string,
  current: PersonDetails,
  activeField: FieldName | null,
): RouteResult {
  const values = { ...current }
  const changed: FieldName[] = []
  const dictated: FieldName[] = []
  const errors: Partial<Record<FieldName, string>> = {}
  let field: FieldName | null = activeField
  let command: VoiceCommand | null = null
  const result = (message: string | null, unrouted = false): RouteResult => ({
    values,
    changed,
    errors,
    message,
    unrouted,
    field,
    dictated,
    command,
  })
  const here = () => activeField ?? FIELDS.find((f) => !values[f.name].trim())?.name ?? null

  command = voiceCommand(text)
  if (command === 'next' || command === 'back') {
    field = step(here(), command === 'next' ? 1 : -1)
    const moved = field !== here()
    return result(moved ? `Now on ${labelOf(field)}` : `${labelOf(field)} is the ${command === 'next' ? 'last' : 'first'} field.`)
  }
  if (command === 'clear') {
    field = here()
    if (!field) return result(null)
    if (!values[field]) return result(`${labelOf(field)} is already empty.`)
    values[field] = ''
    changed.push(field)
    return result(`Cleared ${labelOf(field)}`)
  }
  if (command === 'undo') return result(null)

  // "clear the email": empty a named field and move voice input there.
  const toClear = clearedFields(text)
  if (toClear) {
    command = 'clear'
    field = toClear[0]
    const filled = toClear.filter((f) => values[f])
    for (const f of filled) {
      values[f] = ''
      changed.push(f)
    }
    const labels = toClear.map(labelOf).join(' and ')
    return result(filled.length ? `Cleared ${labels}` : `${labels} ${toClear.length > 1 ? 'are' : 'is'} already empty.`)
  }

  // "remove the h from ashok", "change ashok to asok": fix what's there
  // rather than dictating the request into the field.
  const edit = applyEdit(text, values, here())
  if (edit) {
    command = 'edit'
    if (edit.field) field = edit.field
    if (edit.field && edit.value !== null) {
      values[edit.field] = edit.value
      changed.push(edit.field)
    }
    return result(edit.message)
  }

  /** Clean up a spoken value and put it in the field. Returns a summary, or null on failure. */
  const applyValue = (f: FieldName, spoken: string, append = false) => {
    const value = append ? joinValue(f, values[f], spoken) : normalizeForField(f, spoken)
    if (value === null) {
      errors[f] = `Couldn't understand "${spoken}" as a date. Try "12 March 1990".`
      return null
    }
    values[f] = value
    if (!changed.includes(f)) changed.push(f)
    return `${labelOf(f)}: ${value}`
  }

  // "Venu Gopal, next": the value, then move on. "Next, Ashok": move on first.
  const leading = LEADING_NEXT.exec(text)
  if (leading) {
    const r = routeTranscript(leading[1], current, step(here(), 1))
    return { ...r, message: r.message ?? `Now on ${labelOf(r.field ?? step(here(), 1))}` }
  }
  const trailing = TRAILING_NEXT.exec(text)
  if (trailing) {
    const r = routeTranscript(trailing[1], current, activeField)
    const from = r.field ?? here()
    const to = step(from, 1)
    const moved = to !== from ? `Now on ${labelOf(to)}` : null
    return {
      ...r,
      field: to,
      message: [r.message, moved].filter(Boolean).join(' → ') || null,
    }
  }

  const mentions = extractFields(text)
  if (mentions.length > 0) {
    field = mentions[mentions.length - 1].field
    const missing = mentions.filter((m) => !m.spoken.trim())
    if (missing.length === mentions.length) {
      field = missing[0].field
      return result(`What should ${labelOf(missing[0].field)} be?`)
    }
    const filled = mentions
      .filter((m) => m.spoken.trim())
      .map((m) => applyValue(m.field, m.spoken))
      .filter(Boolean)
    return result(filled.length ? filled.join(' · ') : null)
  }

  // "So.", "Um, okay", "Yeah": the speaker thinking out loud, not a value.
  if (isFiller(text)) return result(null)

  if (looksLikeRequest(text)) {
    return result(`Heard "${text}", but not which field. Try "change my first name to Alex".`, true)
  }

  const target = here()
  if (!target) {
    return result(`Heard "${text}", but every field is already filled.`)
  }
  field = target

  // A whole sentence with no field named is small talk, not a value,
  // e.g. "Hi, how are you?" shouldn't become someone's first name.
  // Count spelled letters as one word: "V, E, N, U" is a name, not chatter.
  const words = resolveSpelling(text).trim().split(/\s+/).length
  const maxWords =
    target === 'firstName' || target === 'lastName' ? 3 : target === 'address' ? Infinity : 12
  if (words > maxWords) {
    return result(
      `Heard "${text}", but not which field it's for. Try "my name is…" or say "next" to move on.`,
      true,
    )
  }

  // Dictation stays on this field and adds to what's there.
  const message = applyValue(target, text, true)
  if (changed.includes(target)) dictated.push(target)
  return result(message)
}
