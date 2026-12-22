import { systemClock } from './clock.js'
import { defaultConfig } from './config.js'
import { json } from './http.js'
import { notesRoutes } from './notes.js'
import { createRouter } from './router.js'

export function createApp({ clock = systemClock, config = defaultConfig } = {}) {
  const store = new Map()
  const route = createRouter([['GET', '/health', () => json(200, { ok: true })], ...notesRoutes(store)])
  return async function handle(req) {
    return route(req)
  }
}
