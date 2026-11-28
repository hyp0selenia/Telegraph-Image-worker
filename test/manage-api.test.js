const assert = require('assert');
const { createMockKV, makeContext, muteConsole } = require('./helpers');

const baseMetadata = {
  TimeStamp: 1710000000000,
  ListType: 'None',
  Label: 'None',
  liked: false,
  fileName: 'cat.png',
  fileSize: 123,
};

describe('manage API functions', function () {
  let restoreConsole;

  beforeEach(function () {
    restoreConsole = muteConsole();
  });

  afterEach(function () {
    restoreConsole();
  });

  it('marks a record as blocked while preserving other metadata', async function () {
    const { onRequest } = await import('../src/api/manage/block/[id].js');
    const img_url = createMockKV({ 'cat.png': baseMetadata });

    const res = await onRequest(makeContext({
      env: { img_url },
      params: { id: 'cat.png' },
    }));

    assert.strictEqual(res.status, 200);
    const metadata = JSON.parse(await res.text());
    assert.strictEqual(metadata.ListType, 'Block');
    assert.strictEqual(metadata.fileName, 'cat.png');
    assert.deepStrictEqual(img_url.snapshot('cat.png').metadata, metadata);
  });

  it('marks a record as whitelisted while preserving other metadata', async function () {
    const { onRequest } = await import('../src/api/manage/white/[id].js');
    const img_url = createMockKV({ 'cat.png': baseMetadata });

    const res = await onRequest(makeContext({
      env: { img_url },
      params: { id: 'cat.png' },
    }));

    assert.strictEqual(res.status, 200);
    const metadata = JSON.parse(await res.text());
    assert.strictEqual(metadata.ListType, 'White');
    assert.strictEqual(metadata.fileSize, 123);
    assert.deepStrictEqual(img_url.snapshot('cat.png').metadata, metadata);
  });

  it('deletes a KV record and returns the deleted id', async function () {
    const { onRequest } = await import('../src/api/manage/delete/[id].js');
    const img_url = createMockKV({ 'cat.png': baseMetadata });

    const res = await onRequest(makeContext({
      env: { img_url },
      params: { id: 'cat.png' },
    }));

    assert.strictEqual(res.status, 200);
    assert.strictEqual(await res.text(), '"cat.png"');
    assert.deepStrictEqual(img_url.operations.delete, ['cat.png']);
    assert.strictEqual(img_url.snapshot('cat.png'), undefined);
  });

  it('removes the short link mapping when deleting a record', async function () {
    const { onRequest } = await import('../src/api/manage/delete/[id].js');
    const img_url = createMockKV({
      'cat.png': { ...baseMetadata, shortId: 'AbC123' },
      'short:AbC123': { value: 'cat.png', metadata: { target: 'cat.png' } },
    });

    const res = await onRequest(makeContext({
      env: { img_url },
      params: { id: 'cat.png' },
    }));

    assert.strictEqual(res.status, 200);
    assert.strictEqual(img_url.snapshot('cat.png'), undefined);
    assert.strictEqual(img_url.snapshot('short:AbC123'), undefined);
  });

  it('hides internal bookkeeping keys from list results', async function () {
    const { onRequest } = await import('../src/api/manage/list.js');
    const img_url = createMockKV({
      'cat.png': baseMetadata,
      'r2-1234abcd.png': baseMetadata,
      'short:AbC123': { value: 'cat.png', metadata: { target: 'cat.png' } },
      'moderation:live-models': { value: '[]', metadata: null },
    });

    const res = await onRequest(makeContext({
      request: new Request('https://example.com/api/manage/list'),
      env: { img_url },
    }));

    assert.strictEqual(res.status, 200);
    const data = JSON.parse(await res.text());
    assert.deepStrictEqual(data.keys.map(key => key.name), ['cat.png', 'r2-1234abcd.png']);
  });

  it('toggles the liked flag on an existing record', async function () {
    const { onRequest } = await import('../src/api/manage/toggleLike/[id].js');
    const img_url = createMockKV({ 'cat.png': baseMetadata });

    const res = await onRequest(makeContext({
      env: { img_url },
      params: { id: 'cat.png' },
    }));

    assert.strictEqual(res.status, 200);
    assert.deepStrictEqual(JSON.parse(await res.text()), {
      success: true,
      liked: true,
    });
    assert.strictEqual(img_url.snapshot('cat.png').metadata.liked, true);
  });

  it('updates the display filename from the newName query parameter', async function () {
    const { onRequest } = await import('../src/api/manage/editName/[id].js');
    const img_url = createMockKV({ 'cat.png': baseMetadata });

    const res = await onRequest(makeContext({
      request: new Request('https://example.com/api/manage/editName/cat.png?newName=kitten.png'),
      env: { img_url },
      params: { id: 'cat.png' },
    }));

    assert.strictEqual(res.status, 200);
    assert.deepStrictEqual(JSON.parse(await res.text()), {
      success: true,
      fileName: 'kitten.png',
    });
    assert.strictEqual(img_url.snapshot('cat.png').metadata.fileName, 'kitten.png');
  });

  it('returns 404 when toggling liked on a missing record', async function () {
    const { onRequest } = await import('../src/api/manage/toggleLike/[id].js');
    const img_url = createMockKV();

    const res = await onRequest(makeContext({
      env: { img_url },
      params: { id: 'missing.png' },
    }));

    assert.strictEqual(res.status, 404);
    assert.strictEqual(await res.text(), 'Image metadata not found for ID: missing.png');
  });

  it('reports whether dashboard basic auth is configured', async function () {
    const { onRequest } = await import('../src/api/manage/check.js');

    const disabled = await onRequest(makeContext({ env: {} }));
    assert.strictEqual(disabled.status, 200);
    assert.strictEqual(await disabled.text(), 'Not using basic auth.');

    const enabled = await onRequest(makeContext({ env: { BASIC_USER: 'admin' } }));
    assert.strictEqual(enabled.status, 200);
    assert.strictEqual(await enabled.text(), 'true');
  });
});

