
const fs = require('fs')
const path = require('path')
const http = require('http')
const pino = require('pino')
const crypto = require('crypto')
const QRCode = require('qrcode')
const config = require('./config')
const { commands } = require('./lib/command')

const SESSION_DIR = path.join(__dirname, 'session')

for (const file of fs.readdirSync(path.join(__dirname, 'plugins'))) {
  if (file.endsWith('.js')) require('./plugins/' + file)
}

// QR web server
const qrPath = `/qr-${crypto.randomBytes(12).toString('hex')}`
const domain = process.env.KOYEB_PUBLIC_DOMAIN
const qrLink = domain ? `https://${domain}${qrPath}` : qrPath

let currentQR = null

http.createServer(async (req, res) => {
  if (req.url !== qrPath) {
    return res.writeHead(200).end('OK')
  }

  res.writeHead(200, {
    'content-type': 'text/html; charset=utf-8',
    'cache-control': 'no-store'
  })

  const body = currentQR
    ? `<img src="${await QRCode.toDataURL(currentQR, {
        width: 320,
        margin: 4
      })}">`
    : '<h2>No QR right now (connected or waiting)</h2>'

  res.end(`<meta http-equiv="refresh" content="5">${body}`)
}).listen(config.PORT)

// Start WhatsApp
async function start() {
  const baileys = await import('baileys')

  const makeWASocket = baileys.makeWASocket || baileys.default

  let auth = await baileys.useMultiFileAuthState(SESSION_DIR)

  if (!auth.state.creds.account) {
    fs.rmSync(SESSION_DIR, {
      recursive: true,
      force: true
    })

    auth = await baileys.useMultiFileAuthState(SESSION_DIR)
  }

  const { state, saveCreds } = auth

  const logger = pino({
    level: 'silent'
  })

  const conn = makeWASocket({
    auth: {
      creds: state.creds,
      keys: baileys.makeCacheableSignalKeyStore(
        state.keys,
        logger
      )
    },
    logger,
    browser: baileys.Browsers.macOS('Chrome')
  })

  conn.ev.on('creds.update', saveCreds)

  conn.ev.on('connection.update', async ({
    connection,
    lastDisconnect,
    qr
  }) => {

    // Print QR directly in GitHub Actions logs
    if (qr) {
      currentQR = qr

      console.log('\n')
      console.log('================================')
      console.log('       WHATSAPP QR CODE')
      console.log('================================\n')

      const qrText = await QRCode.toString(qr, {
        type: 'terminal',
        small: true
      })

      console.log(qrText)

      console.log('\n================================\n')
    }

    if (connection === 'open') {
      currentQR = null
      console.log('WhatsApp Connected Successfully!')
    }

    if (connection === 'close') {
      currentQR = null

      const reason = lastDisconnect?.error?.output?.statusCode

      console.log('Connection closed:', reason)

      if (reason === baileys.DisconnectReason.loggedOut) {
        fs.rmSync(SESSION_DIR, {
          recursive: true,
          force: true
        })
      }

      setTimeout(() => {
        start().catch(console.error)
      }, 5000)
    }
  })

  conn.ev.on('messages.upsert', async ({ messages, type }) => {
    if (type !== 'notify') return

    for (const mek of messages) {
      try {
        const from = mek.key.remoteJid

        const msg =
          mek.message?.ephemeralMessage?.message ||
          mek.message

        if (!msg || from === 'status@broadcast') continue

        const body =
          msg.conversation ||
          msg.extendedTextMessage?.text ||
          ''

        if (!body.startsWith(config.PREFIX)) continue

        const [name, ...args] = body
          .slice(config.PREFIX.length)
          .trim()
          .split(/\s+/)

        const command = commands.find(c =>
          c.pattern === name.toLowerCase() ||
          c.alias?.includes(name.toLowerCase())
        )

        if (!command) continue

        const reply = text =>
          conn.sendMessage(from, { text }, { quoted: mek })

        command.handler(
          conn,
          mek,
          mek,
          {
            from,
            q: args.join(' '),
            args,
            reply
          }
        ).catch(console.error)

      } catch (e) {
        console.error(e)
      }
    }
  })
}

start().catch(e => {
  console.error(e)
  process.exit(1)
})
