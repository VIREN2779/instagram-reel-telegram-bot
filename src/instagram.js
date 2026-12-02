const instagramHosts = new Set(['instagram.com', 'www.instagram.com', 'm.instagram.com']);
const apifyOrigin = 'https://api.apify.com';
const actorEndpoint = new URL(
    '/v2/actors/apify~instagram-reel-scraper/run-sync-get-dataset-items?timeout=120',
    apifyOrigin,
);
export const videoLimit = 50_000_000;

export function reelUrl(value) {
    const url = new URL(value);
    if (url.protocol !== 'https:' || !instagramHosts.has(url.hostname) ||
        url.username || url.password || url.port ||
        !/^\/reel\/[A-Za-z0-9_-]+\/?$/.test(url.pathname)) {
        throw new Error('Send a public Instagram link in the form https://www.instagram.com/reel/…/');
    }
    return new URL(url.pathname, 'https://www.instagram.com');
}

export async function downloadReel(reel, token, fetcher = fetch) {
    if (!token) throw new Error('Set APIFY_API_TOKEN in .env and restart the bot.');

    const authorization = `Bearer ${token}`;
    const run = await fetcher(actorEndpoint, {
        method: 'POST',
        headers: { Authorization: authorization, 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: [reel.href], includeDownloadedVideo: true }),
        redirect: 'manual',
        signal: AbortSignal.timeout(135_000),
    });
    if (!run.ok) {
        await run.body?.cancel();
        if (run.status === 401 || run.status === 403) {
            throw new Error('Apify denied access. Check APIFY_API_TOKEN and its permissions.');
        }
        if (run.status === 402) {
            throw new Error('Apify could not run the download. Check your Apify usage and plan limits.');
        }
        throw new Error(`Apify could not download this Reel (HTTP ${run.status}).`);
    }

    const items = await run.json();
    const downloadedVideo = Array.isArray(items) ? items[0]?.downloadedVideo : undefined;
    const url = typeof downloadedVideo === 'string' ? URL.parse(downloadedVideo) : null;
    if (url?.origin !== apifyOrigin || url.username || url.password ||
        !/^\/v2\/key-value-stores\/[^/]+\/records\/[^/]+$/.test(url.pathname)) {
        throw new Error('Apify did not return a downloadable MP4. Check that the Reel is public and available.');
    }

    const response = await fetcher(url, {
        headers: { Authorization: authorization },
        redirect: 'manual',
        signal: AbortSignal.timeout(45_000),
    });
    if (!response.ok || !response.body ||
        response.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'video/mp4') {
        await response.body?.cancel();
        throw new Error('Apify did not return a playable MP4.');
    }

    const reader = response.body.getReader();
    const chunks = [];
    let size = 0;
    try {
        if (Number(response.headers.get('content-length')) > videoLimit) {
            throw new Error('This video exceeds Telegram’s 50 MB upload limit.');
        }
        while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            size += value.byteLength;
            if (size > videoLimit) throw new Error('This video exceeds Telegram’s 50 MB upload limit.');
            chunks.push(value);
        }
    } finally {
        await reader.cancel().catch(() => { });
        reader.releaseLock();
    }

    if (!size) throw new Error('Apify returned an empty video.');
    return new Blob(chunks, { type: 'video/mp4' });
}
