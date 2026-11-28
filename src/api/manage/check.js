import { isEmptyBinding, jsonResponse, textResponse } from "../../utils/http.js";

import { authenticateManageRequest } from '../../utils/auth.js';

// Report the session without starting a Basic Auth challenge in a background fetch.
export function getAdminSession({ request, env }) {
    const authResponse = authenticateManageRequest(request, env);
    let status = 'ready';
    if (authResponse) {
        status = authResponse.ok ? 'disabled' : 'login-required';
    }
    return jsonResponse({ status, requiresAuth: !isEmptyBinding(env.BASIC_USER) }, {
        headers: { 'Cache-Control': 'no-store' },
    });
}

export async function onRequest(context) {
    if (isEmptyBinding(context.env.BASIC_USER)) {
        return textResponse('Not using basic auth.', { status: 200 });
    }

    return textResponse('true', { status: 200 });
}
