import { currentPreset, type SpeechSettings } from './speechSettings'
import type { EngineId } from './models'
import type { SpeechEngine } from './types'
import { openaiCompatible } from './openaiCompatible'
import { whisperCpp } from './whisperCpp'

/** Every kind of speech server the app can use. See models.ts to pick one. */
const ENGINES: Record<EngineId, SpeechEngine> = {
  'whisper.cpp': whisperCpp,
  openai: openaiCompatible,
}

/** What Whisper sometimes "hears" in silence or noise. Such phrases are dropped. */
export const isNoise = (text: string) =>
  !text ||
  /^[[(].*[\])]$/.test(text) || // [BLANK_AUDIO], (music), ...
  /^(you|thank you\.?|\.+|no speech( detected)?\.?)$/i.test(text) ||
  // Whisper learned these from video subtitles and "hears" them in silence.
  /^(?:(?:thank you|thanks)(?: (?:so|very) much)? for (?:watching|listening)|please subscribe|(?:like and |don't forget to )?subscribe(?: to (?:my|the|our) channel)?|see you (?:next time|in the next video)|subtitles? by .*|transcribed by .*|amara\.org.*)[.!]*$/i.test(
    text.trim(),
  )

/** Short name for the status line, e.g. "whisper.cpp: large-v3-turbo". */
export function describeModel(s: SpeechSettings): string {
  const preset = currentPreset(s)
  if (preset) return preset.label
  return `${s.engine}${s.model ? `: ${s.model}` : ''}`
}

/**
 * Sends phrases to whichever server the settings name. Settings are read
 * on every call, so `setSettings` takes effect on the next phrase.
 */
export function createTranscriber(initial: SpeechSettings) {
  let settings = initial
  // One request at a time, so phrases come back in the order spoken.
  let queue: Promise<unknown> = Promise.resolve()

  return {
    setSettings(next: SpeechSettings) {
      settings = next
    },
    prepare() {
      return ENGINES[settings.engine].prepare(settings)
    },
    transcribe(audio: Float32Array): Promise<string> {
      const s = settings
      const run = () => ENGINES[s.engine].transcribe(audio, s)
      const result = queue.then(run, run)
      queue = result.catch(() => {})
      return result
    },
  }
}
