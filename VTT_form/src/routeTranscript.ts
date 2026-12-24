import { FIELDS, labelOf, type PersonDetails } from './fields'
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
}

/**
 * Decide what one finished phrase does to the form. No React here, so the
 * app and the eval script (scripts/eval.ts) route phrases the same way.
 *
 * 1. Every field named anywhere in the phrase ("Hi, my name is Venu Gopal
 *    and my email is ...") gets its value.
 * 2. Otherwise a short phrase goes to the field the cursor is in, or the
 *    first empty field.
 */
export function routeTranscript(
  text: string,
  current: PersonDetails,
  activeField: FieldName | null,
): RouteResult {
  const values = { ...current }
  const changed: FieldName[] = []
  const errors: Partial<Record<FieldName, string>> = {}
  const result = (message: string | null, unrouted = false): RouteResult => ({
    values,
    changed,
    errors,
    message,
    unrouted,
  })

  /** Clean up a spoken value and put it in the field. Returns a summary, or null on failure. */
  const applyValue = (field: FieldName, spoken: string, append = false) => {
    const value = normalizeForField(field, spoken)
    if (value === null) {
      errors[field] = `Couldn't understand "${spoken}" as a date. Try "12 March 1990".`
      return null
    }
    const next = append && values[field] ? `${values[field]} ${value}` : value
    values[field] = next
    if (!changed.includes(field)) changed.push(field)
    return `${labelOf(field)}: ${next}`
  }

  const mentions = extractFields(text)
  if (mentions.length > 0) {
    const missing = mentions.filter((m) => !m.spoken.trim())
    if (missing.length === mentions.length) {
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

  const target = activeField ?? FIELDS.find((f) => !values[f.name].trim())?.name
  if (!target) {
    return result(`Heard "${text}", but every field is already filled.`)
  }

  // A whole sentence with no field named is small talk, not a value,
  // e.g. "Hi, how are you?" shouldn't become someone's first name.
  // Count spelled letters as one word: "V, E, N, U" is a name, not chatter.
  const words = resolveSpelling(text).trim().split(/\s+/).length
  const maxWords =
    target === 'firstName' || target === 'lastName' ? 3 : target === 'address' ? Infinity : 12
  if (words > maxWords) {
    return result(
      `Heard "${text}", but not which field it's for. Try "my name is…" or click into a field first.`,
      true,
    )
  }

  // Dictating into the address you're editing adds to it.
  return result(applyValue(target, text, target === 'address' && activeField === 'address'))
}
