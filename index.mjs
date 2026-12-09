import makeWASocket, {
  useMultiFileAuthState,
  fetchLatestBaileysVersion,
  DisconnectReason,
} from "@whiskeysockets/baileys";
import { Boom } from "@hapi/boom";
import pino from "pino";
import { readFile, unlink } from "node:fs/promises";
import { createWriteStream } from "node:fs";
import yts from "yt-search";
import { Quality, Ytdl } from "@distube/ytdl-core";

const yt = new Ytdl();

const AUDIO_PREFIX = ".song ";
const VIDEO_PREFIX = ".vid ";

// Pair code ලබා ගැනීමට අවශ්‍ය WhatsApp number එක (country code සමඟ, '+' නැතිව)
// උදා: "94712345678" (හෝ environment variable PHONE_NUMBER ලෙස දිය හැක)
const PHONE_NUMBER = (process.env.PHONE_NUMBER || "947XXXXXXXX").replace(/[^0-9]/g, "");

function extractMessageText(msg) {
  return (
    msg.message?.conversation ||
    msg.message?.extendedTextMessage?.text ||
    ""
  ).trim();
}

async function resolveYouTubeUrl(queryOrUrl) {
  const cleanInput = queryOrUrl.trim();
  const isYouTubeUrl = /^https?:\/\/(www\.|m\.)?(youtube\.com|youtu\.be)\//i.test(cleanInput);

  if (isYouTubeUrl) {
    return cleanInput;
  }

  let searchResult = await yts({ query: cleanInput, hl: "en", gl: "LK" });
  let firstVideo = searchResult.videos?.[0];

  if (!firstVideo) {
    searchResult = await yts({ query: `${cleanInput} song`, hl: "en", gl: "LK" });
    firstVideo = searchResult.videos?.[0];
  }

  if (!firstVideo) {
    throw new Error("YouTube වෙතින් video එකක් සොයා ගත නොහැකි විය.");
  }

  return firstVideo.url;
}

function downloadStreamToFile(stream, outputPath) {
  return new Promise((resolve, reject) => {
    const fileStream = createWriteStream(outputPath);
    stream.on("error", reject);
    fileStream.on("error", reject);
    fileStream.on("finish", resolve);
    stream.pipe(fileStream);
  });
}

async function downloadYouTubeAudio(queryOrUrl) {
  const tempFilePath = `./temp_audio_${Date.now()}_${Math.random().toString(36).slice(2, 7)}.webm`;
  const targetUrl = await resolveYouTubeUrl(queryOrUrl);
  const info = await yt.getInfo(targetUrl);

  const audioStream = yt.download(info, {
    quality: Quality.HighestAudio,
    filter: { hasAudio: true, hasVideo: false },
  });

  await downloadStreamToFile(audioStream, tempFilePath);

  return {
    title: info.videoDetails.title || "YouTube Audio",
    filePath: tempFilePath,
  };
}

async function downloadYouTubeVideo(queryOrUrl) {
  const tempFilePath = `./temp_video_${Date.now()}_${Math.random().toString(36).slice(2, 7)}.mp4`;
  const targetUrl = await resolveYouTubeUrl(queryOrUrl);
  const info = await yt.getInfo(targetUrl);

  const progressiveFormats = (info.formats || []).filter(
    (f) => f.hasAudio && f.hasVideo
  );
  const videoOnlyFormats = (info.formats || []).filter(
    (f) => f.hasVideo && !f.hasAudio
  );

  let videoStream;

  if (progressiveFormats.length > 0) {
    videoStream = yt.download(info, {
      quality: Quality.Highest,
      filter: { hasAudio: true, hasVideo: true },
    });
  } else if (videoOnlyFormats.length > 0) {
    console.warn("⚠️ Audio+Video combined format හමු නොවීය; video-only format භාවිත කරයි.");
    videoStream = yt.download(info, {
      quality: Quality.HighestVideo,
      filter: { hasVideo: true },
    });
  } else {
    throw new Error("මෙම video එක සඳහා download කළ හැකි format එකක් හමු නොවීය.");
  }

  await downloadStreamToFile(videoStream, tempFilePath);

  return {
    title: info.videoDetails.title || "YouTube Video",
    filePath: tempFilePath,
  };
}

