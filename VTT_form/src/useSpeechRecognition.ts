import { useCallback, useEffect, useRef, useState } from 'react'
import { createLocalWhisperTranscriber, encodeWav } from './transcribers/localWhisper'
import { WHISPER_RATE } from './transcribers/types'
import type { WhisperSettings } from './transcribers/whisperSettings'

/*
 * Speech-to-text using Whisper Turbo on a locally hosted whisper.cpp
 * server (see transcribers/localWhisper.ts).
 *
 * The server transcribes whole clips rather than a live stream, so we
 * record the mic continuously and send one clip per phrase, cutting at
 * each pause.
 */

// A phrase ends after this much silence. Long enough to survive the
// natural pauses people make mid-sentence, e.g. while spelling an email.
const SILENCE_MS = 1100
// ...and must contain at least this much speech to be sent.
const MIN_SPEECH_MS = 250
// Keep audio from before speech was detected, so soft first sounds
// ("f", "s", "h") aren't clipped.
const PRE_ROLL_MS = 500
// Cut long monologues so each clip stays short.
const MAX_PHRASE_MS = 15000

// Loudness thresholds, relative to the room's background level.
// Starting a phrase needs a clear jump; once talking, quieter sounds
// (trailing consonants, soft words) still count as speech.
const START_RATIO = 3
const CONTINUE_RATIO = 1.8
const MIN_START_LEVEL = 0.01
const MIN_CONTINUE_LEVEL = 0.006

// Add ?debug to the URL to see and replay every clip sent to Whisper.
const DEBUG =
  typeof location !== 'undefined' && new URLSearchParams(location.search).has('debug')
const MAX_DEBUG_CLIPS = 10

export type DebugClip = {
  id: number
  /** Playable WAV of exactly what was sent. */
  url: string
  seconds: number
  /** Loudest moment, 0–1; very low values mean the mic level is too quiet. */
  peak: number
  /** Raw text from Whisper, before any cleanup or field matching. */
  text: string
  ignored: boolean
}

// Captures raw mic samples in batches. Inlined so there's no extra file to serve.
const RECORDER_WORKLET = `
class Recorder extends AudioWorkletProcessor {
  constructor() { super(); this.buf = new Float32Array(2048); this.n = 0 }
  process(inputs) {
    const ch = inputs[0] && inputs[0][0]
    if (ch) {
      for (let i = 0; i < ch.length; i++) {
        this.buf[this.n++] = ch[i]
        if (this.n === this.buf.length) { this.port.postMessage(this.buf.slice()); this.n = 0 }
      }
    }
    return true
  }
}
registerProcessor('recorder', Recorder)
`

const rms = (s: Float32Array) => {
  let sum = 0
  for (let i = 0; i < s.length; i++) sum += s[i] * s[i]
  return Math.sqrt(sum / s.length)
}

function concat(chunks: Float32Array[]) {
  const out = new Float32Array(chunks.reduce((n, c) => n + c.length, 0))
  let offset = 0
  for (const c of chunks) {
    out.set(c, offset)
    offset += c.length
  }
  return out
}

/** Resample to the 16 kHz mono Whisper expects. */
async function to16k(samples: Float32Array, fromRate: number) {
  if (fromRate === WHISPER_RATE) return samples
  const length = Math.ceil((samples.length * WHISPER_RATE) / fromRate)
  const ctx = new OfflineAudioContext(1, length, WHISPER_RATE)
  const buffer = ctx.createBuffer(1, samples.length, fromRate)
  buffer.copyToChannel(samples as Float32Array<ArrayBuffer>, 0)
  const src = ctx.createBufferSource()
  src.buffer = buffer
  src.connect(ctx.destination)
  src.start()
  return (await ctx.startRendering()).getChannelData(0)
}

// What Whisper sometimes "hears" in silence or noise.
const isNoise = (text: string) =>
  !text ||
  /^[[(].*[\])]$/.test(text) || // [BLANK_AUDIO], (music), ...
  /^(you|thank you\.?|thanks for watching!?|\.+|no speech( detected)?\.?)$/i.test(text)

const MIC_ERRORS: Record<string, string> = {
  NotAllowedError: 'Microphone access was blocked. Allow it in your browser settings.',
  NotFoundError: 'No microphone was found.',
  NotReadableError: 'The microphone is being used by another app.',
}

const message = (err: unknown) => (err instanceof Error ? err.message : String(err))

type Stage = 'idle' | 'loading' | 'listening'

