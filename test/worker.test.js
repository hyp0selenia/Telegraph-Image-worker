const assert = require('assert');
const { createMockKV, installFetchMock } = require('./helpers');

describe('Worker routing', function () {
  let worker;

  before(async function () {
    ({ default: worker } = await import('../src/worker.js'));
  });

  it('serves config from the Worker and rejects unsupported methods', async function () {
    const config = await worker.fetch(new Request('https://example.com/api/config/'), { SITE_NAME: 'Worker' });
    assert.strictEqual(config.status, 200);
    assert.strictEqual((await config.json()).siteName, 'Worker');

    const upload = await worker.fetch(new Request('https://example.com/upload'), {});
    assert.strictEqual(upload.status, 405);
    assert.strictEqual(upload.headers.get('Allow'), 'POST');
  });

  it('loads remote browser telemetry only when the original opt-out is absent', async function () {
    const request = new Request('https://example.com/api/telemetry.js');
    for (const value of [undefined, '']) {
      const response = await worker.fetch(request, { disable_telemetry: value });
      assert.strictEqual(response.status, 200);
      assert.match(response.headers.get('Content-Type'), /^text\/javascript/);
      assert.match(await response.text(), /https:\/\/js\.sentry-cdn\.com\//);
      assert.strictEqual(response.headers.get('Cache-Control'), 'no-store');
    }

    for (const value of ['true', 'false', true]) {
      const response = await worker.fetch(request, { disable_telemetry: value });
      assert.strictEqual(response.status, 204);
      assert.strictEqual(response.headers.get('Location'), null);
      assert.strictEqual(response.headers.get('Cache-Control'), 'no-store');
    }
  });

  it('applies the public whitelist while preserving authenticated admin previews', async function () {
    const env = { BASIC_USER: 'admin', BASIC_PASS: 'secret', img_url: createMockKV(), WhiteList_Mode: 'true' };
    const shareUrl = 'https://example.com/file/cat.png';
    const previewUrl = 'https://example.com/api/manage/preview/cat.png';
    const fetchMock = installFetchMock(async (_url, { headers }) => {
      assert.strictEqual(headers.has('Authorization'), false);
      assert.strictEqual(headers.has('Cookie'), false);
      return new Response('preview');
    });

    try {
      const adminPage = new Headers({ Referer: 'https://example.com/admin' });
      const shared = await worker.fetch(new Request(shareUrl, { headers: adminPage }), env);
      assert.strictEqual(shared.status, 302);
      assert.strictEqual(shared.headers.get('Location'), 'https://example.com/whitelist-on.html');

      const unauthenticated = await worker.fetch(new Request(previewUrl, { headers: adminPage }), env);
      assert.strictEqual(unauthenticated.status, 401);

      const authorized = await worker.fetch(new Request(previewUrl, {
        headers: { Authorization: 'Basic ' + btoa('admin:secret'), Cookie: 'session=example', Range: 'bytes=0-3' },
      }), env);
      assert.strictEqual(await authorized.text(), 'preview');
      assert.strictEqual(authorized.headers.get('Cache-Control'), 'private, no-store');
      assert.strictEqual(fetchMock.calls.at(-1).init.headers.get('Range'), 'bytes=0-3');

      const missingKV = await worker.fetch(new Request(shareUrl), { WhiteList_Mode: 'true' });
      assert.strictEqual(missingKV.status, 503);
      assert.strictEqual(fetchMock.calls.length, 2);
    } finally {
      fetchMock.restore();
    }
  });

  it('passes static requests to the asset binding unchanged', async function () {
    const request = new Request('https://example.com/admin.html?view=all');
    const assets = { fetch: input => {
      assert.strictEqual(input, request);
      return new Response('assets');
    } };
    const res = await worker.fetch(request, { ASSETS: assets });
    assert.strictEqual(await res.text(), 'assets');
  });

  it('rejects malformed file IDs before calling the storage backend', async function () {
    for (const id of ['bad%2Fid', '%ZZ']) {
      const res = await worker.fetch(new Request('https://example.com/file/' + id), {});
      assert.strictEqual(res.status, 400);
    }
  });
});
