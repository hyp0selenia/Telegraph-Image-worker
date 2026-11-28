import { dashboardDisabledResponse } from './auth.js';
import { isEmptyBinding } from './http.js';

const COOKIE_NAME = '__Secure-telegraph-admin';
const SESSION_SECONDS = 8 * 60 * 60;
const encoder = new TextEncoder();

function cookie(token, maxAge) {
    return `${COOKIE_NAME}=${token}; Path=/api/manage; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=Strict`;
}

function readToken(request) {
    const header = request.headers.get('Cookie') || '';
    return header.match(/(?:^|;\s*)__Secure-telegraph-admin=([a-f0-9]{64})(?:;|$)/)?.[1];
}

function hex(bytes) {
    return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

async function sessionKey(token, env) {
    const source = encoder.encode(JSON.stringify([token, env.BASIC_USER, env.BASIC_PASS]));
    const hash = await crypto.subtle.digest('SHA-256', source);
    return 'admin-session:' + hex(new Uint8Array(hash));
}

export async function startAdminSession(env) {
    const token = hex(crypto.getRandomValues(new Uint8Array(32)));
    await env.img_url.put(await sessionKey(token, env), '1', { expirationTtl: SESSION_SECONDS });
    return cookie(token, SESSION_SECONDS);
}

export async function hasAdminSession(request, env) {
    const token = readToken(request);
    if (!token || isEmptyBinding(env.BASIC_PASS)) return false;
    const { value } = await env.img_url.getWithMetadata(await sessionKey(token, env));
    return value === '1';
}

export async function endAdminSession(request, env) {
    const token = readToken(request);
    if (token && env.img_url) {
        await env.img_url.delete(await sessionKey(token, env));
    }
    return cookie('', 0);
}

export function isSameOrigin(request) {
    return request.headers.get('Origin') === new URL(request.url).origin;
}

// A browser session is accepted only on same-origin requests from our admin client.
export async function authenticateAdminSession(request, env) {
    const site = request.headers.get('Sec-Fetch-Site');
    if ((site && site !== 'same-origin') || (request.headers.has('Origin') && !isSameOrigin(request))) {
        return new Response('Forbidden', { status: 403 });
    }

    if (isEmptyBinding(env.img_url)) return dashboardDisabledResponse();
    if (isEmptyBinding(env.BASIC_USER) || await hasAdminSession(request, env)) return null;

    return new Response('Login required.', { status: 401, headers: { 'Cache-Control': 'no-store' } });
}
