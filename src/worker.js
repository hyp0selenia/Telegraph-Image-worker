import { onRequestGet as getConfig } from './api/config.js';
import { onRequest as getWallpaper } from './api/bing/wallpaper/index.js';
import { onRequest as blockFile } from './api/manage/block/[id].js';
import { onRequest as checkLogin } from './api/manage/check.js';
import { onRequest as deleteFile } from './api/manage/delete/[id].js';
import { onRequest as editFileName } from './api/manage/editName/[id].js';
import { onRequest as listFiles } from './api/manage/list.js';
import { onRequest as login } from './api/manage/login.js';
import { onRequest as logout } from './api/manage/logout.js';
import { onRequest as toggleLike } from './api/manage/toggleLike/[id].js';
import { onRequest as whitelistFile } from './api/manage/white/[id].js';
import { onRequest as serveFile } from './file/[id].js';
import { onRequestPost as uploadFile } from './upload.js';
import { authenticateManageRequest } from './utils/auth.js';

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
        const pathname = new URL(request.url).pathname.replace(/\/$/, '');
        const input = { request, env };

        try {
            if (pathname === '/upload') {
                return request.method === 'POST' ? await uploadFile(input) : methodNotAllowed('POST');
            }

            if (pathname === '/api/config') {
                return request.method === 'GET' ? await getConfig(input) : methodNotAllowed('GET');
            }

            if (pathname === '/api/bing/wallpaper') {
                return await getWallpaper();
            }

            const manageMatch = pathname.match(/^\/api\/manage\/([^/]+)\/([^/]+)$/);
            const manageHandler = manageMatch ? manageFileRoutes.get(manageMatch[1]) : manageRoutes.get(pathname);
            if (manageHandler) {
                const authResponse = authenticateManageRequest(request, env);
                if (authResponse) return authResponse;

                return manageMatch
                    ? await callWithId(manageHandler, input, manageMatch[2])
                    : await manageHandler(input);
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
