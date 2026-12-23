module.exports = {
  PREFIX: process.env.PREFIX || '.',
  BOT_NAME: process.env.BOT_NAME || 'Downloader Bot',
  PHONE_NUMBER: (process.env.PHONE_NUMBER || '94751150234').replace(/\D/g, ''),
  PORT: process.env.PORT || 8000,
  MAX_MB: Number(process.env.MAX_MB) || 60,
  COOKIES_B64: process.env.COOKIES_B64 || ''
}