export function useSpeechRecognition(
  onFinal: (text: string) => void,
  settings: WhisperSettings,
) {
  const supported =
    typeof window !== 'undefined' &&
    !!navigator.mediaDevices?.getUserMedia &&
    typeof AudioWorkletNode !== 'undefined'
  const unsupportedReason = supported
    ? null
    : "Voice input isn't available in this browser."

  const [stage, setStage] = useState<Stage>('idle')
  const [interim, setInterim] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [pending, setPending] = useState(0)
  const [engine] = useState(() => createLocalWhisperTranscriber(settings))
  // Settings changes apply to the next phrase, without restarting the mic.
  useEffect(() => {
    engine.setSettings(settings)
  }, [engine, settings])
  const [debugClips, setDebugClips] = useState<DebugClip[]>([])
  const nextClipId = useRef(0)
  const stopAudio = useRef<(() => void) | null>(null)
  // Progress is only shown once the user has clicked the mic, not during
  // the background check on page load.
  const showProgress = useRef(false)
  const onFinalRef = useRef(onFinal)
  useEffect(() => {
    onFinalRef.current = onFinal
  })

  const loadModel = useCallback(
    () =>
      engine.load((msg) => {
        if (showProgress.current) setInterim(msg)
      }),
    [engine],
  )

  const transcribe = useCallback(
    async (chunks: Float32Array[], rate: number) => {
      setPending((n) => n + 1)
      try {
        const audio = await to16k(concat(chunks), rate)
        const text = (await engine.transcribe(audio)).trim()
        const ignored = isNoise(text)
        if (DEBUG) {
          const clip: DebugClip = {
            id: nextClipId.current++,
            url: URL.createObjectURL(encodeWav(audio)),
            seconds: audio.length / WHISPER_RATE,
            peak: audio.reduce((m, v) => Math.max(m, Math.abs(v)), 0),
            text,
            ignored,
          }
          console.debug('[voice] clip', clip)
          setDebugClips((prev) => {
            const next = [clip, ...prev]
            next.slice(MAX_DEBUG_CLIPS).forEach((c) => URL.revokeObjectURL(c.url))
            return next.slice(0, MAX_DEBUG_CLIPS)
          })
        }
        if (!ignored) onFinalRef.current(text)
      } catch (err) {
        setError(`Transcription failed: ${message(err)}`)
      } finally {
        setPending((n) => n - 1)
      }
    },
    [engine],
  )

  const stop = useCallback(() => {
    stopAudio.current?.()
    stopAudio.current = null
    setStage('idle')
    setInterim('')
  }, [])

  const start = useCallback(async () => {
    if (!supported) return
    setError(null)
    setStage('loading')
    showProgress.current = true

    try {
      // Ask for the mic and check the speech server at the same time.
      const [stream] = await Promise.all([
        navigator.mediaDevices
          .getUserMedia({
            audio: {
              channelCount: 1,
              echoCancellation: true,
              // Browser noise suppression smears consonants, which hurts
              // Whisper more than the background noise it removes.
              noiseSuppression: false,
              // Keeps quiet and loud speakers at a similar level.
              autoGainControl: true,
            },
          })
          .catch((err: unknown) => {
            const name = err instanceof Error ? err.name : ''
            throw new Error(MIC_ERRORS[name] ?? message(err))
          }),
        loadModel(),
      ])

      const ctx = new AudioContext()
      const url = URL.createObjectURL(
        new Blob([RECORDER_WORKLET], { type: 'application/javascript' }),
      )
      await ctx.audioWorklet.addModule(url)
      URL.revokeObjectURL(url)

      const source = ctx.createMediaStreamSource(stream)
      const node = new AudioWorkletNode(ctx, 'recorder')
      source.connect(node)

      const rate = ctx.sampleRate
      const msPer = (n: number) => (n / rate) * 1000

      // Simple voice-activity detection on loudness.
      let noiseFloor = 0.005
      let preRoll: Float32Array[] = []
      let phrase: Float32Array[] = []
      let speechMs = 0
      let silenceMs = 0
      let phraseMs = 0

      const flush = () => {
        if (speechMs >= MIN_SPEECH_MS) void transcribe(phrase, rate)
        phrase = []
        speechMs = silenceMs = phraseMs = 0
      }

      node.port.onmessage = (e: MessageEvent<Float32Array>) => {
        const chunk = e.data
        const ms = msPer(chunk.length)
        const level = rms(chunk)
        const inPhrase = phrase.length > 0
        const isSpeech = inPhrase
          ? level > Math.max(MIN_CONTINUE_LEVEL, noiseFloor * CONTINUE_RATIO)
          : level > Math.max(MIN_START_LEVEL, noiseFloor * START_RATIO)

        if (!inPhrase) {
          if (!isSpeech) {
            // Slowly learn the room's background level while nobody's talking.
            noiseFloor = noiseFloor * 0.95 + level * 0.05
            preRoll.push(chunk)
            while (preRoll.length > 1 && msPer(preRoll.length * chunk.length) > PRE_ROLL_MS) {
              preRoll.shift()
            }
            return
          }
          phrase = preRoll
          preRoll = []
          setInterim('Hearing you…')
        }

        phrase.push(chunk)
        phraseMs += ms
        if (isSpeech) {
          speechMs += ms
          silenceMs = 0
        } else {
          silenceMs += ms
        }

        if (silenceMs >= SILENCE_MS || phraseMs >= MAX_PHRASE_MS) {
          flush()
          setInterim('')
        }
      }

      stopAudio.current = () => {
        // Send whatever was being said when the mic was turned off.
        if (phrase.length) flush()
        node.port.onmessage = null
        source.disconnect()
        node.disconnect()
        stream.getTracks().forEach((t) => t.stop())
        void ctx.close()
      }

      setStage('listening')
      setInterim('')
    } catch (err) {
      setError(message(err))
      setStage('idle')
      setInterim('')
    } finally {
      showProgress.current = false
    }
  }, [supported, loadModel, transcribe])

  // Check the speech server on page load so the first click is quick.
  // Errors only show once the user clicks the mic.
  useEffect(() => {
    if (supported) loadModel().catch(() => {})
  }, [supported, loadModel])

  // Release the mic if the component unmounts.
  useEffect(
    () => () => {
      stopAudio.current?.()
      engine.dispose()
    },
    [engine],
  )

  const transcribing = pending > 0
  return {
    supported,
    unsupportedReason,
    /** Which engine is in use, e.g. "Whisper Turbo (local server)". */
    engineLabel: engine.label,
    /** True from the click until the mic is off (includes model loading). */
    listening: stage !== 'idle',
    loading: stage === 'loading',
    interim: interim || (transcribing ? 'Transcribing…' : ''),
    error,
    start,
    stop,
    /** Only filled when the page is opened with ?debug. */
    debug: DEBUG,
    debugClips,
  }
}
