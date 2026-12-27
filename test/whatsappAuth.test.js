import assert from 'node:assert/strict'
import test from 'node:test'
import { useTestDatabase } from './sqlDatabase.js'

test('The WhatsApp login survives a restart, skips message secrets and is removed on logout', async () => {
  const { sqlite } = useTestDatabase()
  const { listSavedWhatsAppUserIds, useStoredAuthState } = await import('../src/whatsapp/authState.js')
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
})

test('An account linked by QR code counts as linked', async () => {
  const { isLinked } = await import('../src/whatsapp/whatsappService.js')
  assert.equal(isLinked({ registered: false, account: { details: 'x' } }), true)
  assert.equal(isLinked({ registered: false }), false)
})

test('the reason WhatsApp closed a connection is read from its error', async () => {
  const { Boom } = await import('@hapi/boom')
  const { closeCode } = await import('../src/whatsapp/whatsappService.js')
  assert.equal(closeCode({ lastDisconnect: { error: new Boom('Connection Failure', { statusCode: 401, data: { reason: '401' } }) } }), 401)
  assert.equal(closeCode({ lastDisconnect: { error: new Error('Lost') } }), undefined)
  assert.equal(closeCode({}), undefined)
})
