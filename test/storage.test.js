const assert = require('assert');
const { createMockKV, installFetchMock, makeContext, muteConsole } = require('./helpers');

function createMockR2() {
  const store = new Map();
  const operations = { put: [], get: [] };

  return {
    store,
    operations,
    async put(key, value, options = {}) {
      operations.put.push({ key, options });
      store.set(key, { value, options });
    },
    async get(key) {
      operations.get.push(key);
      const entry = store.get(key);
      if (!entry) return null;
      return {
        body: entry.value,
        httpEtag: '"mock-etag"',
        writeHttpMetadata(headers) {
          const contentType = entry.options?.httpMetadata?.contentType;
          if (contentType) headers.set('Content-Type', contentType);
        },
      };
    },
  };
}

describe('storage providers', function () {
  let restoreConsole;
  let fetchMock;

  beforeEach(function () {
    restoreConsole = muteConsole();
  });

  afterEach(function () {
    if (fetchMock) {
      fetchMock.restore();
      fetchMock = null;
    }
    restoreConsole();
  });

  describe('provider selection', function () {
    it('defaults to the telegram provider', async function () {
      const { getUploadProvider } = await import('../src/storage/index.js');
      assert.strictEqual(getUploadProvider({}).key, 'telegram');
    });

    it('selects r2 when STORAGE_PROVIDER=r2', async function () {
      const { getUploadProvider } = await import('../src/storage/index.js');
      assert.strictEqual(getUploadProvider({ STORAGE_PROVIDER: 'r2' }).key, 'r2');
    });

    it('throws on an unknown STORAGE_PROVIDER', async function () {
      const { getUploadProvider } = await import('../src/storage/index.js');
      assert.throws(() => getUploadProvider({ STORAGE_PROVIDER: 's3' }), /Unknown STORAGE_PROVIDER: s3/);
    });

    it('routes r2-prefixed ids to the r2 provider and everything else to telegram', async function () {
      const { getServingProvider } = await import('../src/storage/index.js');
      assert.strictEqual(getServingProvider('r2-0123456789abcdef.png').key, 'r2');
      assert.strictEqual(getServingProvider('cat.png').key, 'telegram');
      assert.strictEqual(getServingProvider('AgACAgEAAxkDAAMDZt1Gzs4W8dQPWiQJxO5YSH5X.png').key, 'telegram');
    });
  });

  describe('r2 uploads', function () {
    it('stores the file in the bucket and tags metadata with the provider', async function () {
      const { onRequestPost } = await import('../src/upload.js');
      const img_url = createMockKV();
      const img_r2 = createMockR2();

      const formData = new FormData();
      formData.append('file', new File(['image-bytes'], 'cat.png', { type: 'image/png' }));

      const res = await onRequestPost(makeContext({
        request: new Request('https://example.com/upload', { method: 'POST', body: formData }),
        env: {
          STORAGE_PROVIDER: 'r2',
          img_url,
          img_r2,
        },
      }));

      assert.strictEqual(res.status, 200);
      const [entry] = JSON.parse(await res.text());
      const match = entry.src.match(/^\/file\/(r2-[0-9a-f]{32}\.png)$/);
      assert.ok(match, `expected an r2-prefixed id, got ${entry.src}`);

      const longId = match[1];
      assert.strictEqual(img_r2.operations.put.length, 1);
      assert.strictEqual(img_r2.operations.put[0].key, longId);
      assert.strictEqual(img_r2.operations.put[0].options.httpMetadata.contentType, 'image/png');

      const stored = img_url.snapshot(longId);
      assert.strictEqual(stored.metadata.provider, 'r2');
      assert.strictEqual(stored.metadata.fileName, 'cat.png');
    });

    it('fails clearly when the r2 binding is missing', async function () {
      const { onRequestPost } = await import('../src/upload.js');

      const formData = new FormData();
      formData.append('file', new File(['image-bytes'], 'cat.png', { type: 'image/png' }));

      const res = await onRequestPost(makeContext({
        request: new Request('https://example.com/upload', { method: 'POST', body: formData }),
        env: {
          STORAGE_PROVIDER: 'r2',
        },
      }));

      assert.strictEqual(res.status, 500);
      assert.deepStrictEqual(JSON.parse(await res.text()), {
        error: 'Missing required R2 bucket binding: img_r2',
      });
    });

    it('does not require Telegram configuration when uploading to r2', async function () {
      const { onRequestPost } = await import('../src/upload.js');
      const img_r2 = createMockR2();

      const formData = new FormData();
      formData.append('file', new File(['hello'], 'notes.txt', { type: 'text/plain' }));

      const res = await onRequestPost(makeContext({
        request: new Request('https://example.com/upload', { method: 'POST', body: formData }),
        env: {
          STORAGE_PROVIDER: 'r2',
          img_r2,
        },
      }));

      assert.strictEqual(res.status, 200);
    });
  });

  describe('r2 serving', function () {
    it('serves R2 files after switching to Telegram without KV or an upstream fetch', async function () {
      const { onRequest } = await import('../src/file/[id].js');
      const img_r2 = createMockR2();
      await img_r2.put('r2-0123456789abcdef0123456789abcdef.png', 'r2-image-bytes', {
        httpMetadata: { contentType: 'image/png' },
      });

      fetchMock = installFetchMock(async () => {
        throw new Error('r2 serving must not fetch external URLs');
      });

      const res = await onRequest(makeContext({
        request: new Request('https://example.com/file/r2-0123456789abcdef0123456789abcdef.png'),
        env: { img_r2, STORAGE_PROVIDER: 'telegram' },
        params: { id: 'r2-0123456789abcdef0123456789abcdef.png' },
      }));

      assert.strictEqual(res.status, 200);
      assert.strictEqual(res.headers.get('Content-Type'), 'image/png');
      assert.strictEqual(await res.text(), 'r2-image-bytes');
      assert.strictEqual(fetchMock.calls.length, 0);
    });

    it('returns inline PDF byte ranges with the full object size', async function () {
      const { onRequest } = await import('../src/file/[id].js');
      const id = 'r2-0123456789abcdef0123456789abcdef.pdf';
      const rangeOptions = [];
      const metadata = {
        size: 10,
        etag: 'mock-etag',
        writeHttpMetadata(headers) {
          headers.set('Content-Type', 'application/octet-stream');
          headers.set('Content-Disposition', 'attachment');
        },
      };
      const img_r2 = {
        async head() { return metadata; },
        async get(_id, options) {
          rangeOptions.push(options);
          return { ...metadata, body: '2345' };
        },
      };
      async function fetchRange(range) {
        return onRequest(makeContext({
          request: new Request(`https://example.com/file/${id}`, { headers: { Range: range } }),
          env: { img_r2 },
          params: { id },
        }));
      }

      const response = await fetchRange('bytes=2-5');
      assert.strictEqual(response.status, 206);
      assert.strictEqual(response.headers.get('Content-Range'), 'bytes 2-5/10');
      assert.strictEqual(response.headers.get('Content-Length'), '4');
      assert.strictEqual(response.headers.get('Content-Type'), 'application/pdf');
      assert.strictEqual(response.headers.get('Content-Disposition'), `inline; filename="${id}"`);
      assert.strictEqual(await response.text(), '2345');
      assert.deepStrictEqual(rangeOptions, [{
        range: { offset: 2, length: 4 },
        onlyIf: { etagMatches: 'mock-etag' },
      }]);

      const invalid = await fetchRange('bytes=10-');
      assert.strictEqual(invalid.status, 416);
      assert.strictEqual(invalid.headers.get('Content-Range'), 'bytes */10');
    });

    it('returns 404 for missing r2 objects', async function () {
      const { onRequest } = await import('../src/file/[id].js');
      const img_r2 = createMockR2();

      const res = await onRequest(makeContext({
        request: new Request('https://example.com/file/r2-ffffffffffffffffffffffffffffffff.png'),
        env: { img_r2 },
        params: { id: 'r2-ffffffffffffffffffffffffffffffff.png' },
      }));

      assert.strictEqual(res.status, 404);
    });
  });
});
