import {
    LABEL,
    getOrCreateMetadata,
    isBlocked,
    isWhitelisted,
    putMetadata,
} from "../utils/metadata.js";
import { looksLikeShortId, resolveShortId } from "../utils/shortlink.js";
import { getServingProvider } from "../storage/index.js";
import { getModerationProvider } from "../moderation/index.js";
import { isModeratableImage } from "../moderation/cloudflare-ai.js";

export async function onRequest(context) {
    const {
        request,
        env,
        params,
        adminPreview = false,
    } = context;

    const url = new URL(request.url);

    // Anti-hotlinking: reject disallowed referers before spending upstream bandwidth
    if (!isRefererAllowed(env, request, url)) {
        return new Response('Hotlinking is not allowed on this deployment.', {
            status: 403,
            headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
        });
    }

    if (env.WhiteList_Mode === 'true' && !env.img_url) {
        return new Response('Whitelist mode requires the img_url KV binding.', { status: 503 });
    }

    const fileId = await resolveRequestedId(env, params.id);
    const storage = getServingProvider(fileId);
    const response = await storage.fetchFile(env, request, url, fileId);

    // If the response is OK, proceed with further checks
    if (!response.ok) return response;

    if (adminPreview) {
        return withFileHeaders(response, fileId);
    }

    // Check if KV storage is available
    if (!env.img_url) {
        console.log("KV storage not available, returning image directly");
        return withFileHeaders(response, fileId);  // Directly return image response, terminate execution
    }

    const metadata = await getOrCreateMetadata(env, fileId);

    // Handle based on ListType and Label
    if (isWhitelisted(metadata)) {
        return withFileHeaders(response, fileId);
    } else if (isBlocked(metadata)) {
        const referer = request.headers.get('Referer');
        const redirectUrl = referer ? "https://static-res.pages.dev/teleimage/img-block-compressed.png" : `${url.origin}/block-img.html`;
        return Response.redirect(redirectUrl, 302);
    }

    // Check if WhiteList_Mode is enabled
    if (env.WhiteList_Mode === "true") {
        return Response.redirect(`${url.origin}/whitelist-on.html`, 302);
    }

    // If no metadata or further actions required, moderate content and add to KV if needed
    const moderationResult = await moderateFile(env, fileId, metadata, response, async () => {
        const headers = new Headers(request.headers);
        headers.delete('Range');
        headers.delete('If-Range');
        return storage.fetchFile(env, new Request(request, { headers }), url, fileId);
    });
    if (moderationResult.blocked) {
        await putMetadata(env, fileId, metadata);
        return Response.redirect(`${url.origin}/block-img.html`, 302);
    }

    // Only save metadata if content is not adult content
    // Adult content cases are already handled above and will not reach this point
    await putMetadata(env, fileId, metadata);

    // Return file content
    return withFileHeaders(response, fileId);
}

// Short ids are resolved before the file URL is built, so short links work for
// Telegraph-stored files as well as Bot API files.
async function resolveRequestedId(env, requestedId) {
    if (!env.img_url || !looksLikeShortId(requestedId)) {
        return requestedId;
    }

    const target = await resolveShortId(env, requestedId);
    return target || requestedId;
}

// ALLOWED_REFERERS is a comma-separated hostname allowlist ("example.com,*.example.org").
// Empty referers (direct visits, curl, native apps) always pass, as does the
// deployment's own origin; the feature is opt-in and off when the var is unset.
function isRefererAllowed(env, request, url) {
    const allowlist = String(env.ALLOWED_REFERERS || '')
        .split(',')
        .map(entry => entry.trim())
        .filter(Boolean);

    if (allowlist.length === 0) {
        return true;
    }

    const referer = request.headers.get('Referer');
    if (!referer) {
        return true;
    }

    let refererHost;
    try {
        refererHost = new URL(referer).hostname.toLowerCase();
    } catch {
        return false;
    }

    if (refererHost === url.hostname.toLowerCase()) {
        return true;
    }

    return allowlist.some(pattern => matchesHost(pattern.toLowerCase(), refererHost));
}

