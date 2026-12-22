
const {
    default: makeWASocket,
    useMultiFileAuthState,
    DisconnectReason
} = require('@whiskeysockets/baileys');

const ytdl = require('youtube-dl-exec');
const qrcode = require('qrcode-terminal');
const pino = require('pino');

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const DOWNLOAD_DIR = path.join(__dirname, 'downloads');
const AUTH_DIR = path.join(__dirname, 'auth_info');

fs.mkdirSync(DOWNLOAD_DIR, { recursive: true });
fs.mkdirSync(AUTH_DIR, { recursive: true });

const PREFIX = '.';
const MAX_FILE_SIZE = 64 * 1024 * 1024;

const YTDL_OPTIONS = {
    jsRuntimes: 'node',
    remoteComponents: 'ejs:github'
};

// Prevent duplicate message processing in this process
const processedMessages = new Set();

function isValidYouTubeUrl(url) {
    try {
        const parsed = new URL(url);

        return [
            'youtube.com',
            'www.youtube.com',
            'm.youtube.com',
            'youtu.be',
            'www.youtu.be'
        ].includes(parsed.hostname);
    } catch {
        return false;
    }
}

function getFileSize(filePath) {
    return fs.statSync(filePath).size;
}

async function downloadVideo(url, fileId) {
    const output = path.join(DOWNLOAD_DIR, `${fileId}.%(ext)s`);

    await ytdl(url, {
        ...YTDL_OPTIONS,
        output,

        format:
            'bestvideo[height<=720][ext=mp4]+bestaudio[ext=m4a]/bestvideo[height<=720]+bestaudio/best[height<=720]',

        mergeOutputFormat: 'mp4',
        noPlaylist: true,
        
        restrictFilenames: true,
        socketTimeout: 60,
        retries: 3,
        fragmentRetries: 3
    });

    const finalPath = path.join(DOWNLOAD_DIR, `${fileId}.mp4`);

    if (!fs.existsSync(finalPath)) {
        throw new Error(
            'MP4 file was not created. Check available formats and FFmpeg.'
        );
    }

    return finalPath;
}

async function downloadAudio(url, fileId) {
    const output = path.join(DOWNLOAD_DIR, `${fileId}.%(ext)s`);

    await ytdl(url, {
        ...YTDL_OPTIONS,
        output,
        format: 'bestaudio/best',
        extractAudio: true,
        audioFormat: 'mp3',
        audioQuality: 5,
        noPlaylist: true,
       
        socketTimeout: 60,
        retries: 3,
        fragmentRetries: 3
    });

    const finalPath = path.join(DOWNLOAD_DIR, `${fileId}.mp3`);

    if (!fs.existsSync(finalPath)) {
        throw new Error('MP3 file was not created.');
    }

    return finalPath;
}

