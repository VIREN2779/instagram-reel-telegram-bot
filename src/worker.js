import { WorkflowEntrypoint } from 'cloudflare:workers';
import { canHandleMessage, createTelegramBot } from './telegram.js';

export default {
    async fetch(request, env) {
        const path = new URL(request.url).pathname;
        if (path === '/health' && request.method === 'GET') {
            const ready = Boolean(env.TELEGRAM_WEBHOOK_SECRET && env.TELEGRAM_BOT_TOKEN &&
                env.TELEGRAM_OWNER_ID && env.APIFY_API_TOKEN);
            return Response.json({ ready }, { status: ready ? 200 : 503 });
        }
        if (path !== '/telegram/webhook') return new Response(null, { status: 404 });
        if (request.method !== 'POST') return new Response(null, { status: 405 });
        if (!env.TELEGRAM_WEBHOOK_SECRET ||
            request.headers.get('X-Telegram-Bot-Api-Secret-Token') !== env.TELEGRAM_WEBHOOK_SECRET) {
            return new Response(null, { status: 401 });
        }
        if (!env.TELEGRAM_BOT_TOKEN || !env.TELEGRAM_OWNER_ID || !env.APIFY_API_TOKEN) {
            return new Response(null, { status: 503 });
        }

        const update = await request.json().catch(() => null);
        if (!Number.isSafeInteger(update?.update_id)) return new Response(null, { status: 400 });
        if (!canHandleMessage(update.message, env.TELEGRAM_OWNER_ID)) return new Response('OK');

        try {
            await env.REEL_DOWNLOAD.create({ id: `telegram-${update.update_id}`, params: update.message });
        } catch (error) {
            if (!error.message?.includes('(instance.already_exists)')) {
                console.error('Could not schedule Telegram update.', update.update_id);
                return new Response(null, { status: 503 });
            }
        }
        return new Response('OK');
    },
};

export class ReelDownload extends WorkflowEntrypoint {
    async run(event, step) {
        const { handleMessage } = createTelegramBot({
            token: this.env.TELEGRAM_BOT_TOKEN,
            owner: this.env.TELEGRAM_OWNER_ID,
            apifyToken: this.env.APIFY_API_TOKEN,
        });

        // Keep download and upload together so MP4 bytes are never persisted in Workflow state.
        await step.do('download and reply', { retries: { limit: 0, delay: '1 second' }, timeout: '6 minutes' },
            () => handleMessage(event.payload));
    }
}