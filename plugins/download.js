const { cmd } = require('../lib/command')
const { sendMedia, search } = require('../lib/download')

// Only these sites are accepted, so users can't make the server fetch other URLs
function getUrl(text, hosts) {
  try {
    const u = new URL(text.trim().split(/\s+/)[0])
    const ok = hosts.some(h => u.hostname === h || u.hostname.endsWith('.' + h))
    return ok && /^https?:$/.test(u.protocol) ? u.href : null
  } catch {
    return null
  }
}

const YT = ['youtube.com', 'youtu.be']
const sites = [
  ['yta', ['song'], 'YouTube audio', YT, 'audio'],
  ['ytv', ['video'], 'YouTube 360p video', YT, 'video'],
  ['fb', ['facebook'], 'Facebook video', ['facebook.com', 'fb.watch'], 'video'],
  ['tiktok', ['tt'], 'TikTok video', ['tiktok.com'], 'video'],
  ['ig', ['instagram'], 'Instagram video', ['instagram.com'], 'video']
]

for (const [pattern, alias, desc, hosts, type] of sites) {
  cmd({ pattern, alias, desc }, async (conn, mek, m, { from, q, reply }) => {
    const url = getUrl(q, hosts)
    if (!url) return reply(`${desc} link එකක් දෙන්න.`)
    await sendMedia(conn, mek, from, reply, url, type)
  })
}

cmd({ pattern: 'yts', alias: ['search'], desc: 'YouTube search' }, async (conn, mek, m, { q, reply }) => {
  if (!q) return reply('Search කරන්න නමක් දෙන්න.')
  try {
    const results = await search(q)
    if (!results.length) return reply('මුකුත් හම්බුණේ නැහැ.')
    await reply(results.map((v, i) => `${i + 1}. ${v.title}\nhttps://youtu.be/${v.id}`).join('\n\n'))
  } catch (e) {
    console.error(e.stderr || e.message)
    await reply('❌ Search එක fail වුණා.')
  }
})
