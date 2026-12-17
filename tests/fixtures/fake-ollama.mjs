// Stands in for `ollama serve` in tests: listens on OLLAMA_HOST and answers /api/tags.
import fs from 'node:fs'
import http from 'node:http'

const [host, port] = (process.env.OLLAMA_HOST ?? '').split(':')
if (process.env.FAKE_OLLAMA_RECORD) {
  const { OLLAMA_HOST, OLLAMA_FLASH_ATTENTION, OLLAMA_KV_CACHE_TYPE } = process.env
  fs.writeFileSync(process.env.FAKE_OLLAMA_RECORD, JSON.stringify({ pid: process.pid, args: process.argv.slice(2), env: { OLLAMA_HOST, OLLAMA_FLASH_ATTENTION, OLLAMA_KV_CACHE_TYPE } }))
}
http
  .createServer((req, res) => (req.url === '/api/tags' ? res.writeHead(200, { 'content-type': 'application/json' }).end('{"models":[]}') : res.writeHead(404).end()))
  .listen(Number(port), host)
