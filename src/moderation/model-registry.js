// Resolves which Workers AI models moderation should try, in order.
//
// Three tiers:
//   1. MODERATION_AI_MODEL          - explicit pin, used alone
//   2. live discovery (optional)    - when CF_ACCOUNT_ID + CF_API_TOKEN are set,
//      the official model-search API supplies the current catalog so retired
//      models drop out and new vision models join without a code change
//   3. DEFAULT_MODELS               - static chain, used when discovery is not
//      configured or unavailable
//
// The env.AI binding itself cannot enumerate models (it only has run()), which
// is why discovery needs an API token. The token only needs "Workers AI: Read".
export const MOONDREAM_MODEL = '@cf/moondream/moondream3.1-9B-A2B';
export const DEFAULT_MODELS = [
    '@cf/meta/llama-3.2-11b-vision-instruct',
    MOONDREAM_MODEL,
];

const DISCOVERABLE_TASK = 'Image-to-Text';
const CACHE_KEY = 'moderation:live-models';
const CACHE_TTL_SECONDS = 6 * 60 * 60;
const CATALOG_PAGE_SIZE = 100;
const MAX_CATALOG_PAGES = 10;

export async function resolveModerationModels(env) {
    if (env.MODERATION_AI_MODEL) {
        return [env.MODERATION_AI_MODEL];
    }

    const live = (await getLiveModels(env))?.filter(model => typeof model?.name === 'string' && !isDeprecated(model));
    if (!live?.length) {
        return DEFAULT_MODELS;
    }

    const liveNames = new Set(live.map(model => model.name));
    const preferred = DEFAULT_MODELS.filter(name => liveNames.has(name));
    const extras = live
        .filter(model => model.task === DISCOVERABLE_TASK && !DEFAULT_MODELS.includes(model.name))
        .map(model => model.name);

    const chain = [...new Set([...preferred, ...extras])];
    return chain.length ? chain : DEFAULT_MODELS;
}

async function getLiveModels(env) {
    if (!env.CF_ACCOUNT_ID || !env.CF_API_TOKEN) {
        return null;
    }

    try {
        const record = await env.img_url?.getWithMetadata(CACHE_KEY);
        if (record?.value) {
            const models = JSON.parse(record.value);
            if (Array.isArray(models)) return models;
        }
    } catch (error) {
        console.error(`Could not read the Workers AI model cache: ${error.message}`);
    }

    let models;
    try {
        models = await fetchCatalog(env);
    } catch (error) {
        console.error(`Model discovery failed: ${error.message}`);
        return null;
    }

    if (models.length && env.img_url) {
        try {
            await env.img_url.put(CACHE_KEY, JSON.stringify(models), {
                expirationTtl: CACHE_TTL_SECONDS,
            });
        } catch (error) {
            console.error(`Could not cache the Workers AI model catalog: ${error.message}`);
        }
    }

    return models;
}

async function fetchCatalog(env) {
    const url = new URL(`https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(env.CF_ACCOUNT_ID)}/ai/models/search`);
    url.searchParams.set('per_page', CATALOG_PAGE_SIZE);
    const headers = { Authorization: `Bearer ${env.CF_API_TOKEN}` };
    const models = new Map();

    for (let page = 1; page <= MAX_CATALOG_PAGES; page += 1) {
        url.searchParams.set('page', page);
        const response = await fetch(url.toString(), { headers });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);

        const data = await response.json();
        if (data.success !== true || !Array.isArray(data.result)) {
            throw new Error('Cloudflare returned an invalid model catalog');
        }
        for (const entry of data.result) {
            if (typeof entry?.name !== 'string' || !entry.name || isDeprecated(entry)) continue;
            models.set(entry.name, {
                name: entry.name,
                task: entry.task?.name || '',
                planned_deprecation_date: deprecationDate(entry),
            });
        }

        const totalPages = data.result_info?.total_pages;
        const hasMore = Number.isInteger(totalPages) ? page < totalPages : data.result.length >= CATALOG_PAGE_SIZE;
        if (!hasMore) break;
    }

    return [...models.values()];
}

function isDeprecated(entry) {
    const date = deprecationDate(entry);
    if (!date) {
        return false;
    }

    const parsed = Date.parse(date);
    return Number.isFinite(parsed) && parsed <= Date.now();
}

// The API has surfaced deprecation dates both as a top-level field and inside
// the properties array; tolerate either shape.
function deprecationDate(entry) {
    if (entry.planned_deprecation_date) {
        return entry.planned_deprecation_date;
    }

    if (Array.isArray(entry.properties)) {
        const property = entry.properties.find(item => item?.property_id === 'planned_deprecation_date');
        return property?.value || null;
    }

    return null;
}
