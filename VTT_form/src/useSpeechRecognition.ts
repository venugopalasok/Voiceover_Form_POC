import { useCallback, useEffect, useRef, useState } from 'react'
import { createTranscriber, describeModel, isNoise } from './transcribers'
import { encodeWav } from './transcribers/wav'
import { WHISPER_RATE } from './transcribers/types'
import type { SpeechSettings } from './transcribers/speechSettings'
import type { FieldName } from './voiceParser'
import type { PersonDetails } from './fields'

/*
 * Speech-to-text using the server and model in the settings (see
 * transcribers/models.ts).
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

const MIC_ERRORS: Record<string, string> = {
  NotAllowedError: 'Microphone access was blocked. Allow it in your browser settings.',
  NotFoundError: 'No microphone was found.',
  NotReadableError: 'The microphone is being used by another app.',
}

const message = (err: unknown) => (err instanceof Error ? err.message : String(err))

/** What the form looked like when a phrase was spoken. */
export type ClipContext = { activeField: FieldName | null; values: PersonDetails }

export type SpeechOptions = {
  /**
   * ?debug only: send each phrase's audio to the dev server, which saves
   * it in eval/clips for scripts/eval.ts (see vite.config.ts).
   */
  saveClips?: boolean
  getContext?: () => ClipContext
  /** Called when a phrase has been recorded and sent off (tap-to-talk stops here). */
  onPhraseEnd?: () => void
}

const asDataUrl = (blob: Blob) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result as string)
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(blob)
  })

/** Save one phrase as a test clip. Only the dev server has this endpoint. */
async function saveClip(
  wav: Blob,
  transcript: string,
  ignored: boolean,
  settings: SpeechSettings,
  context: ClipContext | undefined,
) {
  // Never write an API key into a file (JSON leaves out undefined).
  const safeSettings = { ...settings, apiKey: undefined }
  const res = await fetch('/__eval/clip', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      wav: await asDataUrl(wav),
      transcript,
      ignored,
      settings: safeSettings,
      activeField: context?.activeField ?? null,
      valuesBefore: context?.values ?? null,
    }),
  })
  if (!res.ok) throw new Error(`the dev server replied ${res.status}. Is this \`npm run dev\`?`)
}

type Stage = 'idle' | 'loading' | 'listening'