async function startBot() {
    const { state, saveCreds } =
        await useMultiFileAuthState(AUTH_DIR);

    const sock = makeWASocket({
        auth: state,
        logger: pino({ level: 'silent' }),
        browser: ['YT Downloader', 'Chrome', '1.0.0'],
        markOnlineOnConnect: false,
        syncFullHistory: false
    });

    sock.ev.on('creds.update', saveCreds);

    sock.ev.on('connection.update', (update) => {
        const { connection, lastDisconnect, qr } = update;

        if (qr) {
            console.log('\nScan this QR using WhatsApp:\n');
            qrcode.generate(qr, { small: true });
        }

        if (connection === 'open') {
            console.log('✅ WhatsApp Bot Connected!');
        }

        if (connection === 'close') {
            const statusCode =
                lastDisconnect?.error?.output?.statusCode;

            if (statusCode !== DisconnectReason.loggedOut) {
                console.log('Connection closed. Reconnecting...');

                setTimeout(() => {
                    startBot().catch(console.error);
                }, 3000);
            } else {
                console.log(
                    'Logged out. Delete auth_info and scan again.'
                );
            }
        }
    });

    sock.ev.on('messages.upsert', async ({ messages, type }) => {
        if (type !== 'notify') return;

        for (const msg of messages) {
            try {
                if (!msg.message || msg.key.fromMe) continue;

                const messageId = msg.key.id;

                if (!messageId || processedMessages.has(messageId)) {
                    continue;
                }

                processedMessages.add(messageId);

                if (processedMessages.size > 1000) {
                    const first = processedMessages.values().next().value;
                    processedMessages.delete(first);
                }

                const jid = msg.key.remoteJid;

                if (!jid || jid.endsWith('@g.us')) continue;

                const text =
                    msg.message.conversation ||
                    msg.message.extendedTextMessage?.text ||
                    '';

                const parts = text.trim().split(/\s+/);

                const command = (parts[0] || '').toLowerCase();
                const url = parts[1];

                if (!command.startsWith(PREFIX)) continue;

                if (command === '.help') {
                    await sock.sendMessage(jid, {
                        text:
`🎬 YT Downloader Bot

Commands:

.help
.yt URL
.video URL
.audio URL

Examples:
.video https://youtu.be/VIDEO_ID
.audio https://youtu.be/VIDEO_ID

Video quality: Up to 720p`
                    });

                    continue;
                }

                if (command === '.yt') {
                    if (!url || !isValidYouTubeUrl(url)) {
                        await sock.sendMessage(jid, {
                            text: '❌ Valid YouTube URL එකක් එවන්න.'
                        });

                        continue;
                    }

                    await sock.sendMessage(jid, {
                        text: '🔎 Video information ලබාගනිමින්...'
                    });

                    const info = await ytdl(url, {
                        ...YTDL_OPTIONS,
                        dumpSingleJson: true,
                      
                        noPlaylist: true,
                        skipDownload: true
                    });

                    const duration = info.duration
                        ? `${Math.floor(info.duration / 60)}:${String(
                            info.duration % 60
                        ).padStart(2, '0')}`
                        : 'Unknown';

                    await sock.sendMessage(jid, {
                        text:
`🎬 ${info.title || 'Unknown'}

👤 Channel: ${info.uploader || 'Unknown'}
⏱ Duration: ${duration}
👁 Views: ${info.view_count ?? 'Unknown'}`
                    });

                    continue;
                }

                if (command === '.video' || command === '.audio') {
                    if (!url || !isValidYouTubeUrl(url)) {
                        await sock.sendMessage(jid, {
                            text: '❌ Valid YouTube URL එකක් එවන්න.'
                        });

                        continue;
                    }

                    const fileId = crypto.randomUUID();
                    let filePath;

                    try {
                        await sock.sendMessage(jid, {
                            text: command === '.video'
                                ? '⬇️ Video download වෙමින් පවතී...'
                                : '🎵 Audio download වෙමින් පවතී...'
                        });

                        if (command === '.video') {
                            filePath = await downloadVideo(url, fileId);
                        } else {
                            filePath = await downloadAudio(url, fileId);
                        }

                        const size = getFileSize(filePath);

                        if (size > MAX_FILE_SIZE) {
                            throw new Error(
                                'File is larger than the bot upload limit.'
                            );
                        }

                        if (command === '.video') {
                            await sock.sendMessage(jid, {
                                video: fs.readFileSync(filePath),
                                mimetype: 'video/mp4',
                                fileName: `${fileId}.mp4`,
                                caption: '✅ Video Download Complete'
                            });
                        } else {
                            await sock.sendMessage(jid, {
                                audio: fs.readFileSync(filePath),
                                mimetype: 'audio/mpeg',
                                fileName: `${fileId}.mp3`,
                                ptt: false
                            });
                        }

                    } catch (error) {
                        console.error(
                            'Download error:',
                            error.stderr || error.message || error
                        );

                        await sock.sendMessage(jid, {
                            text:
                                '❌ Download failed.\n\n' +
                                (error.stderr || error.message || 'Unknown error')
                        });

                    } finally {
                        if (filePath && fs.existsSync(filePath)) {
                            fs.unlinkSync(filePath);
                        }

                        // Remove any leftover temporary files
                        for (const file of fs.readdirSync(DOWNLOAD_DIR)) {
                            if (file.startsWith(fileId)) {
                                fs.rmSync(
                                    path.join(DOWNLOAD_DIR, file),
                                    { force: true }
                                );
                            }
                        }
                    }

                    continue;
                }

            } catch (error) {
                console.error('Message error:', error);
            }
        }
    });
}

startBot().catch(console.error);
