import assert from 'node:assert/strict';
import test from 'node:test';
import { downloadReel, findVideo, reelUrl } from '../src/instagram.js';

const reel = reelUrl('https://instagram.com/reel/Example_1/?igsh=tracking');
const mp4 = 'https://video.cdninstagram.com/reel.mp4';

test('canonicalizes a Reel link and rejects unrelated or deceptive URLs', () => {
    assert.equal(reel.href, 'https://www.instagram.com/reel/Example_1/');
    assert.throws(() => reelUrl('https://instagram.com.example.org/reel/Example_1/'));
    assert.throws(() => reelUrl('https://instagram.com/p/Example_1/'));
});

test('reads video metadata and ignores URLs outside Instagram’s CDNs', () => {
    const html = '<meta property="og:video" content="https://example.org/bad.mp4">' +
        `<meta content="${mp4}?a=1&amp;b=2" property="og:video:secure_url">`;
    assert.equal(findVideo(html, 'Example_1').href, `${mp4}?a=1&b=2`);
});

test('selects embedded video data for the requested shortcode', () => {
    const html = `<script type="application/json">${JSON.stringify([
        { code: 'Other', video_url: `${mp4}?other` },
        { code: 'Example_1', video_versions: [{ url: mp4 }] },
    ])}</script>`;
    assert.equal(findVideo(html, 'Example_1').href, mp4);
    assert.equal(findVideo(html, 'Missing'), undefined);
});

test('downloads exposed MP4 bytes and refuses a video over the upload limit', async () => {
    const page = () => new Response(`<meta property="og:video" content="${mp4}">`);
    const fetcher = async url => url.href === reel.href ? page() :
        new Response('mock video bytes', { headers: { 'content-type': 'video/mp4' } });
    assert.equal(await (await downloadReel(reel, fetcher)).text(), 'mock video bytes');

    await assert.rejects(downloadReel(reel, async url => url.href === reel.href ? page() :
        new Response('mock', { headers: { 'content-type': 'video/mp4', 'content-length': '50000001' } })),
        /50 MB/);
});

test('stops when the Reel page contains no video', async () => {
    await assert.rejects(downloadReel(reel, async () => new Response('<html>Log in</html>')),
        /did not expose/);
});

test('tries the public embed when the Reel page has no media', async () => {
    const requested = [];
    const result = await downloadReel(reel, async url => {
        requested.push(url.href);
        if (url.href === reel.href) return new Response('<html>Log in</html>');
        if (url.pathname.endsWith('/embed/')) {
            return new Response(`<meta property="og:video" content="${mp4}">`);
        }
        return new Response('mock video bytes', { headers: { 'content-type': 'video/mp4' } });
    });
    assert.equal(await result.text(), 'mock video bytes');
    assert.deepEqual(requested, [reel.href, 'https://www.instagram.com/p/Example_1/embed/', mp4]);
});
