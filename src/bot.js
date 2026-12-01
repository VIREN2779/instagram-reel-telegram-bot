import { setTimeout as sleep } from 'node:timers/promises';
import { downloadReel, reelUrl } from './instagram.js';
import { downloadWithYtDlp } from './yt-dlp.js';

const token = process.env.TELEGRAM_BOT_TOKEN?.trim();
const owner = process.env.TELEGRAM_OWNER_ID?.trim();
if (!/^\d+:[\w-]+$/.test(token ?? '')) {
    throw new Error('Set TELEGRAM_BOT_TOKEN in .env using the token from @BotFather.');
}
if (owner && !/^\d+$/.test(owner)) {
    throw new Error('TELEGRAM_OWNER_ID must be the numeric ID shown by /start.');
}

async function telegram(method, data, timeout = 45_000) {
    const multipart = data instanceof FormData;
    const response = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
        method: 'POST',
        headers: multipart ? undefined : { 'Content-Type': 'application/json' },
        body: multipart ? data : JSON.stringify(data),
        signal: AbortSignal.timeout(timeout),
    });
    const payload = await response.json();
    if (!payload.ok) throw new Error(`Telegram ${method} failed (HTTP ${response.status}).`);
    return payload.result;
}

function reply(chatId, text) {
    return telegram('sendMessage', { chat_id: chatId, text });
}

async function handleMessage(message) {
    if (message?.chat.type !== 'private' || !message.from || !message.text) return;
    const userId = String(message.from.id);
    const chatId = message.chat.id;
    if (owner && userId !== owner) return;

    if (message.text.trim() === '/start') {
        await reply(chatId, owner
            ? 'Send me a public Instagram Reel link.'
            : `Your Telegram user ID is ${userId}. Set TELEGRAM_OWNER_ID in .env and restart the bot.`);
        return;
    }
    if (!owner) return;

    let media;
    try {
        const link = message.text.match(/https:\/\/[^\s<>]+/i)?.[0];
        if (!link) throw new Error('Send me a public Instagram Reel link.');
        let reel;
        try {
            reel = reelUrl(link);
        } catch {
            throw new Error('Send a public Instagram link in the form https://www.instagram.com/reel/…/');
        }
        try {
            media = await downloadWithYtDlp(reel);
        } catch (downloaderError) {
            try {
                media = await downloadReel(reel);
            } catch {
                throw downloaderError;
            }
        }
    } catch (error) {
        const text = error instanceof TypeError || error?.name === 'TimeoutError'
            ? 'The Reel could not be fetched. Try again in a moment.'
            : error.message;
        await reply(chatId, text);
        return;
    }

    const form = new FormData();
    form.set('chat_id', String(chatId));
    form.set('supports_streaming', 'true');
    form.set('video', media, 'reel.mp4');
    try {
        await telegram('sendVideo', form, 120_000);
    } catch {
        await reply(chatId, 'Telegram could not upload this video. Please try again.');
    }
}

let offset = 0;
console.log(owner ? 'Listening for Reel links.' : 'Setup mode. Send /start to your bot.');
while (true) {
    try {
        const updates = await telegram('getUpdates', { offset, timeout: 30, allowed_updates: ['message'] });
        for (const update of updates) {
            try {
                await handleMessage(update.message);
            } catch {
                console.warn('Could not reply to a Telegram update.');
            }
            offset = update.update_id + 1;
        }
    } catch {
        console.warn('Telegram polling failed. Retrying in 5 seconds.');
        await sleep(5_000);
    }
}