describe('Worker manage API authentication', function () {
  async function requestManage(path, env, headers) {
    const { default: worker } = await import('../src/worker.js');
    return worker.fetch(new Request('https://example.com/api/manage/' + path, { headers }), env);
  }

  it('reports an unauthenticated browser session without challenging the background request', async function () {
    const env = { img_url: createMockKV(), BASIC_USER: 'admin', BASIC_PASS: 'secret' };
    const res = await requestManage('check?session=1', env);

    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.headers.get('WWW-Authenticate'), null);
    assert.strictEqual(res.headers.get('Cache-Control'), 'no-store');
    assert.deepStrictEqual(await res.json(), { status: 'login-required', requiresAuth: true });
    assert.strictEqual(env.img_url.operations.list.length, 0);
  });

  it('reports the browser session for valid credentials and for a dashboard without basic auth', async function () {
    const img_url = createMockKV();
    const env = { img_url, BASIC_USER: 'admin', BASIC_PASS: 'secret' };
    const headers = { Authorization: 'Basic ' + btoa('admin:secret') };
    const authenticated = await requestManage('check?session=1', env, headers);
    assert.deepStrictEqual(await authenticated.json(), { status: 'ready', requiresAuth: true });

    const open = await requestManage('check?session=1', { img_url });
    assert.deepStrictEqual(await open.json(), { status: 'ready', requiresAuth: false });

    const disabled = await requestManage('check?session=1', {});
    assert.strictEqual((await disabled.json()).status, 'disabled');
  });

  it('challenges again when the browser sends invalid credentials to the login page', async function () {
    const env = { img_url: createMockKV(), BASIC_USER: 'admin', BASIC_PASS: 'secret' };
    for (const authorization of ['Basic ' + btoa('admin:wrong'), 'Basic invalid!']) {
      const res = await requestManage('login?next=/admin', env, { Authorization: authorization });
      assert.strictEqual(res.status, 401);
      assert.match(res.headers.get('WWW-Authenticate'), /^Basic /);
      assert.strictEqual(res.headers.get('Cache-Control'), 'no-store');
    }
  });

  it('returns to the selected dashboard after login and ignores other redirect targets', async function () {
    const env = { img_url: createMockKV(), BASIC_USER: 'admin', BASIC_PASS: 'secret' };
    const headers = { Authorization: 'Basic ' + btoa('admin:secret') };
    const grid = await requestManage('login?next=/admin-imgtc', env, headers);
    assert.strictEqual(grid.status, 302);
    assert.strictEqual(grid.headers.get('Location'), 'https://example.com/admin-imgtc');
    assert.strictEqual(grid.headers.get('Cache-Control'), 'no-store');

    const foreign = await requestManage('login?next=https://other.example/admin', env, headers);
    assert.strictEqual(foreign.headers.get('Location'), 'https://example.com/admin');
  });

  it('challenges dashboard requests when configured credentials are absent', async function () {
    const env = { img_url: createMockKV(), BASIC_USER: 'admin', BASIC_PASS: 'secret' };
    const res = await requestManage('list', env);

    assert.strictEqual(res.status, 401);
    assert.strictEqual(res.headers.get('WWW-Authenticate'), 'Basic realm="my scope", charset="UTF-8"');
    assert.strictEqual(env.img_url.operations.list.length, 0);
  });

  it('routes a dashboard request with valid credentials', async function () {
    const env = { img_url: createMockKV(), BASIC_USER: 'admin', BASIC_PASS: 'secret' };
    const headers = { Authorization: 'Basic ' + btoa('admin:secret') };
    const res = await requestManage('list', env, headers);

    assert.strictEqual(res.status, 200);
    assert.deepStrictEqual((await res.json()).keys, []);
    assert.strictEqual(env.img_url.operations.list.length, 1);
  });

  it('returns the dashboard disabled message when KV is not bound', async function () {
    const res = await requestManage('list', { BASIC_USER: 'admin', BASIC_PASS: 'secret' });

    assert.strictEqual(res.status, 200);
    assert.strictEqual(await res.text(), 'Dashboard is disabled. Please bind a KV namespace to use this feature.');
  });

  it('authenticates before a dynamic route receives the decoded file ID', async function () {
    const id = 'existing image.png';
    const env = { img_url: createMockKV({ [id]: baseMetadata }), BASIC_USER: 'admin', BASIC_PASS: 'secret' };

    const anonymous = await requestManage('block/existing%20image.png', env);
    assert.strictEqual(anonymous.status, 401);
    assert.strictEqual(env.img_url.snapshot(id).metadata.ListType, 'None');

    const headers = { Authorization: 'Basic ' + btoa('admin:secret') };
    const res = await requestManage('block/existing%20image.png', env, headers);
    assert.strictEqual(res.status, 200);
    assert.strictEqual(env.img_url.snapshot(id).metadata.ListType, 'Block');
  });
});
