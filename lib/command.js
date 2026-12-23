const commands = []
function cmd(info, handler) {
  commands.push({ ...info, handler })
}
module.exports = { cmd, commands }
