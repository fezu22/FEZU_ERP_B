import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import test from 'node:test'
import { createApp } from '../src/app.js'
import { useTestDatabase } from './sqlDatabase.js'

test('The WhatsApp login survives a restart, skips message secrets and is removed on logout', async () => {
  const { sqlite } = useTestDatabase()
  process.env.INTERNAL_SECRET = 'test-secret'
  const server = createServer(createApp()).listen(0)
  process.env.API_URL = `http://127.0.0.1:${server.address().port}`
  try {
    const { listSavedWhatsAppUserIds, useStoredAuthState } = await import('../whatsapp-service/authState.js')
    const auth = await useStoredAuthState('user-1')
    auth.state.creds.registered = true
    const saves = [auth.saveCreds()]
    for (let index = 0; index < 20; index += 1) saves.push(auth.state.keys.set({ session: { one: Buffer.from([index]), [`s${index}`]: Buffer.from('x') }, 'message-secret': { [index]: Buffer.from('m') } }))
    saves.push(auth.state.keys.set({ session: { s3: null } }))
    await Promise.all(saves)

    const again = await useStoredAuthState('user-1')
    assert.equal(again.state.creds.registered, true)
    assert.deepEqual(again.state.creds.noiseKey, auth.state.creds.noiseKey)
    const found = await again.state.keys.get('session', ['one', 's3', 's4'])
    assert.deepEqual(found.one, Buffer.from([19]))
    assert.deepEqual(Object.keys(found), ['one', 's4'])
    assert.equal(sqlite.prepare("SELECT count(*) AS n FROM whatsapp_auth WHERE key LIKE '%message-secret%'").get().n, 0)
    assert.deepEqual(await listSavedWhatsAppUserIds(), ['user-1'])
    await again.clearState()
    assert.equal(sqlite.prepare('SELECT count(*) AS n FROM whatsapp_auth').get().n, 0)
  } finally {
    server.close()
  }
})

test('An account linked by QR code counts as linked', async () => {
  const { isLinked } = await import('../whatsapp-service/whatsappService.js')
  assert.equal(isLinked({ registered: false, account: { details: 'x' } }), true)
  assert.equal(isLinked({ registered: false }), false)
})
