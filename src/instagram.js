const instagramHosts = new Set(['instagram.com', 'www.instagram.com', 'm.instagram.com']);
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

function decodeHtml(value) {
    return value.replace(/&amp;|&quot;|&#39;|&#38;|&#x26;/gi, entity => {
        if (entity.toLowerCase() === '&quot;') return '"';
        if (entity === '&#39;') return "'";
        return '&';
    });
}

function videoUrl(value) {
    if (typeof value !== 'string') return;
    const url = URL.parse(value);
    if (url?.protocol === 'https:' && !url.username && !url.password && !url.port &&
        (url.hostname.endsWith('.cdninstagram.com') || url.hostname.endsWith('.fbcdn.net'))) {
        return url;
    }
}

export function findVideo(html, shortcode) {
    for (const [tag] of html.matchAll(/<meta\b[^>]*>/gi)) {
        const attributes = new Map(
            Array.from(tag.matchAll(/([\w:-]+)\s*=\s*(["'])(.*?)\2/gs),
                ([, key, , value]) => [key.toLowerCase(), decodeHtml(value)]),
        );
        if (['og:video:secure_url', 'og:video:url', 'og:video'].includes(attributes.get('property'))) {
            const url = videoUrl(attributes.get('content'));
            if (url) return url;
        }
    }

    for (const [, body] of html.matchAll(/<script\b[^>]*type=["']application\/json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
        let data;
        try {
            data = JSON.parse(body);
        } catch {
            continue;
        }
        const pending = [data];
        while (pending.length) {
            const item = pending.pop();
            if (!item || typeof item !== 'object') continue;
            if (item.shortcode === shortcode || item.code === shortcode) {
                const url = videoUrl(item.video_url) ??
                    (Array.isArray(item.video_versions) &&
                        item.video_versions.map(version => videoUrl(version?.url)).find(Boolean));
                if (url) return url;
            }
            for (const child of Object.values(item)) {
                if (child && typeof child === 'object') pending.push(child);
            }
        }
    }
}

export async function downloadReel(reel, fetcher = fetch) {
    const shortcode = reel.pathname.split('/')[2];
    const embed = new URL(`/p/${shortcode}/embed/`, reel.origin);
    let url;
    let pageAvailable = false;
    for (const pageUrl of [reel, embed]) {
        const page = await fetcher(pageUrl, {
            redirect: 'manual',
            signal: AbortSignal.timeout(15_000),
        });
        if (!page.ok) {
            await page.body?.cancel();
            continue;
        }
        pageAvailable = true;
        url = findVideo(await page.text(), shortcode);
        if (url) break;
    }
    if (!pageAvailable) {
        throw new Error('Instagram did not make the Reel or its public embed page available.');
    }
    if (!url) {
        throw new Error('Instagram did not expose a downloadable MP4 on the Reel or its public embed page.');
    }

    const response = await fetcher(url, { redirect: 'error', signal: AbortSignal.timeout(45_000) });
    if (!response.ok || !response.body ||
        response.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'video/mp4') {
        await response.body?.cancel();
        throw new Error('The Reel did not return a playable MP4.');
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

    if (!size) throw new Error('Instagram returned an empty video.');
    return new Blob(chunks, { type: 'video/mp4' });
}
