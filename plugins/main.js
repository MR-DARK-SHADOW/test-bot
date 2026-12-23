const { cmd, commands } = require('../lib/command')
const config = require('../config')

cmd({ pattern: 'menu', alias: ['help'], desc: 'Command list' }, async (conn, mek, m, { reply }) => {
  const list = commands.map(c => `• ${config.PREFIX}${c.pattern} - ${c.desc}`).join('\n')
  await reply(`*${config.BOT_NAME}*\n\n${list}`)
})

cmd({ pattern: 'ping', desc: 'Bot status' }, async (conn, mek, m, { reply }) => {
  await reply(`🏓 Online. Uptime: ${Math.floor(process.uptime() / 60)} min`)
})
