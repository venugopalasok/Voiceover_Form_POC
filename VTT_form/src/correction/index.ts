import { labelOf, type PersonDetails } from '../fields'
import { routeTranscript, type RouteResult } from '../routeTranscript'
import type { SpeechSettings } from '../transcribers/speechSettings'
import { isFiller, normalizeForField, type FieldName } from '../voiceParser'
import { alnum, isGrounded } from './grounding'
import { askLlm, warmUpLlm, type LlmAnswer } from './llm'
import { hasMalayalam, readMalayalam } from './malayalam'
import { checkName, loadNameData } from './names'
import { normalizeTranscript } from './normalize'
import { addNameWordsToEmail, checkValue, matchEmailToNames } from './validate'

/*
 * The text-correction engine between the speech model and the form:
 *
 *   Whisper text → Malayalam to English words → rule-based fixes
 *     → parser (routeTranscript) → value checks
 *     → local LLM, only if the rules couldn't place a phrase or a value
 *       failed its check, and only values it can show were said.
 *
 * No React here: the app and scripts/eval.ts both use it.
 */

export type CorrectionSettings = Pick<SpeechSettings, 'correction' | 'llmUrl' | 'llmModel'>

export type CorrectionResult = RouteResult & {
  /** The text after the rule-based fixes (what the parser read). */
  text: string
  /** Which stage decided the values: the rules, or the LLM. */
  source: 'rules' | 'llm'
  /** Values that failed a check, with why (kept, but worth a look). */
  uncertain: Partial<Record<FieldName, string>>
  /** The LLM's answer and how long it took, if it was asked. */
  llm: { ms: number; answer: LlmAnswer | null; error?: string } | null
  /** Listed names that may be meant instead (whole values), per name field. */
  suggestions: Partial<Record<FieldName, string[]>>
}

const TRANSLITERATED = 'transliterated Malayalam'
// Three single letters in a row: "V, E, N, U" / "V-E-N-U".
const SPELLED = /\b[a-z]\b[\s,.-]+[a-z]\b[\s,.-]+[a-z]\b/i
const isNameField = (f: FieldName) => f === 'firstName' || f === 'lastName'

/**
 * Small models sometimes read an email's own words as a name too:
 * "venu gopal at the rate gmail dot com" → first name Venu. Skip a name
 * that's part of the email it also suggested, unless it was said twice.
 */
function isEmailEcho(field: FieldName, value: string, answer: LlmAnswer, heard: string) {
  const email = answer.fields.email
  if (!isNameField(field) || !email) return false
  const name = alnum(value)
  const local = alnum(email.split('@')[0])
  return !!name && local.includes(name) && alnum(heard).split(name).length - 1 <= 1
}


/** True if the LLM step is on for these settings. */
export const usesLlm = (s: CorrectionSettings) => s.correction === 'rules+llm' && !!s.llmUrl.trim()

export function prepareCorrection(s: CorrectionSettings): Promise<void> {
  return usesLlm(s) ? warmUpLlm(s.llmUrl, s.llmModel) : Promise.resolve()
}

