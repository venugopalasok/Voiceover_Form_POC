/*
 * Scores speech settings against the labelled clips in eval/clips.
 *
 *   npm run eval                       every config in eval/configs.json
 *   npm run eval -- --only app,turbo   just these configs
 *
 * For each config it sends every clip to the speech server, corrects and
 * routes the transcript through the same code as the app (src/correction/),
 * and reports word error rate and how often each field got the right value.
 * Configs that differ only in text correction reuse the transcripts.
 * See eval/README.md for recording and labelling clips.
 */
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { loadEnv } from 'vite'
import { EMPTY, FIELDS, type PersonDetails } from '../src/fields'
import { correctPhrase } from '../src/correction'
import type { FieldName } from '../src/voiceParser'
import { isNoise } from '../src/transcribers'
import { findModel } from '../src/transcribers/models'
import { openaiCompatible } from '../src/transcribers/openaiCompatible'
import { applyPreset, settingsFromEnv, type SpeechSettings } from '../src/transcribers/speechSettings'
import type { SpeechEngine } from '../src/transcribers/types'
import { decodeWav } from '../src/transcribers/wav'
import { whisperCpp } from '../src/transcribers/whisperCpp'

const ROOT = resolve(import.meta.dirname, '..')
const CLIPS_DIR = join(ROOT, 'eval', 'clips')
const RESULTS_DIR = join(ROOT, 'eval', 'results')
const ENGINES: Record<SpeechSettings['engine'], SpeechEngine> = {
  'whisper.cpp': whisperCpp,
  openai: openaiCompatible,
}

type Clip = {
  id: string
  /** "en", "ml" or "mixed": the language actually spoken. */
  spoken?: string
  /** What was said (for "ml" or "mixed", its English meaning). */
  reference?: string
  /** The field values this phrase should produce. */
  expected?: Partial<Record<FieldName, string>>
  activeField?: FieldName | null
  valuesBefore?: PersonDetails | null
}

type Config = {
  name: string
  /** A model id from src/transcribers/models.ts. */
  model?: string
  /** Settings to change from the app's defaults (.env + .env.local). */
  settings?: Partial<SpeechSettings>
}

type ClipResult = {
  id: string
  spoken: string
  transcript: string
  ms: number
  wer: number | null
  fields: { field: FieldName; expected: string; got: string; ok: boolean }[]
  /** Fields filled that the clip didn't expect. */
  unexpected: FieldName[]
  /** The transcript after the rule-based fixes. */
  corrected: string
  /** Which correction stage decided the values. */
  source: 'rules' | 'llm'
  /** How long the LLM took, if it was asked. */
  llmMs: number | null
  error?: string
}

/* --------------------------------------------------------------- scoring */

const NUMBER_WORDS: Record<string, string> = {
  zero: '0', one: '1', two: '2', three: '3', four: '4', five: '5', six: '6',
  seven: '7', eight: '8', nine: '9', ten: '10', eleven: '11', twelve: '12',
}

/** Lower case, no punctuation, number words as digits. */
export function wordsOf(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[’]/g, "'")
    .replace(/[^\p{L}\p{N}'@\s]/gu, ' ')
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => NUMBER_WORDS[w] ?? w)
}

/** Word error rate: edits needed to turn the transcript into the reference, per reference word. */
export function wer(reference: string, hypothesis: string): number {
  const ref = wordsOf(reference)
  const hyp = wordsOf(hypothesis)
  if (!ref.length) return hyp.length ? 1 : 0
  let prev = Array.from({ length: hyp.length + 1 }, (_, j) => j)
  for (let i = 1; i <= ref.length; i++) {
    const cur = [i]
    for (let j = 1; j <= hyp.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (ref[i - 1] === hyp[j - 1] ? 0 : 1))
    }
    prev = cur
  }
  return prev[hyp.length] / ref.length
}

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()

async function scoreFields(clip: Clip, transcript: string, settings: SpeechSettings) {
  const before = { ...EMPTY, ...clip.valuesBefore }
  // The app drops what it takes for noise, so nothing gets filled.
  const corrected = isNoise(transcript)
    ? null
    : await correctPhrase(transcript, before, clip.activeField ?? null, settings)
  const after = corrected?.values ?? before
  const expected = clip.expected ?? {}
  const fields = (Object.entries(expected) as [FieldName, string][]).map(([field, want]) => ({
    field,
    expected: want,
    got: after[field],
    ok: same(after[field], want),
  }))
  const unexpected = FIELDS.map((f) => f.name).filter(
    (f) => !(f in expected) && after[f] !== before[f],
  )
  return {
    fields,
    unexpected,
    corrected: corrected?.text ?? transcript,
    source: corrected?.source ?? 'rules',
    llmMs: corrected?.llm?.ms ?? null,
  }
}

