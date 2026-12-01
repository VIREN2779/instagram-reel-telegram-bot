import { downloadReel, reelUrl } from './instagram.js';

export function canHandleMessage(message, owner) {
    return message?.chat?.type === 'private' &&
        Number.isSafeInteger(message.chat.id) && Number.isSafeInteger(message.from?.id) &&
        typeof message.text === 'string' && message.text.length > 0 &&
        (owner ? String(message.from.id) === owner : message.text.trim() === '/start');
}

export function createTelegramBot({ token, owner, apifyToken }, fetcher = fetch) {
    async function telegram(method, data, timeout = 45_000) {
        const multipart = data instanceof FormData;
        const response = await fetcher(`https://api.telegram.org/bot${token}/${method}`, {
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
        if (!canHandleMessage(message, owner)) return;
        const userId = String(message.from.id);
        const chatId = message.chat.id;

        if (message.text.trim() === '/start') {
            await reply(chatId, owner
                ? 'Send me a public Instagram Reel link.'
                : `Your Telegram user ID is ${userId}. Set TELEGRAM_OWNER_ID in the bot configuration.`);
            return;
        }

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
            media = await downloadReel(reel, apifyToken, fetcher);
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

    return { telegram, handleMessage };
}