import { MOONDREAM_MODEL, resolveModerationModels } from './model-registry.js';

// Workers AI receives image bytes without requiring a public URL.
// Skip oversized images without buffering the whole download.
const MAX_MODERATED_BYTES = 5 * 1024 * 1024;
const PROMPT = 'Does this image contain explicit sexual or pornographic content? Answer with exactly one word: yes or no.';
const IMAGE_EXTENSION_PATTERN = /\.(png|jpe?g|gif|webp|bmp|avif|apng)$/i;

export const cloudflareAiProvider = {
    key: 'cloudflare-ai',

    async moderate(env, { fileId, response }) {
        if (!env.AI) {
            console.error('cloudflare-ai moderation selected but no AI binding is configured');
            return null;
        }

        if (response.status !== 200) return null;

        const contentType = getImageContentType(response, fileId);
        if (!contentType) return null;

        const image = await readImage(response);
        if (!image) return null;

        const models = await resolveModerationModels(env);
        const result = await runWithFallback(env, models, image, contentType);
        const answer = String(result?.response ?? result?.description ?? result?.answer ?? '').trim().toLowerCase();
        if (/^yes(?:[.!]?$|,\s)/.test(answer)) return 'adult';
        if (/^no[.!]?$/.test(answer)) return 'everyone';
        return null;
    },
};

// Models are tried in order until one succeeds, so a model being retired by
// Cloudflare degrades gracefully instead of silently breaking moderation.
async function runWithFallback(env, models, image, contentType) {
    let legacyInput;
    let lastError;

    for (const model of models) {
        try {
            const input = model === MOONDREAM_MODEL ? {
                task: 'query',
                image: `data:${contentType};base64,${encodeBase64(image)}`,
                question: PROMPT,
                reasoning: false,
                max_tokens: 20,
            } : (legacyInput ??= { image: [...image], prompt: PROMPT, max_tokens: 20 });
            return await env.AI.run(model, input);
        } catch (error) {
            console.error(`Workers AI model ${model} failed: ${error.message}`);
            lastError = error;
        }
    }

    throw lastError;
}

function encodeBase64(bytes) {
    const chunks = [];
    const chunkSize = 3 * 8192; // Only the final chunk may need padding.
    for (let offset = 0; offset < bytes.length; offset += chunkSize) {
        chunks.push(btoa(String.fromCharCode(...bytes.subarray(offset, offset + chunkSize))));
    }
    return chunks.join('');
}

async function readImage(response) {
    if (!response.body || Number(response.headers.get('Content-Length')) > MAX_MODERATED_BYTES) return null;

    const reader = response.clone().body.getReader();
    const chunks = [];
    let length = 0;
    try {
        while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            length += value.byteLength;
            if (length > MAX_MODERATED_BYTES) {
                // The original response still owns the other branch of the stream.
                void reader.cancel().catch(() => {});
                return null;
            }
            chunks.push(value);
        }
    } finally {
        reader.releaseLock();
    }

    if (!length) return null;
    const image = new Uint8Array(length);
    let offset = 0;
    for (const chunk of chunks) {
        image.set(chunk, offset);
        offset += chunk.byteLength;
    }
    return image;
}

export function isModeratableImage(response, fileId) {
    return Boolean(getImageContentType(response, fileId));
}

function getImageContentType(response, fileId) {
    const type = response.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase();
    if (type?.startsWith('image/')) return type;

    const extension = IMAGE_EXTENSION_PATTERN.exec(fileId)?.[1].toLowerCase();
    if (!extension) return null;
    return extension === 'jpg' ? 'image/jpeg' : `image/${extension}`;
}