// Transcripts by speech settings and clip, so configs that only change the
// text correction don't transcribe everything again.
const transcripts = new Map<string, { transcript: string; ms: number; error?: string }>()
const speechKey = (s: SpeechSettings) =>
  JSON.stringify({ ...s, correction: undefined, llmUrl: undefined, llmModel: undefined })

/* ------------------------------------------------------------------- run */

async function loadClips(): Promise<{ clip: Clip; audio: Float32Array }[]> {
  let names: string[]
  try {
    names = (await readdir(CLIPS_DIR)).filter((n) => n.endsWith('.json')).sort()
  } catch {
    names = []
  }
  const clips = []
  let unlabelled = 0
  for (const name of names) {
    const clip = JSON.parse(await readFile(join(CLIPS_DIR, name), 'utf8')) as Clip
    const labelled = !!clip.reference?.trim() || Object.keys(clip.expected ?? {}).length > 0
    if (!labelled) {
      unlabelled++
      continue
    }
    const audio = decodeWav(await readFile(join(CLIPS_DIR, name.replace(/\.json$/, '.wav'))))
    clips.push({ clip, audio })
  }
  if (unlabelled) console.log(`Skipping ${unlabelled} clip(s) with no reference or expected values yet.`)
  return clips
}

function settingsFor(config: Config, defaults: SpeechSettings): SpeechSettings {
  let s = defaults
  if (config.model) {
    const preset = findModel(config.model)
    if (!preset) throw new Error(`Config "${config.name}": no model "${config.model}" in models.ts`)
    s = applyPreset(s, preset)
  }
  // A cloud API key comes from the environment, never from configs.json.
  return { ...s, ...config.settings, apiKey: process.env.SPEECH_API_KEY ?? '' }
}

async function runConfig(settings: SpeechSettings, clips: Awaited<ReturnType<typeof loadClips>>) {
  const engine = ENGINES[settings.engine]
  // Switch models (whisper.cpp) before timing anything.
  await engine.prepare(settings)
  const results: ClipResult[] = []
  for (const { clip, audio } of clips) {
    const key = `${speechKey(settings)}|${clip.id}`
    let heard = transcripts.get(key)
    if (!heard) {
      const started = performance.now()
      try {
        heard = { transcript: (await engine.transcribe(audio, settings)).trim(), ms: 0 }
      } catch (err) {
        heard = { transcript: '', ms: 0, error: err instanceof Error ? err.message : String(err) }
      }
      heard.ms = performance.now() - started
      if (!heard.error) transcripts.set(key, heard)
    }
    const { transcript, ms, error } = heard
    const spoken = clip.spoken?.trim() || 'en'
    results.push({
      id: clip.id,
      spoken,
      transcript,
      ms,
      // Only verbatim English references give a meaningful WER.
      wer: spoken === 'en' && clip.reference?.trim() && !error ? wer(clip.reference, transcript) : null,
      ...(await scoreFields(clip, transcript, settings)),
      error,
    })
    process.stdout.write('.')
  }
  process.stdout.write('\n')
  return results
}

const pct = (n: number | null) => (n === null ? '–' : `${(n * 100).toFixed(1)}%`)
const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null)
const median = (xs: number[]) => {
  if (!xs.length) return null
  const s = [...xs].sort((a, b) => a - b)
  return s[Math.floor(s.length / 2)]
}

