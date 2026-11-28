import { WHISPER_RATE, type Transcriber } from './types'

/*
 * Chrome's built-in Prompt API (Gemini Nano), with audio input.
 * Runs on-device; needs Chrome 148+ on desktop with a GPU (>4 GB VRAM)
 * and ~22 GB free disk for the one-time model download.
 * Not available in Web Workers, so this runs on the page itself.
 */

const OPTIONS = {
  expectedInputs: [
    { type: 'text', languages: ['en'] },
    { type: 'audio' },
  ],
  expectedOutputs: [{ type: 'text', languages: ['en'] }],
} satisfies LanguageModelCreateCoreOptions

const SYSTEM_PROMPT = `You are a speech-to-text engine for a form where people dictate their personal details.
Transcribe the user's audio word for word in English.
Output only the transcription: no quotes, labels, explanations or summaries.
Write email addresses and phone numbers the way they are spoken (e.g. "alex at gmail dot com").
If the audio contains no speech, output nothing.`

/** Thrown when the Prompt API exists but can't actually run a model. */
export class PromptApiUnusableError extends Error {
  constructor(detail: string) {
    super(`Chrome's built-in AI isn't usable in this browser (${detail}).`)
    this.name = 'PromptApiUnusableError'
  }
}

// Chromium builds without Gemini Nano (plain Chromium, Brave, some
// others) expose LanguageModel, report it as available, and then just
// echo the input back: "On-device model is not available in Chromium,
// this API is just echoing back the input: ...".
const PROBE = 'Reply with only the word: ready'
const isEcho = (reply: string) =>
  /echoing back the input|model is not available/i.test(reply) ||
  reply.includes(PROBE)

export async function isPromptApiAvailable(): Promise<boolean> {
  if (typeof LanguageModel === 'undefined') return false
  try {
    return (await LanguageModel.availability(OPTIONS)) !== 'unavailable'
  } catch {
    return false
  }
}

// Nano sometimes wraps the answer despite the instructions.
function clean(text: string) {
  return text
    .trim()
    .replace(/^(transcription|transcript)\s*:\s*/i, '')
    .replace(/^["“](.*)["”]$/s, '$1')
    .trim()
}

export function createPromptApiTranscriber(): Transcriber {
  let base: Promise<LanguageModel> | null = null
  let queue: Promise<unknown> = Promise.resolve()

  return {
    label: 'Chrome built-in AI',

    async canLoadSilently() {
      return (await LanguageModel.availability(OPTIONS)) === 'available'
    },

    load(onProgress) {
      base ??= LanguageModel.create({
        ...OPTIONS,
        initialPrompts: [{ role: 'system', content: SYSTEM_PROMPT }],
        monitor(m) {
          m.addEventListener('downloadprogress', (e) => {
            onProgress(
              `Downloading Chrome's built-in AI model… ${Math.round(e.loaded * 100)}% (first time only)`,
            )
          })
        },
      })
        .then(async (session) => {
          // Check there's a real model behind the API before trusting it.
          const probe = await session.clone()
          try {
            const reply = await probe.prompt(PROBE)
            if (isEcho(reply)) {
              session.destroy()
              throw new PromptApiUnusableError('no on-device model')
            }
          } finally {
            probe.destroy()
          }
          return session
        })
        .catch((err: unknown) => {
          base = null
          throw err
        })
      return base.then(() => undefined)
    },

    transcribe(audio) {
      const run = async () => {
        const session = await base!
        // A fresh copy per phrase, so earlier phrases don't fill the context.
        const phrase = await session.clone()
        try {
          const buffer = new AudioBuffer({
            length: audio.length,
            sampleRate: WHISPER_RATE,
            numberOfChannels: 1,
          })
          buffer.copyToChannel(audio as Float32Array<ArrayBuffer>, 0)
          const out = await phrase.prompt([
            {
              role: 'user',
              content: [
                { type: 'text', value: 'Transcribe this audio.' },
                { type: 'audio', value: buffer },
              ],
            },
          ])
          if (isEcho(out)) throw new PromptApiUnusableError('no on-device model')
          return clean(out)
        } finally {
          phrase.destroy()
        }
      }
      const result = queue.then(run, run)
      queue = result.catch(() => {})
      return result
    },

    dispose() {
      void base?.then((s) => s.destroy()).catch(() => {})
      base = null
    },
  }
}
