import { normalizeUrl } from './speechSettings'
import type { SpeechEngine } from './types'
import { encodeWav, request } from './wav'

/*
 * Any server with OpenAI's speech-to-text API:
 * POST {serverUrl}/v1/audio/transcriptions. That includes OpenAI and
 * Groq in the cloud, and Speaches (faster-whisper), LocalAI and vLLM on
 * your own machine.
 *
 * Beam size, temperature increment and the no-speech threshold aren't
 * part of this API, so they're not sent.
 */

const REQUEST_TIMEOUT_MS = 60_000

export const openaiCompatible: SpeechEngine = {
  // Cloud APIs have no open health check, so problems show on the first phrase.
  async prepare() {},

  async transcribe(audio, s) {
    const url = normalizeUrl(s.serverUrl)
    if (!s.model.trim()) throw new Error('Choose a model name for the speech server.')

    const form = new FormData()
    form.append('file', encodeWav(audio), 'phrase.wav')
    form.append('model', s.model.trim())
    form.append('response_format', 'json')
    form.append('temperature', String(s.temperature))
    const language = s.language.trim()
    if (language && language !== 'auto') form.append('language', language)
    if (s.prompt.trim()) form.append('prompt', s.prompt.trim())

    const headers: Record<string, string> = {}
    if (s.apiKey.trim()) headers.Authorization = `Bearer ${s.apiKey.trim()}`

    const res = await request(
      `${url}/v1/audio/transcriptions`,
      { method: 'POST', body: form, headers },
      REQUEST_TIMEOUT_MS,
      url,
    )
    if (res.status === 401 || res.status === 403) {
      throw new Error(
        s.apiKey.trim()
          ? 'The speech server rejected the API key.'
          : 'The speech server needs an API key. Add one in the debug panel.',
      )
    }
    const body = (await res.json().catch(() => ({}))) as {
      text?: string
      error?: { message?: string } | string
    }
    if (!res.ok || body.error) {
      const detail = typeof body.error === 'string' ? body.error : body.error?.message
      throw new Error(`Speech server error ${res.status}${detail ? `: ${detail}` : ''}`)
    }
    return body.text ?? ''
  },
}