async function startBot() {
  try {
    console.log("⏳ WhatsApp Bot ආරම්භ වෙමින් පවතී...");
    const { state, saveCreds } = await useMultiFileAuthState("./auth_info");
    const { version } = await fetchLatestBaileysVersion();
    console.log("ℹ️ Baileys Version:", version);

    const sock = makeWASocket({
      version,
      auth: state,
      logger: pino({ level: "silent" }),
      // Pairing code සඳහා browser config එක ස්ථායීව තබා ගැනීමට උපකාරී වේ
      browser: ["Ubuntu", "Chrome", "20.0.04"],
    });

    // තවම register වී නැති නම් Pair Code ඉල්ලා terminal එකේ පෙන්වයි
    if (!sock.authState.creds.registered) {
      if (!PHONE_NUMBER || PHONE_NUMBER.includes("X")) {
        console.error("❌ කරුණාකර PHONE_NUMBER (උදා: 94712345678) නිවැරදිව ඇතුළත් කරන්න.");
        return;
      }

      // Socket සූදානම් වීමට කෙටි වේලාවක් දී pair code ඉල්ලයි
      setTimeout(async () => {
        try {
          const code = await sock.requestPairingCode(PHONE_NUMBER);
          // Code එක කියවීමට පහසු වන පරිදි format කර පෙන්වයි (උදා: ABCD-1234)
          const formattedCode = code?.match(/.{1,4}/g)?.join("-") || code;
          console.log(`\n🔑 WhatsApp Pair Code (${PHONE_NUMBER}): ${formattedCode}`);
          console.log("📱 WhatsApp > Linked Devices > Link with phone number මගින් මෙම code එක ඇතුළත් කරන්න.\n");
        } catch (err) {
          console.error("❌ Pair code ලබා ගැනීමට නොහැකි විය:", err);
        }
      }, 2000);
    }

    sock.ev.on("creds.update", saveCreds);

    sock.ev.on("connection.update", ({ connection, lastDisconnect }) => {
      if (connection === "open") {
        console.log("✅ WhatsApp Bot සාර්ථකව සම්බන්ධ විය!");
      } else if (connection === "close") {
        const statusCode =
          lastDisconnect?.error instanceof Boom
            ? lastDisconnect.error.output?.statusCode
            : undefined;
        const shouldReconnect = statusCode !== DisconnectReason.loggedOut;

        console.log(`⚠️ Connection closed (code: ${statusCode}). Reconnect: ${shouldReconnect}`);
        if (shouldReconnect) {
          startBot();
        }
      }
    });

    sock.ev.on("messages.upsert", async ({ messages, type }) => {
      if (type !== "notify") return;

      const msg = messages[0];
      if (!msg?.message || msg.key.fromMe) return;

      const senderJid = msg.key.remoteJid;
      const text = extractMessageText(msg);

      let mode = null;
      let query = "";

      if (text.startsWith(AUDIO_PREFIX)) {
        mode = "audio";
        query = text.slice(AUDIO_PREFIX.length).trim();
      } else if (text.startsWith(VIDEO_PREFIX)) {
        mode = "video";
        query = text.slice(VIDEO_PREFIX.length).trim();
      } else {
        return;
      }

      if (!query) {
        const exampleCmd = mode === "video" ? ".vid big buck bunny" : ".song shape of you";
        await sock.sendMessage(
          senderJid,
          { text: `කරුණාකර නමක් හෝ YouTube link එකක් ලබා දෙන්න.\nඋදා: \`${exampleCmd}\`` },
          { quoted: msg }
        );
        return;
      }

      let downloadedFile = null;

      try {
        const typeLabel = mode === "video" ? "Video" : "Audio";
        await sock.sendMessage(
          senderJid,
          { text: `🔍 *"${query}"* (${typeLabel}) සොයමින් සහ download කරමින් පවතී...` },
          { quoted: msg }
        );

        if (mode === "audio") {
          const { title, filePath } = await downloadYouTubeAudio(query);
          downloadedFile = filePath;

          const audioBuffer = await readFile(filePath);
          await sock.sendMessage(
            senderJid,
            {
              audio: audioBuffer,
              mimetype: "audio/mp4",
              ptt: false,
            },
            { quoted: msg }
          );

          await sock.sendMessage(
            senderJid,
            { text: `✅ *${title}*` },
            { quoted: msg }
          );
        } else {
          const { title, filePath } = await downloadYouTubeVideo(query);
          downloadedFile = filePath;

          const videoBuffer = await readFile(filePath);
          await sock.sendMessage(
            senderJid,
            {
              video: videoBuffer,
              mimetype: "video/mp4",
              caption: `✅ *${title}*`,
            },
            { quoted: msg }
          );
        }
      } catch (error) {
        console.error("Download error:", error);
        await sock.sendMessage(
          senderJid,
          { text: `❌ Download කිරීමට නොහැකි විය: ${error.message}` },
          { quoted: msg }
        );
      } finally {
        if (downloadedFile) {
          await unlink(downloadedFile).catch(() => {});
        }
      }
    });
  } catch (err) {
    console.error("❌ Bot start error:", err);
  }
}

startBot();
