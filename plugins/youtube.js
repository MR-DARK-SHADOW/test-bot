// .yts <query>   .ytv <query|url> (number menu)   .yta <query|url>
const yts = require('yt-search');
const ffmpegPath = require('ffmpeg-static');
const { spawn } = require('child_process');
const { pipeline } = require('stream/promises');
const fs = require('fs');
const os = require('os');
const path = require('path');

const QUALITIES = [240, 360, 480, 720, 1080];
const MAX_VIDEO_MB = 64;           // ඊට ලොකු නම් document එකක් විදිහට යවනවා
const MENU_TTL = 5 * 60 * 1000;    // menu එක විනාඩි 5ක් valid
const pending = new Map();         // menuMsgId -> { url, title, expires }

// ---------- @distube/ytdl-core loader ----------
// අලුත් version (class Ytdl) සහ පරණ version (ytdl.getInfo) දෙකටම වැඩ කරනවා.
// Package එක ESM නිසා dynamic import use කරනවා.
let _yt;
async function loadYt() {
  if (_yt) return _yt;
  const mod = await import('@distube/ytdl-core');
  const Ytdl = mod.Ytdl || mod.default?.Ytdl;

  if (typeof Ytdl === 'function') {
    // NEW API: const yt = new Ytdl(); yt.getInfo(url); yt.download(info, { format })
    // "Sign in to confirm you're not a bot" (datacenter/cloud IP) වලට: cookie + proxy (optional)
    const opts = {};
    try {
      const cf = path.join(process.cwd(), 'cookies.txt');
      const cookie = process.env.YT_COOKIE || (fs.existsSync(cf) ? fs.readFileSync(cf, 'utf8') : '');
      if (cookie.trim()) opts.cookie = cookie;
    } catch (e) {
      console.error('cookie load failed:', e.message);
    }
    if (process.env.YT_PROXY) {
      const undici = await import('undici'); // npm i undici
      const dispatcher = new undici.ProxyAgent(process.env.YT_PROXY);
      opts.fetch = (url, init) => undici.fetch(url, { ...init, dispatcher });
    }
    const inst = new Ytdl(opts);
    _yt = {
      getInfo: (url) => inst.getInfo(url),
      download: (info, format) => inst.download(info, { format })
    };
  } else {
    // OLD API: ytdl.getInfo(url, { agent }); ytdl.downloadFromInfo(info, { format, agent })
    const legacy = [mod, mod.default, mod.default?.default].find((x) => x && typeof x.getInfo === 'function');
    if (!legacy) throw new Error('@distube/ytdl-core API එක අඳුරගන්න බැහැ. exports: ' + Object.keys(mod).join(', '));
    let agent;
    try {
      const cf = path.join(process.cwd(), 'cookies.json');
      if (fs.existsSync(cf) && typeof legacy.createAgent === 'function') {
        agent = legacy.createAgent(JSON.parse(fs.readFileSync(cf, 'utf8')));
      }
    } catch (e) {
      console.error('cookies.json load failed:', e.message);
    }
    _yt = {
      getInfo: (url) => legacy.getInfo(url, { agent }),
      download: (info, format) => legacy.downloadFromInfo(info, { format, agent })
    };
  }
  return _yt;
}

const tmp = (ext) => path.join(os.tmpdir(), `yt_${Date.now()}_${Math.random().toString(36).slice(2)}.${ext}`);
const rm = (...files) => files.forEach((f) => f && fs.unlink(f, () => {}));
const fmtViews = (n) => Number(n || 0).toLocaleString('en-US');
const isUrl = (s) => /^https?:\/\/(www\.|m\.|music\.)?(youtube\.com|youtu\.be)\//i.test(s);

const caption = (v) =>
  `🎬 *${v.title}*\n\n` +
  `👤 ${v.author?.name || '-'}\n` +
  `⏱ ${v.timestamp}\n` +
  `👁 ${fmtViews(v.views)} views\n` +
  `📅 ${v.ago}\n` +
  `🔗 ${v.url}`;

function getVideoId(url) {
  const m = url.match(/(?:youtu\.be\/|[?&]v=|\/shorts\/|\/embed\/|\/live\/)([\w-]{11})/);
  if (!m) throw new Error('Invalid YouTube link');
  return m[1];
}

async function getVideo(input) {
  if (isUrl(input)) return yts({ videoId: getVideoId(input) });
  const r = await yts(input);
  return r.videos[0];
}

function merge(videoFile, audioFile, out) {
  return new Promise((resolve, reject) => {
    const p = spawn(
      ffmpegPath,
      ['-y', '-i', videoFile, '-i', audioFile, '-c:v', 'copy', '-c:a', 'copy', '-movflags', '+faststart', out],
      { stdio: 'ignore' }
    );
    p.on('error', reject);
    p.on('close', (code) => (code === 0 ? resolve() : reject(new Error('ffmpeg merge failed'))));
  });
}

function pickAudio(info) {
  const a = info.formats
    .filter((f) => f.hasAudio && !f.hasVideo && f.container === 'mp4')
    .sort((x, y) => (y.audioBitrate || 0) - (x.audioBitrate || 0))[0];
  if (!a) throw new Error('Audio format එකක් හම්බුණේ නැහැ');
  return a;
}

