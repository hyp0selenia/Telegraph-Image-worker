// Keep the browser's Basic Auth challenge on a page navigation under /api/manage/.
function openAdminLogin(returnPath) {
  window.location.replace('/api/manage/login?next=' + encodeURIComponent(returnPath));
}

async function checkAdminSession(returnPath) {
  const response = await fetch('/api/manage/check?session=1', {
    credentials: 'same-origin',
    cache: 'no-store',
  });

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
  const response = await fetch(url, { credentials: 'same-origin', cache: 'no-store' });
  if (response.status === 401) {
    openAdminLogin(returnPath);
    return null;
  }
  if (!response.ok) {
    throw new Error(`无法读取图片列表（HTTP ${response.status}）`);
  }
  return response.json();
}
