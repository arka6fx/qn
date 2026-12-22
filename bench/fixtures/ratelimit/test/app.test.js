import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createApp } from '../src/app.js'

test('health', async () => {
  const res = await createApp()({ method: 'GET', path: '/health' })
  assert.equal(res.status, 200)
})

test('notes round trip', async () => {
  const app = createApp()
  const made = await app({ method: 'POST', path: '/api/notes', headers: { 'x-api-key': 'key-alpha' }, body: { text: 'hi' } })
  assert.equal(made.status, 201)
  const got = await app({ method: 'GET', path: '/api/notes/1', headers: { 'x-api-key': 'key-alpha' } })
  assert.deepEqual(JSON.parse(got.body), { id: '1', text: 'hi' })
})

test('unknown route', async () => {
  assert.equal((await createApp()({ method: 'GET', path: '/nope' })).status, 404)
})