async function downloadVideo(url, height) {
  const yt = await loadYt();
  const info = await yt.getInfo(url);

  const options = info.formats
    .filter(
      (f) =>
        f.hasVideo &&
        f.container === 'mp4' &&
        (f.height === height || (f.qualityLabel || '').startsWith(`${height}p`))
    )
    .sort((a, b) => (b.bitrate || 0) - (a.bitrate || 0));
  if (!options.length) throw new Error(`${height}p quality එක මේ video එකට නැහැ`);

  const f = options.find((x) => x.hasAudio) || options[0];
  const out = tmp('mp4');

  if (f.hasAudio) {
    await pipeline(yt.download(info, f), fs.createWriteStream(out));
    return out;
  }

  const audio = pickAudio(info);
  const vTmp = tmp('mp4');
  const aTmp = tmp('m4a');
  try {
    await pipeline(yt.download(info, f), fs.createWriteStream(vTmp));
    await pipeline(yt.download(info, audio), fs.createWriteStream(aTmp));
    await merge(vTmp, aTmp, out);
    return out;
  } finally {
    rm(vTmp, aTmp);
  }
}

async function downloadAudio(url) {
  const yt = await loadYt();
  const info = await yt.getInfo(url);
  const out = tmp('m4a');
  await pipeline(yt.download(info, pickAudio(info)), fs.createWriteStream(out));
  return out;
}

module.exports = {
  name: 'youtube',
  commands: [
    { cmd: 'yts <නම>', desc: 'YouTube search (thumb, title, views...)' },
    { cmd: 'ytv <නම/link>', desc: 'Video download (240p - 1080p menu)' },
    { cmd: 'yta <නම/link>', desc: 'Audio download' }
  ],

  async handle(sock, m, ctx) {
    const { text, prefix } = ctx;
    const jid = m.key.remoteJid;
    const msg = m.message;
    const reply = (t) => sock.sendMessage(jid, { text: t }, { quoted: m });

    // ---------- ytv number reply (1-5) ----------
    const quotedId = msg.extendedTextMessage?.contextInfo?.stanzaId;
    if (quotedId && pending.has(quotedId) && /^[1-5]$/.test(text)) {
      const p = pending.get(quotedId);
      if (p.expires < Date.now()) {
        pending.delete(quotedId);
        return reply('⌛ Menu එක expire වෙලා. ආයෙ .ytv දාන්න.');
      }
      const h = QUALITIES[Number(text) - 1];
      await reply(`⏳ ${h}p download වෙනවා...`);
      let file;
      try {
        file = await downloadVideo(p.url, h);
        const asDoc = fs.statSync(file).size / 1048576 > MAX_VIDEO_MB;
        await sock.sendMessage(
          jid,
          asDoc
            ? { document: { url: file }, mimetype: 'video/mp4', fileName: `${p.title}.mp4` }
            : { video: { url: file }, mimetype: 'video/mp4', caption: `${p.title} (${h}p)` },
          { quoted: m }
        );
      } catch (e) {
        console.error('ytv error:', e);
        await reply('❌ ' + e.message);
      } finally {
        rm(file);
      }
      return;
    }

    // ---------- commands ----------
    if (!text.startsWith(prefix)) return;
    const [cmd, ...rest] = text.slice(prefix.length).split(/\s+/);
    const c = cmd.toLowerCase();
    const q = rest.join(' ').trim();
    if (!['yts', 'ytv', 'yta'].includes(c)) return;
    if (!q) return reply(`උදා: ${prefix}${c} lelena`);

    try {
      // .yts
      if (c === 'yts') {
        const r = (await yts(q)).videos.slice(0, 10);
        if (!r.length) return reply('❌ Results නැහැ');
        const list = r
          .map(
            (v, i) =>
              `*${i + 1}. ${v.title}*\n👤 ${v.author.name} | ⏱ ${v.timestamp}\n👁 ${fmtViews(v.views)} | 📅 ${v.ago}\n🔗 ${v.url}`
          )
          .join('\n\n');
        return sock.sendMessage(
          jid,
          { image: { url: r[0].thumbnail }, caption: `🔎 *${q}*\n\n${list}` },
          { quoted: m }
        );
      }

      const v = await getVideo(q);
      if (!v) return reply('❌ Video එක හම්බුණේ නැහැ');

      // .yta -> image, ඉන්පස්සේ audio
      if (c === 'yta') {
        await sock.sendMessage(jid, { image: { url: v.thumbnail }, caption: caption(v) }, { quoted: m });
        let file;
        try {
          file = await downloadAudio(v.url);
          await sock.sendMessage(
            jid,
            { audio: { url: file }, mimetype: 'audio/mp4', fileName: `${v.title}.m4a` },
            { quoted: m }
          );
        } finally {
          rm(file);
        }
        return;
      }

      // .ytv -> image + number menu
      const menu = QUALITIES.map((h, i) => `${i + 1}. ${h}p`).join('\n');
      const sent = await sock.sendMessage(
        jid,
        { image: { url: v.thumbnail }, caption: `${caption(v)}\n\n*Quality එකට අදාල number එක reply කරන්න:*\n${menu}` },
        { quoted: m }
      );
      pending.set(sent.key.id, { url: v.url, title: v.title, expires: Date.now() + MENU_TTL });
    } catch (e) {
      console.error(`${c} error:`, e);
      await reply('❌ ' + e.message);
    }
  }
};
