const adminPages = new Set(['/admin', '/admin-imgtc', '/admin-waterfall']);

export async function onRequest({ request }) {
    const url = new URL(request.url);
    const next = url.searchParams.get('next');
    const target = adminPages.has(next) ? next : '/admin';

    return new Response(null, {
        status: 302,
        headers: {
            Location: new URL(target, url).href,
            'Cache-Control': 'no-store',
        },
    });
}
