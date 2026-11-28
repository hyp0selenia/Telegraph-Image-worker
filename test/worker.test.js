const assert = require('assert');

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