function summarise(results: ClipResult[]) {
  const fields = results.flatMap((r) => r.fields)
  const accuracy = (fs: typeof fields) => (fs.length ? fs.filter((f) => f.ok).length / fs.length : null)
  const byField = Object.fromEntries(
    FIELDS.map((f) => [f.name, accuracy(fields.filter((x) => x.field === f.name))]),
  ) as Record<FieldName, number | null>
  const bySpoken = Object.fromEntries(
    [...new Set(results.map((r) => r.spoken))].map((lang) => [
      lang,
      accuracy(results.filter((r) => r.spoken === lang).flatMap((r) => r.fields)),
    ]),
  )
  return {
    clips: results.length,
    errors: results.filter((r) => r.error).length,
    wer: mean(results.flatMap((r) => (r.wer === null ? [] : [r.wer]))),
    fieldAccuracy: accuracy(fields),
    byField,
    bySpoken,
    unexpectedFills: results.reduce((n, r) => n + r.unexpected.length, 0),
    medianMs: median(results.filter((r) => !r.error).map((r) => r.ms)),
    llmShare: results.length
      ? results.filter((r) => r.llmMs !== null).length / results.length
      : null,
    llmMedianMs: median(results.flatMap((r) => (r.llmMs === null ? [] : [r.llmMs]))),
  }
}

async function main() {
  const { values: args } = parseArgs({
    options: { only: { type: 'string' }, worst: { type: 'string', default: '8' } },
  })
  // The same defaults as `npm run dev`: .env, then .env.local.
  const defaults = settingsFromEnv(loadEnv('development', ROOT, 'VITE_'))
  const allConfigs = JSON.parse(await readFile(join(ROOT, 'eval', 'configs.json'), 'utf8')) as Config[]
  const only = args.only?.split(',').map((s) => s.trim())
  const configs = only ? allConfigs.filter((c) => only.includes(c.name)) : allConfigs
  if (only && configs.length !== only.length) {
    throw new Error(`Unknown config in --only. Known: ${allConfigs.map((c) => c.name).join(', ')}`)
  }

  const clips = await loadClips()
  if (!clips.length) {
    console.log('No labelled clips in eval/clips yet. See eval/README.md.')
    return
  }

  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  await mkdir(RESULTS_DIR, { recursive: true })
  const rows: Record<string, unknown>[] = []

  for (const config of configs) {
    const settings = settingsFor(config, defaults)
    const correction = settings.correction === 'rules+llm' ? `rules+llm (${settings.llmModel})` : settings.correction
    console.log(
      `\n${config.name}: ${settings.engine} ${settings.model || "(server's model)"}${settings.translate ? ', translate' : ''}, correction ${correction}`,
    )
    let results: ClipResult[]
    try {
      results = await runConfig(settings, clips)
    } catch (err) {
      console.log(`  failed: ${err instanceof Error ? err.message : String(err)}`)
      continue
    }
    const summary = summarise(results)
    // JSON leaves out undefined, so the API key is never written.
    const savedSettings = { ...settings, apiKey: undefined }
    await writeFile(
      join(RESULTS_DIR, `${stamp}-${config.name}.json`),
      `${JSON.stringify({ config, settings: savedSettings, summary, results }, null, 2)}\n`,
    )

    const worst = results
      .filter((r) => r.error || r.fields.some((f) => !f.ok) || r.unexpected.length)
      .slice(0, Number(args.worst))
    for (const r of worst) {
      const misses = r.fields.filter((f) => !f.ok).map((f) => `${f.field}: want "${f.expected}", got "${f.got}"`)
      if (r.unexpected.length) misses.push(`also filled ${r.unexpected.join(', ')}`)
      const fixed = r.corrected !== r.transcript ? ` → "${r.corrected}"` : ''
      console.log(`  ✗ ${r.id} [${r.spoken}, ${r.source}] "${r.transcript}"${fixed}${r.error ? ` ERROR ${r.error}` : ''}`)
      for (const m of misses) console.log(`      ${m}`)
    }

    rows.push({
      config: config.name,
      clips: summary.clips,
      'field acc': pct(summary.fieldAccuracy),
      ...Object.fromEntries(Object.entries(summary.bySpoken).map(([k, v]) => [`acc ${k}`, pct(v)])),
      'WER (en)': pct(summary.wer),
      'extra fills': summary.unexpectedFills,
      'median ms': summary.medianMs === null ? '–' : Math.round(summary.medianMs),
      'LLM asked': pct(summary.llmShare),
      'LLM ms': summary.llmMedianMs === null ? '–' : Math.round(summary.llmMedianMs),
      errors: summary.errors,
    })
  }

  if (!rows.length) {
    console.log('\nNo config finished, so there is nothing to compare.')
    process.exitCode = 1
    return
  }
  console.log('\nSummary (per-field accuracy and every clip are in eval/results):')
  console.table(rows)
}

// Only run when executed, so the scoring functions can be imported for checks.
if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : err)
    process.exitCode = 1
  })
}
