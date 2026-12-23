const { create } = require('youtube-dl-exec')
const ffmpegPath = require('ffmpeg-static')
const fs = require('fs')
const os = require('os')
const path = require('path')
const config = require('../config')

const youtubedl = create(path.join(__dirname, '..', 'bin', process.platform === 'win32' ? 'yt-dlp.exe' : 'yt-dlp_linux'))

let cookies
if (config.COOKIES_B64) {
  cookies = path.join(os.tmpdir(), 'cookies.txt')
  fs.writeFileSync(cookies, Buffer.from(config.COOKIES_B64, 'base64'))
}

const base = { noPlaylist: true, noWarnings: true, jsRuntimes: 'node', ...(cookies && { cookies }) }
let busy = 0

async function sendMedia(conn, mek, from, reply, url, type) {
  if (busy >= 2) return reply('⏳ Bot එක busy. ටිකකින් ආයේ try කරන්න.')
  busy++
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dl-'))
  try {
    await reply('⏳ Download වෙනවා...')
    const info = await youtubedl(url, { ...base, dumpSingleJson: true })
    if (info.is_live || info.duration > 1800) return await reply('❌ Live හෝ විනාඩි 30ට වඩා දිග video බැහැ.')

    const options = type === 'audio'
      ? { format: 'ba[ext=m4a]/ba/b', extractAudio: true, audioFormat: 'm4a' }
      : { format: 'bv*[height<=360][vcodec^=avc1]+ba[ext=m4a]/b[height<=360]/b', mergeOutputFormat: 'mp4' }

    await youtubedl(url, { ...base, ...options, ffmpegLocation: ffmpegPath, output: path.join(dir, 'media.%(ext)s') })

    const name = fs.readdirSync(dir).find(f => /\.(m4a|mp4)$/.test(f))
    if (!name) return await reply('❌ මේ link එකෙන් file එකක් ගන්න බැරි වුණා.')
    const file = path.join(dir, name)
    if (fs.statSync(file).size > config.MAX_MB * 1024 * 1024) return await reply(`❌ File එක ${config.MAX_MB}MB ට වඩා ලොකුයි.`)

    const message = type === 'audio'
      ? { audio: { url: file }, mimetype: 'audio/mp4' }
      : { video: { url: file }, mimetype: 'video/mp4', caption: info.title || '' }
    await conn.sendMessage(from, message, { quoted: mek })
  } catch (e) {
    console.error(e.stderr || e.message)
    await reply('❌ Download එක fail වුණා.')
  } finally {
    busy--
    fs.rmSync(dir, { recursive: true, force: true })
  }
}

async function search(query) {
  const res = await youtubedl(`ytsearch5:${query}`, { ...base, dumpSingleJson: true, flatPlaylist: true, noPlaylist: false })
  return res.entries || []
}

module.exports = { sendMedia, search }
