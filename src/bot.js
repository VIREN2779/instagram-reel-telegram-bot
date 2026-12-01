import { setTimeout as sleep } from 'node:timers/promises';
import { createTelegramBot } from './telegram.js';

const token = process.env.TELEGRAM_BOT_TOKEN?.trim();
const owner = process.env.TELEGRAM_OWNER_ID?.trim();
const apifyToken = process.env.APIFY_API_TOKEN?.trim();
if (!/^\d+:[\w-]+$/.test(token ?? '')) {
    throw new Error('Set TELEGRAM_BOT_TOKEN in .env using the token from @BotFather.');
}
if (owner && !/^\d+$/.test(owner)) {
    throw new Error('TELEGRAM_OWNER_ID must be the numeric ID shown by /start.');
}

const { telegram, handleMessage } = createTelegramBot({ token, owner, apifyToken });

let offset = 0;
console.log(owner ? 'Listening for Reel links.' : 'Setup mode. Send /start to your bot.');
if (owner && !apifyToken) console.warn('Set APIFY_API_TOKEN in .env to enable downloads.');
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
