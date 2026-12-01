import assert from 'node:assert/strict';
import test from 'node:test';
import { downloadReel, reelUrl } from '../src/instagram.js';

const reel = reelUrl('https://instagram.com/reel/Example_1/?igsh=tracking');
const record = 'https://api.apify.com/v2/key-value-stores/abc123/records/video-Example_1';

test('canonicalizes a Reel link and rejects unrelated or deceptive URLs', () => {
    assert.equal(reel.href, 'https://www.instagram.com/reel/Example_1/');
    assert.throws(() => reelUrl('https://instagram.com.example.org/reel/Example_1/'));
    assert.throws(() => reelUrl('https://instagram.com/p/Example_1/'));
});

test('requests the hosted video and downloads the MP4 record', async () => {
    const calls = [];
    const video = await downloadReel(reel, 'test-token', async (url, options) => {
        calls.push(url.href);
        assert.equal(options.headers.Authorization, 'Bearer test-token');
        if (calls.length === 1) {
            assert.equal(url.pathname, '/v2/actors/apify~instagram-reel-scraper/run-sync-get-dataset-items');
            assert.equal(options.method, 'POST');
            assert.deepEqual(JSON.parse(options.body), { username: [reel.href], includeDownloadedVideo: true });
            return Response.json([{ downloadedVideo: record }]);
        }
        return new Response('mock video bytes', { headers: { 'content-type': 'video/mp4' } });
    });
    assert.equal(calls.length, 2);
    assert.equal(calls[1], record);
    assert.equal(video.type, 'video/mp4');
    assert.equal(await video.text(), 'mock video bytes');
});

test('reports absent credentials and an Apify billing limit', async () => {
    await assert.rejects(downloadReel(reel, '', () => assert.fail('unexpected request')), /APIFY_API_TOKEN/);
    await assert.rejects(downloadReel(reel, 'test-token', async () => new Response(null, { status: 402 })),
        /plan limits/);
});

test('rejects missing or unexpected record URLs before downloading', async () => {
    for (const items of [[], [{ downloadedVideo: 'https://example.org/video.mp4' }]]) {
        let calls = 0;
        await assert.rejects(downloadReel(reel, 'test-token', async () => {
            calls++;
            return Response.json(items);
        }), /did not return a downloadable MP4/);
        assert.equal(calls, 1);
    }
});

test('refuses a video over the upload limit', async () => {
    await assert.rejects(downloadReel(reel, 'test-token', async url => url.href === record
        ? new Response('mock', { headers: { 'content-type': 'video/mp4', 'content-length': '50000001' } })
        : Response.json([{ downloadedVideo: record }])), /50 MB/);
});