/** Turn one phrase of speech into form changes. */
export async function correctPhrase(
  heard: string,
  current: PersonDetails,
  activeField: FieldName | null,
  settings: CorrectionSettings,
  /** For tests: stands in for the Ollama call. */
  ask: typeof askLlm = askLlm,
): Promise<CorrectionResult> {
  if (settings.correction === 'off') {
    const r = routeTranscript(heard, current, activeField)
    return { ...r, text: heard, source: 'rules', uncertain: {}, llm: null, suggestions: {} }
  }

  const malayalam = readMalayalam(heard)
  const text = normalizeTranscript(malayalam.text)
  const r = routeTranscript(text, current, activeField)
  const values = { ...r.values }
  const changed = [...r.changed]
  const errors = { ...r.errors }
  const uncertain: CorrectionResult['uncertain'] = {}
  for (const field of changed) {
    const check = checkValue(field, values[field])
    values[field] = check.value
    // An email or phone number dictated in pieces is incomplete until the
    // last piece, so a failed shape check there is no reason for doubt.
    const partial = r.dictated.includes(field) && (field === 'email' || field === 'phone')
    if (check.problem && !partial) uncertain[field] = check.problem
    // A value built from transliterated Malayalam ("Kochiyil", or
    // "Ippol" from "ഞാൻ ഇപ്പോൾ…" = "I'm now…") is worth a second opinion.
    if (malayalam.transliterated.some((w) => values[field].includes(w))) {
      uncertain[field] ??= TRANSLITERATED
    }
  }

  // Names are checked against lists of common Indian names (names.ts):
  // sure mishearings are fixed, near misses get suggestions. A name spelled
  // letter by letter is taken as spelled.
  const heardAs: Partial<Record<FieldName, string>> = {}
  const suggestions: CorrectionResult['suggestions'] = {}
  const checkNames = async (fields: FieldName[]) => {
    const names = fields.filter((f) => isNameField(f) && values[f])
    // An edit ("change ashok to asok") is what the speaker asked for: keep it.
    if (!names.length || SPELLED.test(text) || r.command === 'edit') return
    const data = await loadNameData()
    for (const f of names) {
      const c = checkName(values[f], f, data)
      values[f] = c.value
      if (c.fixed) heardAs[f] = c.fixed
      if (c.suggestions.length) suggestions[f] = c.suggestions
      else delete suggestions[f]
      // A transliterated name that's on the list needs no second opinion.
      if (c.known && uncertain[f] === TRANSLITERATED) delete uncertain[f]
    }
  }
  await checkNames(changed)

  // "Venu Gopal, next": keep the move in the message.
  const moved = r.message?.match(/ → Now on .+$/)?.[0] ?? ''
  const summary = () =>
    changed
      .map((f) => `${labelOf(f)}: ${values[f]}${heardAs[f] ? ` (heard "${heardAs[f]}")` : ''}`)
      .join(' · ') + moved

  let message = changed.length ? summary() : r.message
  let unrouted = r.unrouted
  let field = r.field

  const needsLlm =
    usesLlm(settings) &&
    r.command === null &&
    (Object.keys(errors).length > 0 ||
      Object.keys(uncertain).length > 0 ||
      unrouted ||
      (hasMalayalam(heard) && changed.length === 0 && !isFiller(text)))

  let llm: CorrectionResult['llm'] = null
  let source: CorrectionResult['source'] = 'rules'
  if (needsLlm) {
    const started = performance.now()
    try {
      const answer = await ask({
        url: settings.llmUrl,
        model: settings.llmModel,
        heard,
        cleaned: text,
        activeField,
        current,
      })
      llm = { ms: Math.round(performance.now() - started), answer }
      const used: FieldName[] = []
      const suggestions = Object.entries(answer.fields) as [FieldName, string][]
      for (const [f, suggested] of suggestions) {
        if (isEmailEcho(f, suggested, answer, text)) continue
        // Values the rules got cleanly stay as they are.
        if (changed.includes(f) && !uncertain[f] && !errors[f]) continue
        const parsed = normalizeForField(f, suggested)
        if (parsed === null) continue
        const check = checkValue(f, parsed)
        if (check.problem || !isGrounded(f, check.value, [heard, text])) continue
        values[f] = check.value
        delete errors[f]
        delete uncertain[f]
        if (!changed.includes(f)) changed.push(f)
        used.push(f)
      }
      // Doubtful rule values the LLM didn't back up: drop them if it put the
      // phrase in another field, or said the phrase holds no value.
      const saysNothing = answer.ignore && suggestions.length === 0
      for (const f of Object.keys(uncertain) as FieldName[]) {
        const elsewhere = used.length > 0 && !(f in answer.fields)
        const nothing = saysNothing && (uncertain[f] === TRANSLITERATED || isNameField(f))
        if (!elsewhere && !nothing) continue
        values[f] = current[f]
        changed.splice(changed.indexOf(f), 1)
        delete uncertain[f]
      }
      await checkNames(used)
      if (used.length) {
        source = 'llm'
        unrouted = false
        // With no field named, voice input follows the LLM's placement.
        const named = r.changed.some((f) => !r.dictated.includes(f))
        if (!named) field = used[used.length - 1]
      }
      if (changed.length) message = summary()
      else if (r.changed.length) message = null
    } catch (err) {
      // The rules' answer stands if the LLM is down or slow.
      llm = {
        ms: Math.round(performance.now() - started),
        answer: null,
        error: err instanceof Error ? err.message : String(err),
      }
    }
  }

  // Spell the email like the names already given, unless it was spelled out.
  if (changed.includes('email') && !SPELLED.test(text) && r.command !== 'edit') {
    const names = [values.firstName, values.lastName]
    const matched = matchEmailToNames(addNameWordsToEmail(values.email, text, names), names)
    if (matched !== values.email) {
      message = message?.replace(values.email, matched) ?? null
      values.email = matched
    }
  }

  const dictated = r.dictated.filter((f) => changed.includes(f))
  return {
    ...r,
    values,
    changed,
    errors,
    message,
    unrouted,
    field,
    dictated,
    text,
    source,
    uncertain,
    llm,
    suggestions: Object.fromEntries(
      Object.entries(suggestions).filter(([f]) => changed.includes(f as FieldName)),
    ),
  }
}
