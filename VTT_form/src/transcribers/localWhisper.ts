import { WHISPER_RATE, type Transcriber } from './types'

/*
 * Whisper Turbo served by a local whisper.cpp server.
 * Each phrase is sent as a 16 kHz 16-bit WAV to POST /inference.
 *
 * Set VITE_WHISPER_URL in .env.local to point somewhere else.
 */
export const WHISPER_SERVER_URL = (
  import.meta.env.VITE_WHISPER_URL ?? 'http://127.0.0.1:8080'
).replace(/\/+$/, '')

const REQUEST_TIMEOUT_MS = 30_000

// Context for Whisper: tells it what kind of speech to expect, which helps
// with names, spelled-out emails and numbers. Kept short and free of
// example values so it can't leak them into transcripts.
const PROMPT =
  'Dictating a personal details form: first name, last name, email address, phone number, date of birth, home address.'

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

const unreachable = () =>
  new Error(
    `Can't reach the speech server at ${WHISPER_SERVER_URL}. Is whisper.cpp running?`,
  )

export function createLocalWhisperTranscriber(): Transcriber {
  let ready: Promise<void> | null = null
  let queue: Promise<unknown> = Promise.resolve()

  return {
    label: 'Whisper Turbo (local server)',

    /** Check the server is up. */
    load() {
      ready ??= fetch(WHISPER_SERVER_URL, {
        signal: AbortSignal.timeout(5000),
      })
        .then((res) => {
          if (!res.ok) throw new Error(`Speech server replied ${res.status}.`)
        })
        .catch((err: unknown) => {
          ready = null
          throw err instanceof TypeError || (err as Error).name === 'TimeoutError'
            ? unreachable()
            : err
        })
      return ready
    },

    transcribe(audio) {
      const run = async () => {
        const form = new FormData()
        form.append('file', encodeWav(audio), 'phrase.wav')
        // Beam search: weigh several candidate transcriptions instead of
        // committing to the most likely word at each step. The server's
        // default is greedy (-bs -1). Costs little on short clips.
        form.append('beam_size', '5')
        form.append('temperature', '0.0')
        form.append('temperature_inc', '0.2')
        form.append('no_speech_thold', '0.6')
        form.append('response_format', 'json')
        // Turbo is multilingual; short clips can be mistaken for another
        // language unless we say it's English.
        form.append('language', 'en')
        form.append('prompt', PROMPT)

        let res: Response
        try {
          res = await fetch(`${WHISPER_SERVER_URL}/inference`, {
            method: 'POST',
            body: form,
            signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
          })
        } catch (err) {
          ready = null
          throw (err as Error).name === 'TimeoutError'
            ? new Error('The speech server took too long to respond.')
            : unreachable()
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
