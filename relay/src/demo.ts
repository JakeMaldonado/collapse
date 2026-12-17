import { basePlan } from '../../tests/syncFixtures'
import { planToFile } from '../../src/shared/planFile'
import { bootstrap, confirm, invite, join, preview, publish, read, receive, revoke } from './companion'
import { device } from './keys'
import { localRelay } from './local'
import { hash } from './protocol'

const relay = await localRelay()
try {
  const { owner, group, initial } = bootstrap()
  const guest = device()
  const start = receive(owner, [initial], { group, head: hash(initial) })
  await relay.push(initial)
  const invitation = await invite(owner, start)
  if (process.argv.includes('--qr')) console.log(invitation.qr)
  const reply = join(guest, invitation.scan)
  // The demo simulates direct QR transfer and independent confirmation on the owner device.
  await relay.push(confirm(owner, start, invitation.scan, reply, reply.fingerprint))
  const paired = receive(owner, await relay.send(read(owner, group)), start)
  const file = planToFile({ ...basePlan(), shared: true })
  const approved = preview(file)
  console.log('Synthetic preview', approved.portable)
  const event = publish(owner, paired, file, approved.fingerprint)
  await relay.push(event)
  const received = receive(guest, await relay.send(read(guest, group)), start)
  console.log('Guest decrypted', received.versions.length, 'version. Relay sees title?', JSON.stringify(event).includes('Cabin week'))
  const ownerState = receive(owner, await relay.send(read(owner, group)), paired)
  await relay.push(revoke(owner, ownerState, guest.id))
  console.log('Guest revoked. All keys and storage are disposable.')
} finally {
  await relay.close()
}
