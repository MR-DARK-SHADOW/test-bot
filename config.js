module.exports = {
  PREFIX: process.env.PREFIX || '.',
  BOT_NAME: process.env.BOT_NAME || 'Downloader Bot',
  PORT: process.env.PORT || 8000,
  MAX_MB: Number(process.env.MAX_MB) || 60,
  COOKIES_B64: process.env.COOKIES_B64 || ''
}
