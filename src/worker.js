import { onRequestGet as getConfig } from './api/config.js';
import { onRequestGet as getTelemetryScript } from './api/telemetry.js';
import { onRequest as getWallpaper } from './api/bing/wallpaper/index.js';
import { onRequest as blockFile } from './api/manage/block/[id].js';
import { getAdminSession, onRequest as checkLogin } from './api/manage/check.js';
import { onRequest as deleteFile } from './api/manage/delete/[id].js';
import { onRequest as editFileName } from './api/manage/editName/[id].js';
import { onRequest as listFiles } from './api/manage/list.js';
import { handleAdminLogin, onRequest as login } from './api/manage/login.js';
import { onRequest as logout } from './api/manage/logout.js';
import { onRequest as toggleLike } from './api/manage/toggleLike/[id].js';
import { onRequest as whitelistFile } from './api/manage/white/[id].js';
import { onRequest as serveFile } from './file/[id].js';
import { onRequestPost as uploadFile } from './upload.js';
import { authenticateAdminSession } from './utils/admin-session.js';
import { authenticateManageRequest, basicAuthChallengeResponse } from './utils/auth.js';

const manageRoutes = new Map([
    ['/api/manage/check', checkLogin],
    ['/api/manage/list', listFiles],
    ['/api/manage/login', login],
    ['/api/manage/logout', logout],
]);

const manageFileRoutes = new Map([
    ['block', blockFile],
    ['delete', deleteFile],
    ['editName', editFileName],
    ['toggleLike', toggleLike],
    ['white', whitelistFile],
]);

export default {
    async fetch(request, env) {
        const url = new URL(request.url);
        const pathname = url.pathname.replace(/\/$/, '');
        const input = { request, env };

        try {
            if (pathname === '/upload') {
                return request.method === 'POST' ? await uploadFile(input) : methodNotAllowed('POST');
            }

            if (pathname === '/api/config') {
                return request.method === 'GET' ? await getConfig(input) : methodNotAllowed('GET');
            }

            if (pathname === '/api/telemetry.js') {
                return request.method === 'GET' ? getTelemetryScript(input) : methodNotAllowed('GET');
            }

            if (pathname === '/api/bing/wallpaper') {
                return await getWallpaper();
            }

            const manageMatch = pathname.match(/^\/api\/manage\/([^/]+)\/([^/]+)$/);
            if (manageMatch?.[1] === 'preview') {
                return await previewFile(input, manageMatch[2]);
            }
            const manageHandler = manageMatch ? manageFileRoutes.get(manageMatch[1]) : manageRoutes.get(pathname);
            if (manageHandler) {
                if (manageHandler === logout) return await logout(input);

                const sessionMode = url.searchParams.get('session') === '1';
                if (manageHandler === login && (sessionMode || request.headers.get('Sec-Fetch-Mode') === 'navigate')) {
                    return await handleAdminLogin(input);
                }
                if (manageHandler === checkLogin && request.method === 'GET' && sessionMode) {
                    return await getAdminSession(input);
                }

                const browserRequest = request.headers.get('X-Admin-Session') === '1';
                const authResponse = browserRequest
                    ? await authenticateAdminSession(request, env)
                    : authenticateManageRequest(request, env);
                if (authResponse) {
                    if (manageHandler === login && (authResponse.status === 400 || authResponse.status === 401)) {
                        return basicAuthChallengeResponse();
                    }
                    return authResponse;
                }

                const response = manageMatch
                    ? await callWithId(manageHandler, input, manageMatch[2])
                    : await manageHandler(input);

                if (browserRequest) response.headers.set('Cache-Control', 'no-store');
                return response;
            }

            const fileMatch = pathname.match(/^\/file\/([^/]+)$/);
            if (fileMatch) {
                return await callWithId(serveFile, input, fileMatch[1]);
            }

            return await env.ASSETS.fetch(request);
        } catch (error) {
            console.error('Worker request failed', request.method, error);
            return new Response('Internal Server Error', { status: 500 });
        }
    },
};

async function previewFile({ request, env }, encodedId) {
    if (request.method !== 'GET' && request.method !== 'HEAD') return methodNotAllowed('GET, HEAD');

    const authenticate = request.headers.has('Authorization') ? authenticateManageRequest : authenticateAdminSession;
    const authResponse = await authenticate(request, env);
    if (authResponse) return authResponse;

    // Preserve media range reads without passing admin credentials upstream.
    const headers = new Headers();
    for (const name of ['Range', 'If-Range']) {
        if (request.headers.has(name)) headers.set(name, request.headers.get(name));
    }
    const previewRequest = new Request(request.url, { method: request.method, headers });
    const response = await callWithId(serveFile, { request: previewRequest, env, adminPreview: true }, encodedId);
    const responseHeaders = new Headers(response.headers);
    responseHeaders.set('Cache-Control', 'private, no-store');
    return new Response(response.body, { status: response.status, headers: responseHeaders });
}

function callWithId(handler, input, encodedId) {
    let id;
    try {
        id = decodeURIComponent(encodedId);
    } catch {
        return new Response('Invalid file ID', { status: 400 });
    }

    if (/[\/\\\u0000-\u001F\u007F]/.test(id)) {
        return new Response('Invalid file ID', { status: 400 });
    }

    return handler({ ...input, params: { id } });
}

function methodNotAllowed(method) {
    return new Response('Method Not Allowed', {
        status: 405,
        headers: { Allow: method },
    });
}
