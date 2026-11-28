import { cloudflareAiProvider } from './cloudflare-ai.js';

const noneProvider = {
    key: 'none',
    async moderate() {
        return null;
    },
};

export function getModerationMode(env) {
    return String(env.MODERATION_PROVIDER || '').trim().toLowerCase()
        || (env.AI ? 'cloudflare-ai' : 'none');
}

export function getModerationProvider(env) {
    return getModerationMode(env) === 'cloudflare-ai' ? cloudflareAiProvider : noneProvider;
}
