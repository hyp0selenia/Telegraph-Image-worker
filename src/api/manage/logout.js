export async function onRequest() {
    return new Response('Logged out.', { status: 401 });
}
