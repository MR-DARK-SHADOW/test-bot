const fs = require('fs')
const path = require('path')
const http = require('http')
const pino = require('pino')
const config = require('./config')
const { commands } = require('./lib/command')

if (!config.PHONE_NUMBER) {
  console.error('PHONE_NUMBER environment variable is required (example: 94771234567)')
  process.exit(1)
}

const SESSION_DIR = path.join(__dirname, 'session')

for (const file of fs.readdirSync(path.join(__dirname, 'plugins'))) {
  if (file.endsWith('.js')) require('./plugins/' + file)
}

http.createServer((req, res) => res.writeHead(200).end('OK')).listen(config.PORT)

async function start() {
  const baileys = await import('baileys')
  const makeWASocket = baileys.makeWASocket || baileys.default
  let auth = await baileys.useMultiFileAuthState(SESSION_DIR)
  if (!auth.state.creds.account) {
    // not linked yet: drop any half-finished pairing data
    fs.rmSync(SESSION_DIR, { recursive: true, force: true })
    auth = await baileys.useMultiFileAuthState(SESSION_DIR)
  }
  const { state, saveCreds } = auth
  let codeRequested = false
  const logger = pino({ level: 'silent' })

  const conn = makeWASocket({
    auth: { creds: state.creds, keys: baileys.makeCacheableSignalKeyStore(state.keys, logger) },
    logger,
    browser: baileys.Browsers.macOS('Chrome')
  })

  conn.ev.on('creds.update', saveCreds)

  conn.ev.on('connection.update', async ({ connection, lastDisconnect, qr }) => {
    if (qr && !state.creds.account && !codeRequested) {
      codeRequested = true
      try {
        const code = await conn.requestPairingCode(config.PHONE_NUMBER)
        console.log(`PAIR CODE: ${code.match(/.{1,4}/g).join('-')}`)
      } catch (e) {
        console.error('Pair code error:', e.message)
      }
    }
    if (connection === 'open') console.log('Connected')
    if (connection === 'close') {
      const reason = lastDisconnect?.error?.output?.statusCode
      console.log('Connection closed:', reason)
      if (reason === baileys.DisconnectReason.loggedOut) fs.rmSync(SESSION_DIR, { recursive: true, force: true })
      setTimeout(() => start().catch(console.error), 5000)
    }
  })

  conn.ev.on('messages.upsert', async ({ messages, type }) => {
    if (type !== 'notify') return
    for (const mek of messages) {
      try {
        const from = mek.key.remoteJid
        const msg = mek.message?.ephemeralMessage?.message || mek.message
        if (!msg || from === 'status@broadcast') continue
        const body = msg.conversation || msg.extendedTextMessage?.text || ''
        if (!body.startsWith(config.PREFIX)) continue

        const [name, ...args] = body.slice(config.PREFIX.length).trim().split(/\s+/)
        const command = commands.find(c => c.pattern === name.toLowerCase() || c.alias?.includes(name.toLowerCase()))
        if (!command) continue

        const reply = text => conn.sendMessage(from, { text }, { quoted: mek })
        command.handler(conn, mek, mek, { from, q: args.join(' '), args, reply }).catch(console.error)
      } catch (e) {
        console.error(e)
      }
    }
  })
}

start().catch(e => { console.error(e); process.exit(1) })
