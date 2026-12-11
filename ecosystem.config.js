// VPS: pm2 start ecosystem.config.js
module.exports = {
  apps: [{ name: 'yt-bot', script: 'index.js', max_memory_restart: '500M', autorestart: true }]
};
