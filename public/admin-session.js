function openAdminLogin(returnPath) {
  window.location.replace('/api/manage/login?session=1&next=' + encodeURIComponent(returnPath));
}

function adminFetch(path, options = {}) {
  const url = new URL(path, window.location.origin);
  if (url.origin !== window.location.origin || !url.pathname.startsWith('/api/manage/')) {
    throw new Error('无效的后台接口地址。');
  }

  const headers = new Headers(options.headers);
  headers.set('X-Admin-Session', '1');
  return fetch(url, { ...options, headers, credentials: 'same-origin', cache: 'no-store' });
}

function adminPreviewUrl(id) {
  return '/api/manage/preview/' + encodeURIComponent(id);
}

async function logoutAdmin() {
  const response = await adminFetch('/api/manage/logout', { method: 'POST' });
  if (!response.ok) {
    throw new Error('退出登录失败（HTTP ' + response.status + '）');
  }
  window.location.replace('/');
}

window.addEventListener('pageshow', function (event) {
  if (event.persisted) window.location.reload();
});

async function checkAdminSession(returnPath) {
  const response = await adminFetch('/api/manage/check?session=1');

  if (!response.ok) {
    throw new Error(`无法检查后台登录状态（HTTP ${response.status}）`);
  }

  const session = await response.json();
  if (session.status === 'login-required') {
    openAdminLogin(returnPath);
    return null;
  }
  if (session.status === 'disabled') {
    throw new Error('后台管理未启用，请检查 img_url KV 绑定。');
  }
  return session;
}

async function fetchAdminList(url, returnPath) {
  const response = await adminFetch(url);
  if (response.status === 401) {
    openAdminLogin(returnPath);
    return null;
  }
  if (!response.ok) {
    throw new Error(`无法读取图片列表（HTTP ${response.status}）`);
  }
  return response.json();
}
