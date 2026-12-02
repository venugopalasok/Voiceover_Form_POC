import { normalizeUrl, type SpeechSettings } from './speechSettings'
import type { SpeechEngine } from './types'
import { encodeWav, request } from './wav'

/*
 * whisper.cpp's whisper-server. Each phrase is sent as a 16 kHz 16-bit
 * WAV to POST /inference. When a model is chosen, it's switched with
 * POST /load, which takes a few seconds, before the first phrase.
 */

const REQUEST_TIMEOUT_MS = 30_000
// Loading a large model from disk can take a while.
const LOAD_TIMEOUT_MS = 180_000

// The model this app last loaded on each server, and any load in progress.
const loaded = new Map<string, { model: string; done: Promise<void> }>()

function ensureModel(url: string, model: string): Promise<void> {
  const current = loaded.get(url)
  if (!model || current?.model === model) return current?.done ?? Promise.resolve()

  const done = (async () => {
    const form = new FormData()
    form.append('model', model)
    const res = await request(`${url}/load`, { method: 'POST', body: form }, LOAD_TIMEOUT_MS, url)
    if (!res.ok) {
      throw new Error(
        `The speech server couldn't load "${model}". It must be a ggml model file in the folder whisper-server was started from.`,
      )
    }
  })()
  loaded.set(url, { model, done })
  // Try again next time if it failed.
  done.catch(() => {
    if (loaded.get(url)?.done === done) loaded.delete(url)
  })
  return done
}

export const whisperCpp: SpeechEngine = {
  async prepare(s: SpeechSettings) {
    const url = normalizeUrl(s.serverUrl)
    const res = await request(url, {}, 5000, url).catch((err: Error) => {
      // A restarted server has forgotten what we loaded.
      loaded.delete(url)
      throw err
    })
    if (!res.ok) throw new Error(`Speech server replied ${res.status}.`)
    await ensureModel(url, s.model.trim())
  },

  async transcribe(audio, s) {
    const url = normalizeUrl(s.serverUrl)
    await ensureModel(url, s.model.trim())

    const form = new FormData()
    form.append('file', encodeWav(audio), 'phrase.wav')
    // Beam search weighs several candidate transcriptions instead of
    // committing to the most likely word at each step. The server's
    // own default is greedy (-bs -1).
    form.append('beam_size', String(s.beamSize))
    form.append('temperature', String(s.temperature))
    form.append('temperature_inc', String(s.temperatureInc))
    form.append('no_speech_thold', String(s.noSpeechThreshold))
    form.append('response_format', 'json')
    // Multilingual models can mistake short clips for another language
    // unless we name it. When translating, the language must be detected:
    // telling Whisper the speech is English would skip the translation.
    const language = s.language.trim() || 'auto'
    form.append('language', s.translate && language === 'en' ? 'auto' : language)
    if (s.translate) form.append('translate', 'true')
    if (s.prompt.trim()) form.append('prompt', s.prompt.trim())

    const res = await request(`${url}/inference`, { method: 'POST', body: form }, REQUEST_TIMEOUT_MS, url)
    if (!res.ok) throw new Error(`Speech server error ${res.status}: ${await res.text()}`)
    const body = (await res.json()) as { text?: string; error?: string }
    if (body.error) throw new Error(`Speech server error: ${body.error}`)
    return body.text ?? ''
  },
}
