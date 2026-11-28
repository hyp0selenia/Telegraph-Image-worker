import { endAdminSession, isSameOrigin } from '../../utils/admin-session.js';

export async function onRequest({ request, env }) {
    if (request.method !== 'POST') {
        return new Response('Method Not Allowed', { status: 405, headers: { Allow: 'POST' } });
    }
    if (!isSameOrigin(request)) return new Response('Forbidden', { status: 403 });

    return new Response(null, {
        status: 204,
        headers: {
            'Set-Cookie': await endAdminSession(request, env),
            'Cache-Control': 'no-store',
        },
    });
}
