import { randomBytes } from 'node:crypto';
import { appendFileSync } from 'node:fs';

const command = process.argv[2];

try {
    const token = process.env.TELEGRAM_BOT_TOKEN?.trim();
    const owner = process.env.TELEGRAM_OWNER_ID?.trim();
    const apifyToken = process.env.APIFY_API_TOKEN?.trim();
    const secret = process.env.TELEGRAM_WEBHOOK_SECRET?.trim();
    if (!/^\d+:[\w-]+$/.test(token ?? '') || !/^\d+$/.test(owner ?? '') || !apifyToken) {
        throw new Error('Set TELEGRAM_BOT_TOKEN, TELEGRAM_OWNER_ID, and APIFY_API_TOKEN in .env.');
    }

    if (command === 'prepare') {
        if (!secret) {
            appendFileSync('.env', `\nTELEGRAM_WEBHOOK_SECRET=${randomBytes(32).toString('hex')}\n`);
        } else if (!/^[\w-]{32,256}$/.test(secret)) {
            throw new Error('TELEGRAM_WEBHOOK_SECRET must be 32–256 letters, digits, underscores, or hyphens.');
        }
        console.log('Worker secrets are ready in .env.');
    } else if (command === 'set') {
        if (!secret) throw new Error('Run npm run webhook -- prepare before deploying.');
        const origin = URL.parse(process.argv[3] ?? '');
        if (origin?.protocol !== 'https:' || origin.username || origin.password || origin.pathname !== '/' ||
            origin.search || origin.hash) {
            throw new Error('Pass the HTTPS Worker origin printed by Wrangler.');
        }
        const url = new URL('/telegram/webhook', origin);
        const probe = await fetch(url, {
            method: 'POST',
            headers: { 'X-Telegram-Bot-Api-Secret-Token': secret, 'Content-Type': 'application/json' },
            body: '{}',
            redirect: 'error',
            signal: AbortSignal.timeout(10_000),
        });
        if (probe.status !== 400) {
            throw new Error(`The Worker rejected the deployment check (HTTP ${probe.status}). Check its secrets and URL.`);
        }

        async function telegram(method, body) {
            const response = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(body),
                redirect: 'error',
                signal: AbortSignal.timeout(15_000),
            });
            const result = await response.json().catch(() => null);
            if (!response.ok || !result?.ok) {
                const reason = typeof result?.description === 'string'
                    ? ` ${result.description.replaceAll(token, '[redacted]').replaceAll(secret, '[redacted]')}`
                    : '';
                throw new Error(`Telegram ${method} failed (HTTP ${response.status}).${reason}`);
            }
            return result.result;
        }

        await telegram('setWebhook', { url: url.href, secret_token: secret, allowed_updates: ['message'] });
        const info = await telegram('getWebhookInfo', {});
        if (info.url !== url.href) throw new Error('Telegram did not report the expected webhook URL.');
        console.log(`Telegram webhook registered and verified at ${info.url}`);
    } else {
        throw new Error('Usage: npm run webhook -- prepare | set <https://worker-url>');
    }
} catch (error) {
    console.error(error instanceof TypeError || error.name === 'TimeoutError'
        ? 'The webhook setup could not reach Cloudflare or Telegram. Check the Worker URL and your connection.'
        : error.message);
    process.exitCode = 1;
}