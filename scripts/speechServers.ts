/*
 * Starts the speech servers the app talks to, so they don't have to be run
 * by hand. `npm run dev` starts them (see vite.config.ts), and so does
 * `npm run speech` on its own, e.g. for `npm run eval`. Install them first
 * with `npm run speech:setup`.
 *
 *   whisper.cpp  Homebrew's whisper-server on :8080, run natively so it
 *                uses the Mac's GPU. Started from the models folder, so the
 *                app can switch models by file name (POST /load).
 *   Speaches     faster-whisper behind an OpenAI-style API on :8000, from
 *                .speech/speaches. Downloads its model on first start.
 *   Ollama       the local LLM for text correction (src/correction/) on
 *                :11434. Usually already running from the Ollama app.
 *
 * A server that's already running (e.g. started by hand) is left alone.
 * Each server's output goes to .speech/logs/<name>.log.
 *
 * Environment:
 *   SPEECH_SERVERS=whisper      start only these (comma-separated), or "off"
 *   WHISPER_MODELS_DIR=~/models where the ggml-*.bin files are (default: ~)
 */
import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync, mkdirSync, openSync, readdirSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { findModel, MODELS } from '../src/transcribers/models.ts'

type Env = Record<string, string | undefined>
type Log = (message: string) => void

type Server = {
  name: string
  url: string
  /** Where to check that it's up. */
  health: string
  /** First starts can take a while (Speaches downloads a model). */
  readyTimeoutMs: number
  /** How to run it, or why it can't be. */
  command: () => { cmd: string; args: string[]; cwd: string; env?: Env } | { skip: string }
}

const WHISPER_URL = 'http://127.0.0.1:8080'
const SPEACHES_URL = 'http://127.0.0.1:8000'
const OLLAMA_URL = 'http://127.0.0.1:11434'

function servers(root: string, env: Env): Record<string, Server> {
  return {
    whisper: {
      name: 'whisper.cpp',
      url: WHISPER_URL,
      health: WHISPER_URL,
      readyTimeoutMs: 120_000,
      command: () => {
        const dir = env.WHISPER_MODELS_DIR || homedir()
        const models = existsSync(dir) ? readdirSync(dir).filter((f) => /^ggml-.+\.bin$/.test(f)) : []
        // Start with the app's default model, so the first phrase needn't wait for a switch.
        const preset = findModel(env.VITE_SPEECH_MODEL)
        const wanted =
          preset?.engine === 'whisper.cpp' && preset.model ? preset.model : 'ggml-large-v3-turbo.bin'
        const model = models.includes(wanted) ? wanted : models[0]
        if (!model) {
          return { skip: `no ggml-*.bin model in ${dir}. Set WHISPER_MODELS_DIR to the folder that has them.` }
        }
        return {
          cmd: 'whisper-server',
          args: ['--host', '127.0.0.1', '--port', '8080', '--model', model],
          cwd: dir,
        }
      },
    },
    speaches: {
      name: 'Speaches',
      url: SPEACHES_URL,
      health: `${SPEACHES_URL}/health`,
      readyTimeoutMs: 30 * 60_000,
      command: () => {
        const dir = join(root, '.speech', 'speaches')
        const uvicorn = join(dir, '.venv', 'bin', 'uvicorn')
        if (!existsSync(uvicorn)) return { skip: 'not installed. Run `npm run speech:setup`.' }
        // The models the app's Speaches presets use (models.ts), fetched on first start.
        const preload = MODELS.filter((m) => m.engine === 'openai' && m.serverUrl?.includes(':8000')).map(
          (m) => m.model,
        )
        return {
          cmd: uvicorn,
          args: ['--factory', '--host', '127.0.0.1', '--port', '8000', 'speaches.main:create_app'],
          cwd: dir,
          env: {
            // The app calls it from the browser. It only listens on this
            // computer, like whisper-server, which also allows any origin.
            ALLOW_ORIGINS: '["*"]',
            ENABLE_UI: 'false',
            PRELOAD_MODELS: JSON.stringify(preload),
          },
        }
      },
    },
    ollama: {
      name: 'Ollama',
      url: OLLAMA_URL,
      health: `${OLLAMA_URL}/api/version`,
      readyTimeoutMs: 60_000,
      // Ollama allows browser calls from localhost pages by default.
      command: () => ({
        cmd: 'ollama',
        args: ['serve'],
        cwd: root,
        env: { OLLAMA_HOST: '127.0.0.1:11434' },
      }),
    },
  }
}

const isUp = async (url: string) => {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(1000) })
    return res.ok
  } catch {
    return false
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

const lastLines = (file: string, n = 5) => {
  try {
    return readFileSync(file, 'utf8').trim().split('\n').slice(-n).join('\n    ')
  } catch {
    return ''
  }
}

export type SpeechServers = { stop: () => void }

/** Start every server that isn't already running. Returns at once; readiness is logged. */
export function startSpeechServers(root: string, env: Env, log: Log): SpeechServers {
  const choice = (env.SPEECH_SERVERS ?? 'whisper,speaches,ollama').toLowerCase()
  const all = servers(root, env)
  const names = choice === 'off' ? [] : choice.split(',').map((s) => s.trim()).filter(Boolean)
  for (const name of names) {
    if (!all[name]) log(`speech: unknown server "${name}" in SPEECH_SERVERS (known: ${Object.keys(all).join(', ')})`)
  }

  const children: ChildProcess[] = []
  let stopping = false
  const logDir = join(root, '.speech', 'logs')

  const launch = async (key: string, server: Server) => {
    if (await isUp(server.health)) {
      log(`speech: ${server.name} is already running at ${server.url}, using that one.`)
      return
    }
    const command = server.command()
    if ('skip' in command) {
      log(`speech: not starting ${server.name}: ${command.skip}`)
      return
    }
    mkdirSync(logDir, { recursive: true })
    const logFile = join(logDir, `${key}.log`)
    const out = openSync(logFile, 'w')
    const child = spawn(command.cmd, command.args, {
      cwd: command.cwd,
      env: { ...process.env, ...command.env },
      stdio: ['ignore', out, out],
    })
    children.push(child)
    const started = Date.now()
    let exited = false
    child.on('error', (err: NodeJS.ErrnoException) => {
      exited = true
      log(
        err.code === 'ENOENT'
          ? `speech: ${command.cmd} wasn't found. Run \`npm run speech:setup\`.`
          : `speech: couldn't start ${server.name}: ${err.message}`,
      )
    })
    child.on('exit', (code, signal) => {
      exited = true
      if (stopping) return
      log(`speech: ${server.name} stopped (${signal ?? `exit code ${code}`}). Last lines of ${logFile}:\n    ${lastLines(logFile)}`)
    })
    log(`speech: starting ${server.name} at ${server.url} (log: ${logFile})`)

    while (!exited && Date.now() - started < server.readyTimeoutMs) {
      if (await isUp(server.health)) {
        log(`speech: ${server.name} is ready (${Math.round((Date.now() - started) / 1000)}s).`)
        return
      }
      await sleep(500)
    }
    if (!exited) log(`speech: ${server.name} still isn't answering; see ${logFile}.`)
  }

  for (const name of names) if (all[name]) void launch(name, all[name])

  const stop = () => {
    stopping = true
    for (const child of children) if (child.exitCode === null) child.kill('SIGTERM')
  }
  // Don't leave servers running after the dev server is gone.
  process.once('exit', stop)
  for (const signal of ['SIGTERM', 'SIGHUP'] as const) {
    process.once(signal, () => {
      stop()
      process.exit(128 + (signal === 'SIGTERM' ? 15 : 1))
    })
  }
  return { stop }
}
