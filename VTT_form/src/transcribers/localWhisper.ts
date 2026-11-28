import { WHISPER_RATE, type Transcriber } from './types'
import { normalizeUrl, type WhisperSettings } from './whisperSettings'

/*
 * Whisper Turbo served by a local whisper.cpp server.
 * Each phrase is sent as a 16 kHz 16-bit WAV to POST /inference.
 *
 * Server URL and decoding options come from whisperSettings.ts.
 */

const REQUEST_TIMEOUT_MS = 30_000

/** Wrap 16 kHz mono float samples in a 16-bit PCM WAV file. */
export function encodeWav(samples: Float32Array): Blob {
  const header = 44
  const view = new DataView(new ArrayBuffer(header + samples.length * 2))
  const text = (offset: number, s: string) =>
    [...s].forEach((c, i) => view.setUint8(offset + i, c.charCodeAt(0)))

  text(0, 'RIFF')
  view.setUint32(4, 36 + samples.length * 2, true)
  text(8, 'WAVE')
  text(12, 'fmt ')
  view.setUint32(16, 16, true) // fmt chunk size
  view.setUint16(20, 1, true) // PCM
  view.setUint16(22, 1, true) // mono
  view.setUint32(24, WHISPER_RATE, true)
  view.setUint32(28, WHISPER_RATE * 2, true) // byte rate
  view.setUint16(32, 2, true) // block align
  view.setUint16(34, 16, true) // bits per sample
  text(36, 'data')
  view.setUint32(40, samples.length * 2, true)

  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]))
    view.setInt16(header + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true)
  }
  return new Blob([view.buffer], { type: 'audio/wav' })
}

const unreachable = (url: string) =>
  new Error(`Can't reach the speech server at ${url}. Is whisper.cpp running?`)

/**
 * Settings are read on every request, so `setSettings` changes apply to
 * the next phrase without restarting the mic.
 */
export function createLocalWhisperTranscriber(
  initial: WhisperSettings,
): Transcriber & { setSettings(next: WhisperSettings): void } {
  let settings = initial
  let ready: Promise<void> | null = null
  let checkedUrl = ''
  let queue: Promise<unknown> = Promise.resolve()

  return {
    label: 'Whisper (local server)',

    setSettings(next) {
      settings = next
    },

    /** Check the server is up. Checks again if the URL has changed. */
    load() {
      const url = normalizeUrl(settings.serverUrl)
      if (url !== checkedUrl) ready = null
      checkedUrl = url
      ready ??= fetch(url, { signal: AbortSignal.timeout(5000) })
        .then((res) => {
          if (!res.ok) throw new Error(`Speech server replied ${res.status}.`)
        })
        .catch((err: unknown) => {
          ready = null
          throw err instanceof TypeError || (err as Error).name === 'TimeoutError'
            ? unreachable(url)
            : err
        })
      return ready
    },

    transcribe(audio) {
      const run = async () => {
        const s = settings
        const url = normalizeUrl(s.serverUrl)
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
        // Turbo is multilingual; short clips can be mistaken for another
        // language unless we name it.
        form.append('language', s.language.trim() || 'auto')
        if (s.prompt.trim()) form.append('prompt', s.prompt.trim())

        let res: Response
        try {
          res = await fetch(`${url}/inference`, {
            method: 'POST',
            body: form,
            signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
          })
        } catch (err) {
          ready = null
          throw (err as Error).name === 'TimeoutError'
            ? new Error('The speech server took too long to respond.')
            : unreachable(url)
        }
        if (!res.ok) {
          throw new Error(`Speech server error ${res.status}: ${await res.text()}`)
        }
        const body = (await res.json()) as { text?: string; error?: string }
        if (body.error) throw new Error(`Speech server error: ${body.error}`)
        return body.text ?? ''
      }
      // One request at a time, so phrases come back in the order spoken.
      const result = queue.then(run, run)
      queue = result.catch(() => {})
      return result
    },

    dispose() {
      ready = null
    },
  }
}
