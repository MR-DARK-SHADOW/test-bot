const fs = require('fs');
const path = require('path');
const pino = require('pino');
const qrcode = require('qrcode-terminal');
const config = require('./config');

process.on('unhandledRejection', (e) => console.error('unhandledRejection:', e));
process.on('uncaughtException', (e) => console.error('uncaughtException:', e));

// ---------- plugin loader ----------
// plugins/*.js වල: module.exports = { name, commands: [{cmd, desc}], handle(sock, m, ctx) }
const plugins = [];
function loadPlugins() {
  const dir = path.join(__dirname, 'plugins');
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.js'))) {
    try {
      const p = require(path.join(dir, f));
      if (typeof p.handle === 'function') {
        plugins.push(p);
        console.log('✔ plugin loaded:', p.name || f);
      }
    } catch (e) {
      console.error('✖ plugin failed:', f, e.message);
    }
  }
}

function unwrap(message) {
  let msg = message;
  while (msg) {
    if (msg.ephemeralMessage) msg = msg.ephemeralMessage.message;
    else if (msg.viewOnceMessage) msg = msg.viewOnceMessage.message;
    else if (msg.viewOnceMessageV2) msg = msg.viewOnceMessageV2.message;
    else if (msg.documentWithCaptionMessage) msg = msg.documentWithCaptionMessage.message;
    else break;
  }
  return msg;
}

let starting = false;

async function start() {
  if (starting) return;
  starting = true;

  // Baileys ESM/CJS දෙකටම වැඩ කරන්න dynamic import
  const mod = await import('@whiskeysockets/baileys');
  const pick = (n) => mod[n] ?? mod.default?.[n];
  const makeWASocket =
    pick('makeWASocket') ?? (typeof mod.default === 'function' ? mod.default : mod.default?.default);
  const useMultiFileAuthState = pick('useMultiFileAuthState');
  const fetchLatestBaileysVersion = pick('fetchLatestBaileysVersion');
  const DisconnectReason = pick('DisconnectReason');

  const { state, saveCreds } = await useMultiFileAuthState(config.SESSION_DIR);
  let version;
  try {
    ({ version } = await fetchLatestBaileysVersion());
  } catch {}

  const sock = makeWASocket({
    ...(version ? { version } : {}),
    auth: state,
    logger: pino({ level: 'silent' }),
    browser: [config.BOT_NAME, 'Chrome', '1.0.0'],
    markOnlineOnConnect: false,
    syncFullHistory: false
  });
  starting = false;

  sock.ev.on('creds.update', saveCreds);

  sock.ev.on('connection.update', ({ connection, lastDisconnect, qr }) => {
    if (qr) {
      console.log('\n📱 WhatsApp > Linked devices > Link a device එකෙන් මේ QR එක scan කරන්න:\n');
      qrcode.generate(qr, { small: true });
    }
    if (connection === 'open') console.log('✅ Connected as', sock.user?.id);
    if (connection === 'close') {
      const code = lastDisconnect?.error?.output?.statusCode;
      console.log('⚠️ Connection closed, code:', code);
      if (code === DisconnectReason.loggedOut) {
        fs.rmSync(config.SESSION_DIR, { recursive: true, force: true });
        console.log('Logged out. අලුත් QR එකක් එනවා...');
      }
      setTimeout(start, 3000);
    }
  });

  sock.ev.on('messages.upsert', async ({ messages, type }) => {
    if (type !== 'notify') return;
    for (const m of messages) {
      try {
        if (!m.message || m.key.remoteJid === 'status@broadcast') continue;
        if (m.key.fromMe && !config.ALLOW_SELF) continue;
        m.message = unwrap(m.message);
        if (!m.message) continue;

        const text = (
          m.message.conversation ||
          m.message.extendedTextMessage?.text ||
          m.message.imageMessage?.caption ||
          m.message.videoMessage?.caption ||
          ''
        ).trim();

        const ctx = { config, prefix: config.PREFIX, text, plugins };
        for (const p of plugins) await p.handle(sock, m, ctx);
      } catch (e) {
        console.error('message error:', e);
      }
    }
  });
}

loadPlugins();
start();
