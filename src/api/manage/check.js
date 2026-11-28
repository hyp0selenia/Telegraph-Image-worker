import { isEmptyBinding, jsonResponse, textResponse } from "../../utils/http.js";

import { hasAdminSession } from '../../utils/admin-session.js';

export async function getAdminSession({ request, env }) {
    const requiresAuth = !isEmptyBinding(env.BASIC_USER);
    let status = 'ready';

    if (isEmptyBinding(env.img_url)) {
        status = 'disabled';
    } else if (requiresAuth && !await hasAdminSession(request, env)) {
        status = 'login-required';
    }

    return jsonResponse({ status, requiresAuth }, {
        headers: { 'Cache-Control': 'no-store' },
    });
}

export async function onRequest(context) {
    if (isEmptyBinding(context.env.BASIC_USER)) {
        return textResponse('Not using basic auth.', { status: 200 });
    }

    return textResponse('true', { status: 200 });
}
