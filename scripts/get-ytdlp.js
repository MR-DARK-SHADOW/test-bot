// Downloads the standalone yt-dlp binary (no Python needed) into ./bin
const fs = require('fs')
const path = require('path')

const asset = process.platform === 'win32' ? 'yt-dlp.exe' : 'yt-dlp_linux'
const dir = path.join(__dirname, '..', 'bin')

;(async () => {
  const res = await fetch(`https://github.com/yt-dlp/yt-dlp/releases/latest/download/${asset}`)
  if (!res.ok) throw new Error(`yt-dlp download failed: ${res.status}`)
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, asset), Buffer.from(await res.arrayBuffer()), { mode: 0o755 })
  console.log('yt-dlp ready')
})().catch(e => { console.error(e.message); process.exit(1) })