export function useSpeechRecognition(
  onFinal: (text: string) => void,
  settings: SpeechSettings,
  options: SpeechOptions = {},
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
  // True while a phrase is being recorded (someone is talking).
  const [speaking, setSpeaking] = useState(false)
  // True when the browser won't start audio until the page is clicked.
  const [needsGesture, setNeedsGesture] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [pending, setPending] = useState(0)
  const [engine] = useState(() => createTranscriber(settings))
  // Settings changes apply to the next phrase, without restarting the mic.
  useEffect(() => {
    engine.setSettings(settings)
  }, [engine, settings])
  const [debugClips, setDebugClips] = useState<DebugClip[]>([])
  const nextClipId = useRef(0)
  const stopAudio = useRef<(() => void) | null>(null)
  const starting = useRef(false)
  // Goes up on every start and stop. A start() still waiting for the mic
  // or the model checks it, and gives up if the mic was turned off meanwhile.
  const session = useRef(0)
  const onFinalRef = useRef(onFinal)
  const optionsRef = useRef(options)
  const settingsRef = useRef(settings)
  useEffect(() => {
    onFinalRef.current = onFinal
    optionsRef.current = options
    settingsRef.current = settings
  })

  const loadModel = useCallback(() => engine.prepare(), [engine])

  const transcribe = useCallback(
    async (chunks: Float32Array[], rate: number) => {
      setPending((n) => n + 1)
      try {
        const audio = await to16k(concat(chunks), rate)
        // Settings as they are when the phrase is sent, saved with the clip.
        const sentWith = settingsRef.current
        const text = (await engine.transcribe(audio)).trim()
        const ignored = isNoise(text)
        const { saveClips, getContext } = optionsRef.current
        // DEV is false in production builds, which drops this code entirely.
        if (import.meta.env.DEV && DEBUG && saveClips) {
          saveClip(encodeWav(audio), text, ignored, sentWith, getContext?.()).catch((err) =>
            setError(`Couldn't save the test clip: ${message(err)}`),
          )
        }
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
        // The server answered, so an earlier failure no longer applies.
        setError(null)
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
    // Cancels a start() that's still loading, and lets the mic be
    // turned on again straight away.
    session.current++
    starting.current = false
    stopAudio.current?.()
    stopAudio.current = null
    setStage('idle')
    setInterim('')
    setSpeaking(false)
  }, [])

  const start = useCallback(async () => {
    // Already on or starting (e.g. hands-free mode started it).
    if (!supported || stopAudio.current || starting.current) return
    starting.current = true
    const id = ++session.current
    const cancelled = () => session.current !== id
    setError(null)
    setStage('loading')

    // Everything opened so far, released if starting fails or is cancelled.
    let openStream: MediaStream | null = null
    let openCtx: AudioContext | null = null
    let removeGestureListeners = () => {}
    const release = () => {
      removeGestureListeners()
      setNeedsGesture(false)
      openStream?.getTracks().forEach((t) => t.stop())
      void openCtx?.close()
    }

    try {
      // Ask for the mic and check the speech server at the same time.
      // Wait for both, so a mic granted after the server check failed
      // is still released.
      const [mic, server] = await Promise.allSettled([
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
      if (mic.status === 'fulfilled') openStream = mic.value
      if (mic.status === 'rejected') throw mic.reason
      if (server.status === 'rejected') throw server.reason
      const stream = mic.value
      if (cancelled()) return release()

      const ctx = new AudioContext()
      openCtx = ctx
      // Browsers may keep audio paused until the user clicks or types on
      // the page, e.g. when hands-free mode starts the mic on page load.
      // Wait for that, rather than listening to silence.
      if (ctx.state === 'suspended') {
        await Promise.race([ctx.resume(), new Promise((r) => setTimeout(r, 300))])
        if (cancelled()) return release()
      }
      if (ctx.state === 'suspended') {
        setNeedsGesture(true)
        const resume = () => {
          void ctx.resume().then(() => setNeedsGesture(false))
          removeGestureListeners()
        }
        window.addEventListener('pointerdown', resume)
        window.addEventListener('keydown', resume)
        removeGestureListeners = () => {
          window.removeEventListener('pointerdown', resume)
          window.removeEventListener('keydown', resume)
        }
      }
      const url = URL.createObjectURL(
        new Blob([RECORDER_WORKLET], { type: 'application/javascript' }),
      )
      try {
        await ctx.audioWorklet.addModule(url)
      } finally {
        URL.revokeObjectURL(url)
      }
      if (cancelled()) return release()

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
        const sent = speechMs >= MIN_SPEECH_MS
        if (sent) void transcribe(phrase, rate)
        phrase = []
        speechMs = silenceMs = phraseMs = 0
        setSpeaking(false)
        // After this audio callback, so a stop() it triggers doesn't run inside it.
        if (sent) setTimeout(() => optionsRef.current.onPhraseEnd?.(), 0)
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
          setSpeaking(true)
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
        release()
      }

      setStage('listening')
      setInterim('')
    } catch (err) {
      release()
      // A cancelled start's error is stale: the mic was turned off anyway.
      if (!cancelled()) {
        setError(message(err))
        setStage('idle')
        setInterim('')
      }
    } finally {
      // A stop() meanwhile has already reset this for the next start().
      if (!cancelled()) starting.current = false
    }
  }, [supported, loadModel, transcribe])

  // Check the server and load the model on page load, and again shortly
  // after the model is changed, so the next phrase doesn't wait for it.
  // Errors only show once the user clicks the mic.
  const { engine: engineId, serverUrl, model } = settings
  useEffect(() => {
    if (!supported) return
    const timer = setTimeout(() => loadModel().catch(() => {}), 800)
    return () => clearTimeout(timer)
  }, [supported, loadModel, engineId, serverUrl, model])

  // Release the mic if the component unmounts, including one still starting.
  // (React's StrictMode unmounts and remounts once in development; resetting
  // `starting` lets the remount's start() run.)
  useEffect(
    () => () => {
      session.current++
      starting.current = false
      stopAudio.current?.()
      stopAudio.current = null
    },
    [],
  )

  const transcribing = pending > 0
  return {
    supported,
    unsupportedReason,
    /** Which model is in use, e.g. "whisper.cpp: large-v3-turbo". */
    engineLabel: describeModel(settings),
    /** True from the click until the mic is off (includes model loading). */
    listening: stage !== 'idle',
    loading: stage === 'loading',
    /** True while someone is talking and a phrase is being recorded. */
    speaking,
    /** The browser is waiting for a click or key press before audio can start. */
    needsGesture,
    interim: interim || (transcribing ? 'Transcribing…' : ''),
    error,
    start,
    stop,
    /** Only filled when the page is opened with ?debug. */
    debug: DEBUG,
    debugClips,
  }
}