function matchesHost(pattern, host) {
    if (pattern.startsWith('*.')) {
        const base = pattern.slice(2);
        return host === base || host.endsWith('.' + base);
    }

    return host === pattern;
}

async function moderateFile(env, fileId, metadata, response, fetchFullResponse) {
    // A stored verdict is final — re-moderating every view would burn provider
    // quota (and for Workers AI, neuron allocation) for no new information.
    if (metadata.Label && metadata.Label !== LABEL.NONE) {
        return { blocked: isBlocked(metadata) };
    }

    let moderationResponse = response;
    try {
        const provider = getModerationProvider(env);
        if (response.status === 206 && provider.key === 'cloudflare-ai' && env.AI
            && isModeratableImage(response, fileId)) {
            moderationResponse = await fetchFullResponse();
        }

        const label = await provider.moderate(env, { fileId, response: moderationResponse });

        if (label) {
            metadata.Label = label;
        }
    } catch (error) {
        console.error("Error during content moderation: " + error.message);
    } finally {
        if (moderationResponse !== response) {
            void moderationResponse.body?.cancel().catch(() => {});
        }
    }

    return { blocked: isBlocked(metadata) };
}

function withFileHeaders(response, filename) {
    const upstreamType = (response.headers.get('Content-Type') || '').split(';')[0].trim().toLowerCase();
    const activeContent = ['text/html', 'text/xml', 'application/xml'].includes(upstreamType)
        || upstreamType.endsWith('+xml') || /\.(?:svgz?|html?|xhtml|xml)$/i.test(filename);
    const genericType = ['', 'application/octet-stream', 'binary/octet-stream', 'text/plain', 'application/ogg'].includes(upstreamType);
    const correctedType = genericType ? contentTypeFromFilename(filename) : null;
    const inline = isPreviewableContent(correctedType || upstreamType);

    if (!activeContent && !inline) return response;

    const headers = new Headers(response.headers);
    const disposition = activeContent ? 'attachment' : 'inline';
    if (activeContent) {
        headers.set('Content-Type', 'application/octet-stream');
    } else if (correctedType) {
        headers.set('Content-Type', correctedType);
    }
    headers.set('X-Content-Type-Options', 'nosniff');
    headers.set('Content-Disposition', `${disposition}; filename="${escapeFilename(filename)}"`);

    return new Response(response.body, {
        status: response.status,
        statusText: response.statusText,
        headers,
    });
}

// svg is deliberately absent: serving user uploads as image/svg+xml would allow
// stored XSS on the deployment's own origin.
const CONTENT_TYPES_BY_EXTENSION = {
    png: 'image/png',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    gif: 'image/gif',
    webp: 'image/webp',
    avif: 'image/avif',
    apng: 'image/apng',
    bmp: 'image/bmp',
    ico: 'image/x-icon',
    mp4: 'video/mp4',
    m4v: 'video/x-m4v',
    mov: 'video/quicktime',
    webm: 'video/webm',
    ogv: 'video/ogg',
    mp3: 'audio/mpeg',
    m4a: 'audio/mp4',
    ogg: 'audio/ogg',
    oga: 'audio/ogg',
    wav: 'audio/wav',
    flac: 'audio/flac',
    aac: 'audio/aac',
    pdf: 'application/pdf',
};

function contentTypeFromFilename(filename) {
    const extension = String(filename).split('.').pop().toLowerCase();
    return Object.hasOwn(CONTENT_TYPES_BY_EXTENSION, extension)
        ? CONTENT_TYPES_BY_EXTENSION[extension]
        : null;
}

function isPreviewableContent(contentType) {
    return contentType.startsWith('image/')
        || contentType.startsWith('video/')
        || contentType.startsWith('audio/')
        || contentType === 'application/pdf';
}

function escapeFilename(filename) {
    return String(filename).replace(/[^\x20-\x7E]|["\\]/g, '_');
}
