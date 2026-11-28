// Keys are prefixed so /file/[id] can route an id to this provider without a
// KV metadata lookup — R2 files stay servable even when KV is not bound.
const R2_ID_PREFIX = 'r2-';

export const r2Provider = {
    key: 'r2',

    validateConfig(env) {
        if (!env.img_r2) {
            throw new Error('Missing required R2 bucket binding: img_r2');
        }
    },

    async upload(env, file, { fileExtension }) {
        const extension = sanitizeExtension(fileExtension);
        const id = `${R2_ID_PREFIX}${randomHex(16)}${extension ? '.' + extension : ''}`;

        await env.img_r2.put(id, await file.arrayBuffer(), {
            httpMetadata: {
                contentType: file.type || 'application/octet-stream',
            },
        });

        return id;
    },

    async fetchFile(env, request, url, fileId) {
        if (!env.img_r2) {
            return new Response('R2 bucket binding (img_r2) is not configured', { status: 500 });
        }

        const bucket = env.img_r2;
        if (request.method === 'HEAD') {
            return objectResponse(await bucket.head(fileId));
        }

        const range = request.method === 'GET'
            ? /^bytes=(\d*)-(\d*)$/i.exec(request.headers.get('Range') || '')
            : null;

        if (range && (range[1] || range[2])) {
            const metadata = await bucket.head(fileId);
            if (!metadata) return objectResponse(null);

            const ifRange = request.headers.get('If-Range');
            if (!ifRange || ifRange === metadata.httpEtag || ifRange === metadata.uploaded?.toUTCString()) {
                const bounds = resolveRange(range, metadata.size);
                if (!bounds) {
                    return new Response(null, {
                        status: 416,
                        headers: { 'Content-Range': `bytes */${metadata.size}` },
                    });
                }

                const object = await bucket.get(fileId, {
                    range: bounds,
                    onlyIf: { etagMatches: metadata.etag },
                });
                if (!object || object.body) return objectResponse(object, bounds);
            }
        }

        return objectResponse(await bucket.get(fileId));
    },

    ownsId(fileId) {
        return typeof fileId === 'string' && fileId.startsWith(R2_ID_PREFIX);
    },
};

function objectResponse(object, range) {
    if (!object) return new Response('Not Found', { status: 404 });

    const headers = new Headers({ 'Accept-Ranges': 'bytes' });
    object.writeHttpMetadata?.(headers);
    if (object.httpEtag) headers.set('ETag', object.httpEtag);
    if (object.uploaded) headers.set('Last-Modified', object.uploaded.toUTCString());
    if (range) {
        headers.set('Content-Range', `bytes ${range.offset}-${range.offset + range.length - 1}/${object.size}`);
        headers.set('Content-Length', range.length);
    } else if (typeof object.size === 'number') {
        headers.set('Content-Length', object.size);
    }

    return new Response(object.body ?? null, { status: range ? 206 : 200, headers });
}

function resolveRange([, start, end], size) {
    if (!size) return null;
    if (!start) {
        const length = Math.min(Number(end), size);
        return length ? { offset: size - length, length } : null;
    }

    const offset = Number(start);
    const last = end ? Math.min(Number(end), size - 1) : size - 1;
    return offset <= last ? { offset, length: last - offset + 1 } : null;
}

function sanitizeExtension(extension) {
    const cleaned = String(extension || '').toLowerCase().replace(/[^a-z0-9]/g, '');
    return cleaned.slice(0, 10);
}

function randomHex(byteLength) {
    const bytes = new Uint8Array(byteLength);
    crypto.getRandomValues(bytes);
    return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
}
