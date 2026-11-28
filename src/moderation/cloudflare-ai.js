import { resolveModerationModels } from './model-registry.js';

// Workers AI receives image bytes without requiring a public URL.
// Skip oversized images without buffering the whole download.
const MAX_MODERATED_BYTES = 5 * 1024 * 1024;
const PROMPT = 'Does this image contain explicit sexual or pornographic content? Answer with exactly one word: yes or no.';
const IMAGE_EXTENSION_PATTERN = /\.(?:png|jpe?g|gif|webp|bmp|avif|apng)$/i;

export const cloudflareAiProvider = {
    key: 'cloudflare-ai',

    async moderate(env, { fileId, response }) {
        if (!env.AI) {
            console.error('cloudflare-ai moderation selected but no AI binding is configured');
            return null;
        }

        if (response.status !== 200 || !isModeratableImage(response, fileId)) {
            return null;
        }

        const image = await readImage(response);
        if (!image) return null;

        const models = await resolveModerationModels(env);
        const result = await runWithFallback(env, models, {
            image: [...image],
            prompt: PROMPT,
            max_tokens: 20,
        });

        const answer = String(result?.response ?? result?.description ?? '').trim().toLowerCase();
        if (/^yes(?:[.!]?$|,\s)/.test(answer)) return 'adult';
        if (/^no[.!]?$/.test(answer)) return 'everyone';
        return null;
    },
};

// Models are tried in order until one succeeds, so a model being retired by
// Cloudflare degrades gracefully instead of silently breaking moderation.
async function runWithFallback(env, models, input) {
    let lastError;

    for (const model of models) {
        try {
            return await env.AI.run(model, input);
        } catch (error) {
            console.error(`Workers AI model ${model} failed: ${error.message}`);
            lastError = error;
        }
    }

    throw lastError;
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
    const contentType = response.headers.get('Content-Type') || '';
    return contentType.toLowerCase().startsWith('image/') || IMAGE_EXTENSION_PATTERN.test(String(fileId));
}
