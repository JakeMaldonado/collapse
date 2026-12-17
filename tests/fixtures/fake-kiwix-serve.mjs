// Stands in for kiwix-serve in tests: listens where it is told and answers the health URL.
import fs from 'node:fs'
import http from 'node:http'

const args = process.argv.slice(2)
const valueOf = (flag) => args[args.indexOf(flag) + 1]
if (process.env.FAKE_KIWIX_FAIL) {
  console.error('fake kiwix-serve: cannot open library')
  process.exit(1)
}
if (process.env.FAKE_KIWIX_RECORD) {
  fs.writeFileSync(process.env.FAKE_KIWIX_RECORD, JSON.stringify({ pid: process.pid, args }))
}
http
  .createServer((req, res) => res.writeHead(req.url === '/catalog/v2/entries' ? 200 : 404).end())
  .listen(Number(valueOf('--port')), valueOf('--address'))
