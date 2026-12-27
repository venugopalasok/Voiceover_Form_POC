import { randomBytes } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv, type Plugin, type ProxyOptions } from 'vite'
import { startSpeechServers, type SpeechServers } from './scripts/speechServers.ts'

const MAX_BODY_BYTES = 20 * 1024 * 1024

/**
 * Dev server only (`npm run dev`): POST /__eval/clip saves a phrase the app
 * heard as eval/clips/<id>.wav plus <id>.json, for scripts/eval.ts. The
 * app sends clips while "Save clips for testing" is ticked in ?debug.
 * Production builds don't have this endpoint.
 */
function saveEvalClips(): Plugin {
  return {
    name: 'save-eval-clips',
    apply: 'serve',
    configureServer(server) {
      const dir = join(server.config.root, 'eval', 'clips')
      server.middlewares.use('/__eval/clip', (req, res) => {
        if (req.method !== 'POST') {
          res.statusCode = 405
          res.end()
          return
        }
        const chunks: Buffer[] = []
        let size = 0
        req.on('data', (chunk: Buffer) => {
          size += chunk.length
          if (size > MAX_BODY_BYTES) req.destroy()
          else chunks.push(chunk)
        })
        req.on('end', async () => {
          try {
            const { wav, ...meta } = JSON.parse(Buffer.concat(chunks).toString('utf8'))
            const base64 = /^data:audio\/wav;base64,(.+)$/.exec(String(wav))?.[1]
            if (!base64) throw new Error('expected a WAV data URL')
            const id = `${new Date().toISOString().replace(/[:.]/g, '-')}-${randomBytes(2).toString('hex')}`
            const clip = {
              id,
              recordedAt: new Date().toISOString(),
              ...meta,
              settings: { ...meta.settings, apiKey: undefined },
              // Filled in by hand; see eval/README.md.
              spoken: '',
              reference: '',
              expected: {},
              notes: '',
            }
            await mkdir(dir, { recursive: true })
            await writeFile(join(dir, `${id}.wav`), Buffer.from(base64, 'base64'))
            await writeFile(join(dir, `${id}.json`), `${JSON.stringify(clip, null, 2)}\n`)
            res.setHeader('Content-Type', 'application/json')
            res.end(JSON.stringify({ id }))
          } catch (err) {
            res.statusCode = 400
            res.end(err instanceof Error ? err.message : String(err))
          }
        })
      })
    },
  }
}

/**
 * Dev server only: start whisper.cpp and Speaches with `npm run dev`, and
 * stop them when it exits (see scripts/speechServers.ts).
 * SPEECH_SERVERS=off npm run dev skips this.
 */
function speechServers(): Plugin {
  return {
    name: 'speech-servers',
    apply: 'serve',
    configureServer(server) {
      // Vite reloads this file when the config changes; keep the servers
      // from the first load rather than restarting them.
      const g = globalThis as { speechServers?: SpeechServers }
      const env = { ...loadEnv(server.config.mode, server.config.root, 'VITE_'), ...process.env }
      g.speechServers ??= startSpeechServers(server.config.root, env, (message) =>
        server.config.logger.info(message, { timestamp: true }),
      )
    },
  }
}

/**
 * `npm run demo` (scripts/demo.ts): the page reaches the speech servers
 * through its own address, so one tunnel serves phones and other laptops.
 * Host and Origin are set to the server's own address: Ollama refuses others.
 */
const toLocal = (target: string, prefix: string): ProxyOptions => ({
  target,
  changeOrigin: true,
  rewrite: (path) => path.slice(prefix.length) || '/',
  headers: { origin: target },
})

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), saveEvalClips(), speechServers()],
  // Also used by `vite preview`, which is what the demo tunnel serves.
  server: {
    proxy: {
      '/whisper': toLocal('http://127.0.0.1:8080', '/whisper'),
      '/ollama': toLocal('http://127.0.0.1:11434', '/ollama'),
    },
    allowedHosts: ['.trycloudflare.com'],
    // Speech server installs and logs (thousands of files), and saved test
    // clips: nothing the app imports, so don't watch them.
    watch: { ignored: ['**/.speech/**', '**/eval/**'] },
  },
})
