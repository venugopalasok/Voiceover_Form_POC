import type { SpeechSettings } from './speechSettings'

/**
 * One kind of speech server. To support a new one, write a file like
 * openaiCompatible.ts, add its id to EngineId in models.ts and register
 * it in index.ts.
 */
export interface SpeechEngine {
  /** Get ready before the mic starts, e.g. check the server is up. */
  prepare(settings: SpeechSettings): Promise<void>
  /** Turn one 16 kHz mono phrase into text. */
  transcribe(audio: Float32Array, settings: SpeechSettings): Promise<string>
}

export const WHISPER_RATE = 16000
