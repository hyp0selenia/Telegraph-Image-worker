const assert = require('assert');
const { createMockKV, installFetchMock, makeContext, muteConsole } = require('./helpers');

const baseMetadata = {
  TimeStamp: 1710000000000,
  ListType: 'None',
  Label: 'None',
  liked: false,
  fileName: 'cat.png',
  fileSize: 123,
};

function createMockAI(answer) {
  const calls = [];
  return {
    calls,
    async run(model, input) {
      calls.push({ model, input });
      return { description: answer };
    },
  };
}

describe('moderation providers', function () {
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
    it('selects none when nothing is configured', async function () {
      const { getModerationProvider } = await import('../src/moderation/index.js');
      assert.strictEqual(getModerationProvider({}).key, 'none');
    });

    it('ignores the retired moderation service key', async function () {
      const { getModerationProvider } = await import('../src/moderation/index.js');
      assert.strictEqual(getModerationProvider({ ModerateContentApiKey: 'key' }).key, 'none');
    });

    it('auto-selects cloudflare-ai when an AI binding is present', async function () {
      const { getModerationProvider } = await import('../src/moderation/index.js');
      assert.strictEqual(getModerationProvider({ AI: {} }).key, 'cloudflare-ai');
    });

    it('lets MODERATION_PROVIDER override auto-detection', async function () {
      const { getModerationProvider } = await import('../src/moderation/index.js');
      const env = { AI: {}, MODERATION_PROVIDER: 'none' };
      assert.strictEqual(getModerationProvider(env).key, 'none');
    });

    it('falls back to none on an unknown MODERATION_PROVIDER', async function () {
      const { getModerationProvider } = await import('../src/moderation/index.js');
      assert.strictEqual(getModerationProvider({ MODERATION_PROVIDER: 'acme' }).key, 'none');
    });
  });

  describe('cloudflare-ai provider via the file proxy', function () {
    it('labels clean images as everyone and serves them', async function () {
      const { onRequest } = await import('../src/file/[id].js');
      const img_url = createMockKV({ 'cat.png': baseMetadata });
      const AI = createMockAI('no');

      fetchMock = installFetchMock(async () => new Response('image-body', {
        status: 200,
        headers: { 'Content-Type': 'image/png' },
      }));

      const res = await onRequest(makeContext({
        request: new Request('https://example.com/file/cat.png'),
        env: { img_url, AI },
        params: { id: 'cat.png' },
      }));

      assert.strictEqual(res.status, 200);
      assert.strictEqual(await res.text(), 'image-body');
      assert.strictEqual(AI.calls.length, 1);
      assert.ok(Array.isArray(AI.calls[0].input.image));
      assert.strictEqual(img_url.snapshot('cat.png').metadata.Label, 'everyone');
    });

    it('labels flagged images as adult and redirects to the block page', async function () {
      const { onRequest } = await import('../src/file/[id].js');
      const img_url = createMockKV({ 'cat.png': baseMetadata });
      const AI = createMockAI('Yes, this image contains explicit content.');

      fetchMock = installFetchMock(async () => new Response('image-body', {
        status: 200,
        headers: { 'Content-Type': 'image/png' },
      }));

      const res = await onRequest(makeContext({
        request: new Request('https://example.com/file/cat.png'),
        env: { img_url, AI },
        params: { id: 'cat.png' },
      }));

      assert.strictEqual(res.status, 302);
      assert.strictEqual(res.headers.get('Location'), 'https://example.com/block-img.html');
      assert.strictEqual(img_url.snapshot('cat.png').metadata.Label, 'adult');
    });

    it('moderates an entire ranged image once and preserves partial delivery', async function () {
      const { onRequest } = await import('../src/file/[id].js');
      const img_url = createMockKV({ 'cat.png': baseMetadata });
      const AI = createMockAI('no');
      const rangeHeaders = [];

      fetchMock = installFetchMock(async (_input, init) => {
        const range = new Headers(init?.headers).get('Range');
        rangeHeaders.push(range);
        return new Response(range ? 'image' : 'image-body', {
          status: range ? 206 : 200,
          headers: { 'Content-Type': 'image/png' },
        });
      });

      async function requestRange() {
        return onRequest(makeContext({
          request: new Request('https://example.com/file/cat.png', { headers: { Range: 'bytes=0-4' } }),
          env: { img_url, AI },
          params: { id: 'cat.png' },
        }));
      }

      for (let index = 0; index < 2; index++) {
        const response = await requestRange();
        assert.strictEqual(response.status, 206);
        assert.strictEqual(await response.text(), 'image');
      }
      assert.deepStrictEqual(rangeHeaders, ['bytes=0-4', null, 'bytes=0-4']);
      assert.strictEqual(AI.calls.length, 1);
      assert.strictEqual(Buffer.from(AI.calls[0].input.image).toString(), 'image-body');
    });

    it('leaves the label pending when Workers AI cannot determine a verdict', async function () {
      const { onRequest } = await import('../src/file/[id].js');
      const img_url = createMockKV({ 'cat.png': baseMetadata });
      const AI = createMockAI('I cannot determine whether the image is explicit.');

      fetchMock = installFetchMock(async () => new Response('image-body', {
        headers: { 'Content-Type': 'image/png' },
      }));

      const response = await onRequest(makeContext({
        request: new Request('https://example.com/file/cat.png'),
        env: { img_url, AI },
        params: { id: 'cat.png' },
      }));

      assert.strictEqual(response.status, 200);
      assert.strictEqual(await response.text(), 'image-body');
      assert.strictEqual(img_url.snapshot('cat.png').metadata.Label, 'None');
    });

    it('uses the current llama vision model by default', async function () {
      const { onRequest } = await import('../src/file/[id].js');
      const img_url = createMockKV({ 'cat.png': baseMetadata });
      const AI = createMockAI('no');

      fetchMock = installFetchMock(async () => new Response('image-body', {
        status: 200,
        headers: { 'Content-Type': 'image/png' },
      }));

      await onRequest(makeContext({
        request: new Request('https://example.com/file/cat.png'),
        env: { img_url, AI },
        params: { id: 'cat.png' },
      }));

      assert.strictEqual(AI.calls[0].model, '@cf/meta/llama-3.2-11b-vision-instruct');
    });

    it('falls back to the next model when the preferred one is unavailable', async function () {
      const { onRequest } = await import('../src/file/[id].js');
      const img_url = createMockKV({ 'cat.png': baseMetadata });
      const calls = [];
      const AI = {
        calls,
        async run(model, input) {
          calls.push({ model, input });
          if (calls.length === 1) {
            throw new Error('No such model');
          }
          return { answer: 'no' };
        },
      };

      fetchMock = installFetchMock(async () => new Response('image-body', {
        status: 200,
        headers: { 'Content-Type': 'image/png' },
      }));

      const res = await onRequest(makeContext({
        request: new Request('https://example.com/file/cat.png'),
        env: { img_url, AI },
        params: { id: 'cat.png' },
      }));

      assert.strictEqual(res.status, 200);
      assert.strictEqual(calls.length, 2);
      assert.strictEqual(calls[0].model, '@cf/meta/llama-3.2-11b-vision-instruct');
      assert.strictEqual(calls[1].model, '@cf/moondream/moondream3.1-9B-A2B');
      assert.strictEqual(calls[1].input.task, 'query');
      assert.strictEqual(calls[1].input.reasoning, false);
      assert.ok(calls[1].input.question.includes('Answer with exactly one word'));
      assert.strictEqual(calls[1].input.image, 'data:image/png;base64,aW1hZ2UtYm9keQ==');
      assert.strictEqual(img_url.snapshot('cat.png').metadata.Label, 'everyone');
    });

    it('honors a custom MODERATION_AI_MODEL', async function () {
      const { onRequest } = await import('../src/file/[id].js');
      const img_url = createMockKV({ 'cat.png': baseMetadata });
      const AI = createMockAI('no');

      fetchMock = installFetchMock(async () => new Response('image-body', {
        status: 200,
        headers: { 'Content-Type': 'image/png' },
      }));

      await onRequest(makeContext({
        request: new Request('https://example.com/file/cat.png'),
        env: { img_url, AI, MODERATION_AI_MODEL: '@cf/custom/model' },
        params: { id: 'cat.png' },
      }));

      assert.strictEqual(AI.calls[0].model, '@cf/custom/model');
    });

    it('skips non-image files', async function () {
      const { onRequest } = await import('../src/file/[id].js');
      const img_url = createMockKV({ 'notes.txt': { ...baseMetadata, fileName: 'notes.txt' } });
      const AI = createMockAI('no');

      fetchMock = installFetchMock(async () => new Response('text-body', {
        status: 200,
        headers: { 'Content-Type': 'text/plain' },
      }));

      const res = await onRequest(makeContext({
        request: new Request('https://example.com/file/notes.txt'),
        env: { img_url, AI },
        params: { id: 'notes.txt' },
      }));

      assert.strictEqual(res.status, 200);
      assert.strictEqual(AI.calls.length, 0);
      assert.strictEqual(img_url.snapshot('notes.txt').metadata.Label, 'None');
    });

    it('fails open when the AI call throws', async function () {
      const { onRequest } = await import('../src/file/[id].js');
      const img_url = createMockKV({ 'cat.png': baseMetadata });
      const AI = {
        async run() {
          throw new Error('AI quota exceeded');
        },
      };

      fetchMock = installFetchMock(async () => new Response('image-body', {
        status: 200,
        headers: { 'Content-Type': 'image/png' },
      }));

      const res = await onRequest(makeContext({
        request: new Request('https://example.com/file/cat.png'),
        env: { img_url, AI },
        params: { id: 'cat.png' },
      }));

      assert.strictEqual(res.status, 200);
      assert.strictEqual(await res.text(), 'image-body');
    });
  });

  describe('shared moderation behavior', function () {
    it('does not re-moderate files that already carry a verdict', async function () {
      const { onRequest } = await import('../src/file/[id].js');
      const img_url = createMockKV({ 'cat.png': { ...baseMetadata, Label: 'everyone' } });
      const AI = createMockAI('no');

      fetchMock = installFetchMock(async () => new Response('image-body', {
        status: 200,
        headers: { 'Content-Type': 'image/png' },
      }));

      const res = await onRequest(makeContext({
        request: new Request('https://example.com/file/cat.png'),
        env: { img_url, AI },
        params: { id: 'cat.png' },
      }));

      assert.strictEqual(res.status, 200);
      assert.strictEqual(AI.calls.length, 0);
      assert.strictEqual(fetchMock.calls.length, 1, 'only the file fetch should happen');
    });

    it('MODERATION_PROVIDER=none disables moderation even with an AI binding', async function () {
      const { onRequest } = await import('../src/file/[id].js');
      const img_url = createMockKV({ 'cat.png': baseMetadata });
      const AI = createMockAI('yes');

      fetchMock = installFetchMock(async () => new Response('image-body', {
        status: 200,
        headers: { 'Content-Type': 'image/png' },
      }));

      const res = await onRequest(makeContext({
        request: new Request('https://example.com/file/cat.png'),
        env: { img_url, AI, MODERATION_PROVIDER: 'none' },
        params: { id: 'cat.png' },
      }));

      assert.strictEqual(res.status, 200);
      assert.strictEqual(AI.calls.length, 0);
    });
  });
});
