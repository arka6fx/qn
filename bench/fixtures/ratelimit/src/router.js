import { json } from './http.js'

// A route table: [method, path, handler]. A path segment starting with ":" is a parameter.
export function createRouter(routes) {
  const compiled = routes.map(([method, path, handler]) => ({ method, parts: path.split('/'), handler }))
  return async function route(req) {
    const parts = req.path.split('?')[0].split('/')
    for (const r of compiled) {
      if (r.method !== req.method || r.parts.length !== parts.length) continue
      const params = {}
      if (r.parts.every((p, i) => (p.startsWith(':') ? ((params[p.slice(1)] = parts[i]), true) : p === parts[i])))
        return r.handler({ ...req, params })
    }
    return json(404, { detail: 'not found' })
  }
}
