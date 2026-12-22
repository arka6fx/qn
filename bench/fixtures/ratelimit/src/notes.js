import { json } from './http.js'

export function notesRoutes(store) {
  return [
    ['GET', '/api/notes', () => json(200, { notes: [...store.values()] })],
    ['GET', '/api/notes/:id', ({ params }) => (store.has(params.id) ? json(200, store.get(params.id)) : json(404, { detail: 'not found' }))],
    ['POST', '/api/notes', ({ body }) => {
      if (!body?.text) return json(400, { detail: 'text is required' })
      const note = { id: String(store.size + 1), text: body.text }
      store.set(note.id, note)
      return json(201, note)
    }],
  ]
}
