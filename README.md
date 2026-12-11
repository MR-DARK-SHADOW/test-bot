# YT-BOT (WhatsApp + YouTube downloader)

## Run (Windows / Linux)
1. `npm install`
2. `npm start`
3. Terminal එකේ QR එක scan කරන්න (WhatsApp > Linked devices)
4. Session එක `session/` folder එකේ save වෙනවා. ඊළඟ වතාවට QR ඕන නැහැ.

## Commands
- `.menu` `.ping` `.alive`
- `.yts <නම>`
- `.ytv <නම/link>`  -> thumbnail එකට number reply කරන්න (1=240p ... 5=1080p)
- `.yta <නම/link>`

## Deploy
- VPS: `npm i -g pm2` -> `pm2 start ecosystem.config.js` -> `pm2 logs` (QR එක logs වල පෙනෙනවා) -> `pm2 save`
- Docker: `docker build -t yt-bot .` -> `docker run -it -v $(pwd)/session:/app/session yt-bot`
  (පළවෙනි වතාවට -it දාන්න QR එක scan කරන්න; ඊට පස්සේ -d දාන්න පුලුවන්)

## Notes
- YouTube "confirm you're not a bot" error එකක් ආවොත්, browser cookies export කරලා `cookies.json` විදිහට root folder එකේ දාන්න.
- ytdl-core කැඩුණොත්: `npm update @distube/ytdl-core @whiskeysockets/baileys`
- අලුත් plugin එකක්: `plugins/` folder එකට file එකක් දාන්න (`name`, `commands`, `handle(sock, m, ctx)` export කරන්න).
