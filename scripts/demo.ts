/*
 * `npm run demo`: show the app on other devices from this Mac. Starts the
 * speech servers, builds the checked-out code with .env.demo, serves the
 * build and opens a Cloudflare quick tunnel to it. The tunnel prints an
 * https://….trycloudflare.com address (new each time). Ctrl+C stops it all.
 * Anyone with the address can use the speech servers while it runs.
 */
import { spawn } from 'node:child_process'
import { resolve } from 'node:path'
import { build, loadEnv, preview } from 'vite'
import { startSpeechServers } from './speechServers.ts'

const PORT = 4173
const root = resolve(import.meta.dirname, '..')
const env = { ...loadEnv('demo', root, 'VITE_'), ...process.env }
const servers = startSpeechServers(root, env, (m) => console.log(m))

await build({ root, mode: 'demo', logLevel: 'warn' })
await preview({ root, mode: 'demo', preview: { port: PORT, strictPort: true } })
console.log(`demo: serving the build on http://localhost:${PORT}; opening the tunnel…`)

const tunnel = spawn('cloudflared', ['tunnel', '--url', `http://localhost:${PORT}`], { stdio: 'inherit' })
tunnel.on('error', () => {
  console.error('demo: cloudflared not found. Install it with `brew install cloudflared`.')
  process.exit(1)
})
tunnel.on('exit', () => process.exit(1))

process.once('SIGINT', () => {
  tunnel.kill()
  servers.stop()
  process.exit(130)
})
