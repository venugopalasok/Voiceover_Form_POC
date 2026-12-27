import type { PersonDetails } from '../fields'
import type { FieldName } from '../voiceParser'

/*
 * A local LLM (Ollama) for the phrases the rules can't handle: Malayalam
 * or mixed speech, a value with no field named, or a value that failed
 * its check. It runs on this computer, so form details never leave it.
 * Its answers are only suggestions: see isGrounded() in grounding.ts.
 */

const FIELD_NAMES: FieldName[] = ['firstName', 'lastName', 'email', 'phone', 'dateOfBirth', 'address']

// Ollama's structured output: the reply must match this JSON schema.
const SCHEMA = {
  type: 'object',
  properties: {
    fields: {
      type: 'object',
      properties: Object.fromEntries(FIELD_NAMES.map((f) => [f, { type: 'string' }])),
      additionalProperties: false,
    },
    ignore: { type: 'boolean' },
  },
  required: ['fields', 'ignore'],
}

const SYSTEM = `You fill in a personal details form from one phrase of dictated speech.
Fields: firstName, lastName, email, phone, dateOfBirth, address.
The speech was written down by a speech recogniser, so words may be misheard. It may be English, Malayalam (in Malayalam script or Latin letters), or a mix.

Reply with JSON: "fields" holds only the values the speaker actually said in this phrase; "ignore" is true when the phrase gives no value (small talk, filler, a question).

Rules:
- Never invent or guess. A value must come from the phrase. Leave a field out if unsure.
- If the phrase names no field, its value is for the active field.
- Names in Latin letters, spelled the usual Kerala way (വേണു → Venu). If letters were spelled out, use that spelling.
- email in lower case: "at" or "at the rate" is @, "dot" is ".".
- phone: digits only, with a leading + if one was said.
- dateOfBirth as YYYY-MM-DD.

Examples:
Active field: email. Phrase: "venu gopal at the rate gmail dot com" → {"fields":{"email":"venugopal@gmail.com"},"ignore":false}
Active field: none. Phrase: "എന്റെ പേര് വേണു ഗോപാൽ" → {"fields":{"firstName":"Venu","lastName":"Gopal"},"ignore":false}
Active field: phone. Phrase: "ഒമ്പത് എട്ട് നാല് seven double one two three four five" → {"fields":{"phone":"9847112345"},"ignore":false}
Active field: firstName. Phrase: "okay wait let me check" → {"fields":{},"ignore":true}`

export type LlmAnswer = { fields: Partial<Record<FieldName, string>>; ignore: boolean }

export type LlmRequest = {
  url: string
  model: string
  /** What Whisper wrote. */
  heard: string
  /** The same after the rule-based fixes. */
  cleaned: string
  activeField: FieldName | null
  current: PersonDetails
  timeoutMs?: number
}

const base = (url: string) => url.trim().replace(/\/+$/, '')

export async function askLlm(req: LlmRequest): Promise<LlmAnswer> {
  const filled = Object.fromEntries(Object.entries(req.current).filter(([, v]) => v))
  const user = [
    `Active field: ${req.activeField ?? 'none'}.`,
    `Form so far: ${JSON.stringify(filled)}`,
    `Phrase: ${JSON.stringify(req.heard)}`,
    req.cleaned !== req.heard ? `Phrase after automatic clean-up: ${JSON.stringify(req.cleaned)}` : '',
  ]
    .filter(Boolean)
    .join('\n')

  const res = await fetch(`${base(req.url)}/api/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal: AbortSignal.timeout(req.timeoutMs ?? 8000),
    body: JSON.stringify({
      model: req.model,
      stream: false,
      think: false,
      keep_alive: '30m',
      format: SCHEMA,
      options: { temperature: 0, num_predict: 200 },
      messages: [
        { role: 'system', content: SYSTEM },
        { role: 'user', content: user },
      ],
    }),
  })
  if (!res.ok) throw new Error(`LLM server replied ${res.status}: ${await res.text()}`)
  const body = (await res.json()) as { message?: { content?: string } }
  const answer = JSON.parse(body.message?.content ?? '{}') as Partial<LlmAnswer>
  const fields: LlmAnswer['fields'] = {}
  for (const f of FIELD_NAMES) {
    const v = answer.fields?.[f]
    if (typeof v === 'string' && v.trim()) fields[f] = v.trim()
  }
  return { fields, ignore: answer.ignore === true }
}

/** Load the model into memory ahead of the first phrase. Errors are ignored. */
export function warmUpLlm(url: string, model: string): Promise<void> {
  return fetch(`${base(url)}/api/generate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model, keep_alive: '30m' }),
  }).then(
    () => undefined,
    () => undefined,
  )
}
