import process from 'node:process'
import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'

// A production build without VITE_API_BASE silently points the live dashboard
// at http://localhost:4000 - every visitor's own machine - and the only symptom
// is "Failed to fetch" on the login page. On Vercel that stops the build; on
// the laptop it is only a warning, since a local build is meant for the local
// backend.
function requireApiBase(mode) {
  return {
    name: 'silencio-require-api-base',
    apply: 'build',
    configResolved() {
      const env = loadEnv(mode, process.cwd(), 'VITE_')
      if (env.VITE_API_BASE) {
        console.log(`[silencio] API: ${env.VITE_API_BASE}`)
        return
      }
      const msg = 'VITE_API_BASE is not set - this build talks to http://localhost:4000.'
      if (process.env.VERCEL) {
        throw new Error(`${msg} Set it in Vercel -> Settings -> Environment Variables and redeploy.`)
      }
      console.warn(`[silencio] ${msg} Fine for local use; set it for a cloud build.`)
    },
  }
}

// https://vite.dev/config/
export default defineConfig(({ mode }) => ({
  plugins: [react(), requireApiBase(mode)],
}))
