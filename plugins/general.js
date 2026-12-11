// .menu  .ping  .alive
module.exports = {
  name: 'general',
  commands: [
    { cmd: 'menu', desc: 'Commands list එක' },
    { cmd: 'ping', desc: 'Bot speed එක' },
    { cmd: 'alive', desc: 'Bot online ද බලන්න' }
  ],

  async handle(sock, m, ctx) {
    const { text, prefix, config } = ctx;
    if (!text.startsWith(prefix)) return;
    const cmd = text.slice(prefix.length).split(/\s+/)[0].toLowerCase();
    const jid = m.key.remoteJid;
    const send = (t) => sock.sendMessage(jid, { text: t }, { quoted: m });

    if (cmd === 'ping') {
      const t = Date.now();
      const sent = await sock.sendMessage(jid, { text: '🏓 Pinging...' }, { quoted: m });
      return sock.sendMessage(jid, { text: `🏓 Pong! ${Date.now() - t} ms`, edit: sent.key });
    }

    if (cmd === 'alive') {
      const s = Math.floor(process.uptime());
      return send(`✅ *${config.BOT_NAME}* online\n⏱ Uptime: ${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m ${s % 60}s`);
    }

    if (cmd === 'menu' || cmd === 'help') {
      const lines = ctx.plugins
        .filter((p) => p.commands && p.commands.length)
        .map(
          (p) =>
            `*${p.name.toUpperCase()}*\n` +
            p.commands.map((c) => `  ${prefix}${c.cmd} - ${c.desc}`).join('\n')
        )
        .join('\n\n');
      return send(`🤖 *${config.BOT_NAME} MENU*\n\n${lines}`);
    }
  }
};
