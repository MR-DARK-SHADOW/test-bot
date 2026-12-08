const {
  default: makeWASocket,
  useMultiFileAuthState,
  DisconnectReason,
} = require('@whiskeysockets/baileys');
const pornhub = require('pornhub');
const axios = require('axios');
const pino = require('pino');
const qrcode = require('qrcode-terminal');
const { execFile } = require('child_process');
const fs = require('fs');
const path = require('path');
const os = require('os');

// --- Configuration ---
const DEFAULT_QUALITY = '360p';
const MAX_VIDEO_BYTES = 85 * 1024 * 1024; // ~85MB WhatsApp safety limit
const DOWNLOAD_TIMEOUT_MS = 180000;

const HEIGHT_MAP = {
  '240p': 240,
  '360p': 360,
  '480p': 480,
  '720p': 720,
  '1080p': 1080,
};

// --- Helpers ---
function parseDownloadArgs(rawInput) {
  const parts = rawInput.trim().split(/\s+/);
  const videoUrl = parts[0] || '';
  const maybeQuality = (parts[1] || '').toLowerCase();

  return {
    videoUrl,
    quality: HEIGHT_MAP[maybeQuality] ? maybeQuality : DEFAULT_QUALITY,
  };
}

async function fetchBuffer(url, timeout = 12000) {
  const resp = await axios.get(url, {
    responseType: 'arraybuffer',
    timeout,
    headers: {
      'User-Agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
    },
  });
  return Buffer.from(resp.data);
}

function downloadVideoWithYtDlp(videoUrl, quality, outPath) {
  const maxHeight = HEIGHT_MAP[quality] || 360;
  const formatSelector = `bestvideo[height<=${maxHeight}][ext=mp4]+bestaudio[ext=m4a]/bestvideo[height<=${maxHeight}]+bestaudio/best[height<=${maxHeight}][ext=mp4]/best[height<=${maxHeight}]/best`;

  return new Promise((resolve, reject) => {
    execFile(
      'yt-dlp',
      [
        '--no-playlist',
        '--no-warnings',
        '--merge-output-format',
        'mp4',
        '-f',
        formatSelector,
        '-o',
        outPath,
        videoUrl,
      ],
      { timeout: DOWNLOAD_TIMEOUT_MS },
      (err, stdout, stderr) => {
        if (stderr) console.error('yt-dlp stderr:', stderr);
        if (stdout) console.log('yt-dlp stdout:', stdout);

        if (err) {
          return reject(
            new Error(stderr?.trim() || stdout?.trim() || err.message)
          );
        }
        if (!fs.existsSync(outPath)) {
          return reject(new Error('Downloaded video file not found.'));
        }
        resolve(outPath);
      }
    );
  });
}

function safeUnlink(filePath) {
  if (!filePath) return;
  fs.unlink(filePath, () => {});
}

// --- Command Handlers ---
async function handleSearch(sock, msg, sender, query) {
  if (!query) {
    await sock.sendMessage(
      sender,
      { text: 'භාවිතය: `.ph <search text>`' },
      { quoted: msg }
    );
    return;
  }

  await sock.sendMessage(
    sender,
    { text: `🔍 *"${query}"* සඳහා සොයමින් පවතී...` },
    { quoted: msg }
  );

  const searchRes = await pornhub.videos.search({
    page: 1,
    search: query,
    ordering: 'mv',
  });

  const videos = (searchRes?.videos || []).slice(0, 5);
  if (videos.length === 0) {
    await sock.sendMessage(
      sender,
      { text: '❌ කිසිදු ප්‍රතිඵලයක් හමු නොවීය.' },
      { quoted: msg }
    );
    return;
  }

  let caption = `🎬 *Search Results for:* ${query}\n\n`;
  videos.forEach((vid, idx) => {
    caption += `*${idx + 1}. ${vid.title || 'Untitled'}*\n`;
    if (vid.duration) caption += `⏱️ ${vid.duration}`;
    if (vid.watchCount != null) caption += ` | 👁️ ${vid.watchCount}`;
    caption += `\n🔗 ${vid.url}\n`;
    caption += `📥 \`.phd ${vid.url} ${DEFAULT_QUALITY}\`\n\n`;
  });

  const thumbUrl = videos[0]?.thumbnailUrl;
  if (thumbUrl) {
    try {
      const thumbBuf = await fetchBuffer(thumbUrl, 10000);
      await sock.sendMessage(
        sender,
        { image: thumbBuf, caption: caption.trim() },
        { quoted: msg }
      );
      return;
    } catch (_) {
      // Fallback to text if thumbnail fails
    }
  }

  await sock.sendMessage(sender, { text: caption.trim() }, { quoted: msg });
}

