import { dashboardDisabledResponse } from '../../utils/auth.js';
import { isEmptyBinding } from '../../utils/http.js';
import { isSameOrigin, startAdminSession } from '../../utils/admin-session.js';

const adminPages = new Set(['/admin', '/admin-imgtc', '/admin-waterfall']);

function returnPath(url) {
    const next = url.searchParams.get('next');
    return adminPages.has(next) ? next : '/admin';
}

function redirect(url, status, sessionCookie) {
    const headers = {
        Location: new URL(returnPath(url), url).href,
        'Cache-Control': 'no-store',
    };
    if (sessionCookie) headers['Set-Cookie'] = sessionCookie;
    return new Response(null, { status, headers });
}

export async function onRequest({ request }) {
    return redirect(new URL(request.url), 302);
}

export async function handleAdminLogin({ request, env }) {
    const url = new URL(request.url);
    if (isEmptyBinding(env.img_url)) return dashboardDisabledResponse();

    if (request.method === 'GET') {
        return isEmptyBinding(env.BASIC_USER) ? redirect(url, 302) : loginPage(url);
    }

    if (request.method !== 'POST') {
        return new Response('Method Not Allowed', { status: 405, headers: { Allow: 'GET, POST' } });
    }

    if (!isSameOrigin(request)) return new Response('Forbidden', { status: 403 });
    if (isEmptyBinding(env.BASIC_USER)) return redirect(url, 303);
    if (isEmptyBinding(env.BASIC_PASS)) return loginPage(url, '请配置后台密码 BASIC_PASS。', 503);

    const contentType = request.headers.get('Content-Type') || '';
    if (!contentType.startsWith('application/x-www-form-urlencoded')) {
        return new Response('Unsupported Media Type', { status: 415 });
    }

    const data = await request.formData();
    const username = data.get('username');
    const password = data.get('password');
    if (username !== env.BASIC_USER || password !== env.BASIC_PASS) {
        return loginPage(url, '账号或密码错误。', 401);
    }

    return redirect(url, 303, await startAdminSession(env));
}

function loginPage(url, error = '', status = 200) {
    const target = encodeURIComponent(returnPath(url));
    return new Response(`<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>后台登录</title>
  <style>
    body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: #f4f6fa; color: #253044; font: 16px system-ui, sans-serif; }
    main { width: min(22rem, calc(100% - 4rem)); box-sizing: border-box; padding: 2rem; background: white; border-radius: 12px; box-shadow: 0 6px 24px #25304418; }
    h1 { margin: 0 0 1.5rem; font-size: 1.4rem; }
    label, input, button { display: block; width: 100%; box-sizing: border-box; }
    label { margin: 1rem 0 .4rem; }
    input { padding: .65rem; border: 1px solid #aab3c0; border-radius: 6px; font: inherit; }
    button { margin-top: 1.25rem; padding: .65rem; border: 0; border-radius: 6px; background: #1765c2; color: white; font: inherit; cursor: pointer; }
    p { color: #a61b1b; }
  </style>
</head>
<body>
<main>
  <h1>后台登录</h1>
  <form method="post" action="/api/manage/login?session=1&amp;next=${target}">
    <label for="username">账号</label>
    <input id="username" name="username" autocomplete="username" required>
    <label for="password">密码</label>
    <input id="password" name="password" type="password" autocomplete="current-password" required>
    ${error ? `<p role="alert">${error}</p>` : ''}
    <button type="submit">登录</button>
  </form>
</main>
</body>
</html>`, {
        status,
        headers: {
            'Content-Type': 'text/html; charset=UTF-8',
            'Cache-Control': 'no-store',
            'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
        },
    });
}
