import { useCallback, useEffect, useRef, useState } from 'react'
import {
  createPromptApiTranscriber,
  isPromptApiAvailable,
  PromptApiUnusableError,
} from './transcribers/promptApi'
import { WHISPER_RATE, type Transcriber } from './transcribers/types'
import { createWhisperTranscriber } from './transcribers/whisper'

/*
 * On-device speech-to-text. Uses Chrome's built-in Prompt API (Gemini
 * Nano) when the browser has it, and falls back to Whisper running in
 * the page (transformers.js) everywhere else. Audio never leaves the device.
 *
 * Neither engine transcribes a live stream, so we record the mic
 * continuously and cut it into phrases at each pause.
 */

// A phrase ends after this much silence...
const SILENCE_MS = 700
// ...and must contain at least this much speech to be sent.
const MIN_SPEECH_MS = 300
// Keep a little audio from before speech started, so first syllables aren't clipped.
const PRE_ROLL_MS = 300
// Cut long monologues so each clip stays short.
const MAX_PHRASE_MS = 15000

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

/** Resample to 16 kHz mono, which both engines handle well. */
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

// What the engines sometimes "hear" in silence or noise.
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

export function useSpeechRecognition(onFinal: (text: string) => void) {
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
  const [engineLabel, setEngineLabel] = useState<string | null>(null)

  const engineRef = useRef<Promise<Transcriber> | null>(null)
  const stopAudio = useRef<(() => void) | null>(null)
  // Progress is only shown once the user has clicked the mic, not during
  // a silent background preload.
  const showProgress = useRef(false)
  const onFinalRef = useRef(onFinal)
  useEffect(() => {
    onFinalRef.current = onFinal
  })

  /** Pick the engine once: Chrome's Prompt API if present, else Whisper. */
  const getEngine = useCallback(() => {
    engineRef.current ??= isPromptApiAvailable().then((ok) => {
      const engine = ok ? createPromptApiTranscriber() : createWhisperTranscriber()
      setEngineLabel(engine.label)
      return engine
    })
    return engineRef.current
  }, [])

  /** Swap to Whisper when the Prompt API turns out not to work. */
  const fallBackToWhisper = useCallback(async () => {
    const old = await engineRef.current
    old?.dispose()
    const whisper = createWhisperTranscriber()
    engineRef.current = Promise.resolve(whisper)
    setEngineLabel(whisper.label)
    return whisper
  }, [])

  /**
   * Load the chosen engine. `fromClick` is false for the background
   * preload, which must never start a download.
   */
  const loadModel = useCallback(
    async (fromClick: boolean) => {
      const onProgress = (msg: string) => {
        if (showProgress.current) setInterim(msg)
      }
      let engine = await getEngine()
      try {
        await engine.load(onProgress)
      } catch (err) {
        if (!(err instanceof PromptApiUnusableError)) throw err
        engine = await fallBackToWhisper()
        if (fromClick || (await engine.canLoadSilently())) {
          await engine.load(onProgress)
        }
      }
      return engine
    },
    [getEngine, fallBackToWhisper],
  )

  const transcribe = useCallback(
    async (chunks: Float32Array[], rate: number) => {
      setPending((n) => n + 1)
      try {
        const audio = await to16k(concat(chunks), rate)
        let engine = await getEngine()
        let text: string
        try {
          text = await engine.transcribe(audio.slice())
        } catch (err) {
          if (!(err instanceof PromptApiUnusableError)) throw err
          // Retry this phrase with Whisper and use it from now on.
          engine = await fallBackToWhisper()
          await engine.load((msg) => setInterim(msg))
          setInterim('')
          text = await engine.transcribe(audio)
        }
        text = text.trim()
        if (!isNoise(text)) onFinalRef.current(text)
      } catch (err) {
        setError(`Transcription failed: ${message(err)}`)
      } finally {
        setPending((n) => n - 1)
      }
    },
    [getEngine, fallBackToWhisper],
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
      // Ask for the mic and load the model at the same time. Starting the
      // load here, inside the click, matters: Chrome only allows the
      // built-in model to download in response to a user action.
      const [stream] = await Promise.all([
        navigator.mediaDevices
          .getUserMedia({
            audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true },
          })
          .catch((err: unknown) => {
            const name = err instanceof Error ? err.name : ''
            throw new Error(MIC_ERRORS[name] ?? message(err))
          }),
        loadModel(true).catch((err: unknown) => {
          throw new Error(`Couldn't load the speech model: ${message(err)}`)
        }),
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
        const isSpeech = level > Math.max(0.01, noiseFloor * 3)

        if (phrase.length === 0) {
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

  // Choose the engine on page load, and if its model is already on this
  // device, load it now so the mic is ready the moment it's clicked.
  // Nothing is downloaded until the user clicks the mic.
  useEffect(() => {
    if (!supported) return
    let cancelled = false
    void getEngine()
      .then((engine) => engine.canLoadSilently())
      .then((silent) => {
        if (silent && !cancelled) loadModel(false).catch(() => {})
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [supported, getEngine, loadModel])

  // Release the mic and the model if the component unmounts.
  useEffect(
    () => () => {
      stopAudio.current?.()
      void engineRef.current?.then((e) => e.dispose())
    },
    [],
  )

  const transcribing = pending > 0
  return {
    supported,
    unsupportedReason,
    /** Which engine is in use, once chosen, e.g. "Chrome built-in AI". */
    engineLabel,
    /** True from the click until the mic is off (includes model loading). */
    listening: stage !== 'idle',
    loading: stage === 'loading',
    interim: interim || (transcribing ? 'Transcribing…' : ''),
    error,
    start,
    stop,
  }
}