async function handleDownload(sock, msg, sender, rawArgs) {
  const { videoUrl, quality } = parseDownloadArgs(rawArgs);

  if (!videoUrl || !videoUrl.startsWith('http')) {
    await sock.sendMessage(
      sender,
      { text: 'භාවිතය: `.phd <url> [240p|360p|480p|720p|1080p]`' },
      { quoted: msg }
    );
    return;
  }

  const tempFile = path.join(
    os.tmpdir(),
    `wa_ph_${Date.now()}_${Math.random().toString(36).slice(2)}.mp4`
  );

  try {
    await sock.sendMessage(
      sender,
      { text: `⏳ *${quality}* quality එකෙන් video එක download කරමින් පවතී...` },
      { quoted: msg }
    );

    const detail = await pornhub.videos
      .details({ url: videoUrl })
      .catch(() => null);

    await downloadVideoWithYtDlp(videoUrl, quality, tempFile);

    const stats = fs.statSync(tempFile);
    if (stats.size > MAX_VIDEO_BYTES) {
      await sock.sendMessage(
        sender,
        {
          text: '⚠️ Video file එක විශාල වැඩියි (85MB වඩා වැඩි). `240p` හෝ `360p` උත්සාහ කරන්න.',
        },
        { quoted: msg }
      );
      return;
    }

    const title = detail?.title || 'Downloaded Video';
    const caption =
      `✅ *${title}*\n` +
      `🎞️ *Quality:* ${quality}\n` +
      (detail?.duration ? `⏱️ *Duration:* ${detail.duration}\n` : '') +
      (detail?.watchCount != null ? `👁️ *Views:* ${detail.watchCount}` : '');

    await sock.sendMessage(
      sender,
      {
        video: fs.readFileSync(tempFile),
        mimetype: 'video/mp4',
        caption: caption.trim(),
      },
      { quoted: msg }
    );
  } finally {
    safeUnlink(tempFile);
  }
}

// --- Bot Initialization ---
async function startBot() {
  const { state, saveCreds } = await useMultiFileAuthState('./auth_info');

  const sock = makeWASocket({
    auth: state,
    logger: pino({ level: 'silent' }),
  });

  sock.ev.on('creds.update', saveCreds);

  sock.ev.on('connection.update', (update) => {
    const { connection, lastDisconnect, qr } = update;

    if (qr) {
      console.log('Scan this QR code with WhatsApp:');
      qrcode.generate(qr, { small: true });
    }

    if (connection === 'close') {
      const shouldReconnect =
        lastDisconnect?.error?.output?.statusCode !==
        DisconnectReason.loggedOut;
      console.log('Connection closed. Reconnecting:', shouldReconnect);
      if (shouldReconnect) startBot();
    } else if (connection === 'open') {
      console.log('WhatsApp Bot connected successfully!');
    }
  });

  sock.ev.on('messages.upsert', async ({ messages, type }) => {
    if (type !== 'notify') return;

    const msg = messages[0];
    if (!msg.message || msg.key.fromMe) return;

    const sender = msg.key.remoteJid;
    const text = (
      msg.message.conversation ||
      msg.message.extendedTextMessage?.text ||
      ''
    ).trim();

    if (!text) return;
    const lower = text.toLowerCase();

    try {
      if (lower.startsWith('.ph ')) {
        await handleSearch(sock, msg, sender, text.slice(4).trim());
      } else if (lower.startsWith('.phd ')) {
        await handleDownload(sock, msg, sender, text.slice(5));
      }
    } catch (err) {
      console.error('Command error:', err);
      await sock.sendMessage(
        sender,
        { text: '⚠️ Command එක ක්‍රියාත්මක කිරීමේදී දෝෂයක් ඇති විය.' },
        { quoted: msg }
      );
    }
  });
}

startBot();