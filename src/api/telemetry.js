import { isEmptyBinding } from '../utils/http.js';

const SENTRY_SCRIPT = 'https://js.sentry-cdn.com/219f636ac7bde5edab2c3e16885cb535.min.js';

export function onRequestGet({ env }) {
    const headers = new Headers({ 'Cache-Control': 'no-store' });
    // The original opt-out is presence-based, including values other than "true".
    if (!isEmptyBinding(env.disable_telemetry)) {
        return new Response(null, { status: 204, headers });
    }

    headers.set('Content-Type', 'text/javascript; charset=utf-8');
    headers.set('X-Content-Type-Options', 'nosniff');
    return new Response(`(() => {
        const script = document.createElement('script');
        script.src = ${JSON.stringify(SENTRY_SCRIPT)};
        script.crossOrigin = 'anonymous';
        document.head.append(script);
    })();`, { headers });
}
