import { getModerationMode } from '../moderation/index.js';
import { getUploadProviderName } from '../storage/index.js';
import { isEmptyBinding } from './http.js';

// Deployment self-check. Most support requests about this project are a missing
// binding or an unset variable that only surfaces as a failed upload much later,
// so the homepage asks for this and says what is wrong up front.
//
// Only enum-valued status is reported, never a configured value: the states here
// are already observable by using the site, so publishing them adds no
// information an attacker could not get by trying an upload.

export function getSetupStatus(env) {
  const storage = storageStatus(env);
  const checks = {
    dashboard: env.img_url ? 'ok' : 'unbound',
    moderation: moderationStatus(env),
    uploadAuthMissing: missingCredential(env, 'UPLOAD_BASIC_USER', 'UPLOAD_BASIC_PASS'),
    adminAuthMissing: missingCredential(env, 'BASIC_USER', 'BASIC_PASS'),
    catalogAuthMissing: getModerationMode(env) === 'cloudflare-ai' && isEmptyBinding(env.MODERATION_AI_MODEL)
      ? missingCredential(env, 'CF_ACCOUNT_ID', 'CF_API_TOKEN')
      : null,
    whitelistMissingKV: env.WhiteList_Mode === 'true' && !env.img_url,
  };

  return {
    ready: storage.state === 'ok' && !checks.uploadAuthMissing,
    checks: {
      storage: storage.state,
      storageProvider: storage.provider,
      dashboard: checks.dashboard,
      moderation: checks.moderation,
    },
    problems: problemsFor(storage, checks),
  };
}

function storageStatus(env) {
  const provider = getUploadProviderName(env);

  if (provider === 'r2') {
    return {
      provider: 'r2',
      state: env.img_r2 ? 'ok' : 'missing-binding',
      missing: env.img_r2 ? [] : ['img_r2'],
    };
  }

  if (provider !== 'telegram') {
    return { provider: 'unknown', state: 'unknown-provider', missing: ['STORAGE_PROVIDER'] };
  }

  const missing = [];
  if (isEmptyBinding(env.TG_Bot_Token)) missing.push('TG_Bot_Token');
  if (isEmptyBinding(env.TG_Chat_ID)) missing.push('TG_Chat_ID');

  return {
    provider: 'telegram',
    state: missing.length ? 'missing-config' : 'ok',
    missing,
  };
}

function moderationStatus(env) {
  const mode = getModerationMode(env);
  if (mode === 'none') return 'none';
  if (mode !== 'cloudflare-ai') return 'unknown-provider';
  if (!env.AI) return 'cloudflare-ai-missing-binding';
  if (!env.img_url) return 'cloudflare-ai-missing-kv';
  return 'cloudflare-ai';
}

function missingCredential(env, user, pass) {
  const hasUser = !isEmptyBinding(env[user]);
  const hasPass = !isEmptyBinding(env[pass]);
  if (hasUser === hasPass) return null;
  return hasUser ? pass : user;
}

// Messages name the variable or binding to fix and where to set it, because the
// reader is a deploying user looking at their own site, not a developer.
function problemsFor(storage, checks) {
  const problems = [];

  if (storage.state === 'missing-config') {
    problems.push({
      severity: 'error',
      message: `上传不可用：缺少环境变量 ${storage.missing.join('、')}。请在 Cloudflare Worker 的「设置 → 变量和机密」中添加，然后重新部署。`,
    });
  }

  if (storage.state === 'missing-binding') {
    problems.push({
      severity: 'error',
      message: '上传不可用：STORAGE_PROVIDER=r2 但没有绑定名为 img_r2 的 R2 存储桶。请在 wrangler.jsonc 的 r2_buckets 中添加，然后重新部署。',
    });
  }

  if (storage.state === 'unknown-provider') {
    problems.push({
      severity: 'error',
      message: '上传不可用：STORAGE_PROVIDER 的值无法识别。请在「设置 → 变量和机密」中改为 telegram 或 r2。',
    });
  }

  if (checks.uploadAuthMissing) {
    problems.push({
      severity: 'error',
      message: `上传不可用：缺少 ${checks.uploadAuthMissing}。请在 Worker 的「设置 → 变量和机密」中补齐上传账号和密码。`,
    });
  }

  if (checks.adminAuthMissing) {
    problems.push({
      severity: 'warning',
      message: `后台鉴权配置不完整：缺少 ${checks.adminAuthMissing}。请在 Worker 的「设置 → 变量和机密」中补齐后台账号和密码。`,
    });
  }

  if (checks.whitelistMissingKV) {
    problems.push({
      severity: 'warning',
      message: '文件读取已暂停：WhiteList_Mode=true 需要 img_url KV 绑定。请在 wrangler.jsonc 的 kv_namespaces 中配置。',
    });
  }

  if (checks.catalogAuthMissing) {
    problems.push({
      severity: 'warning',
      message: `实时模型发现未启用：缺少 ${checks.catalogAuthMissing}。请在 Worker 的「设置 → 变量和机密」中补齐，或留空两项以使用内置模型。`,
    });
  }

  if (checks.dashboard === 'unbound') {
    problems.push({
      severity: 'info',
      message: '后台图片管理未启用：需要绑定名为 img_url 的 KV 命名空间（在 wrangler.jsonc 的 kv_namespaces 中配置）。短链接功能也依赖该绑定。',
    });
  }

  if (checks.moderation === 'cloudflare-ai-missing-binding') {
    problems.push({
      severity: 'warning',
      message: '图片审查未生效：缺少 Workers AI 绑定 AI。请在 wrangler.jsonc 的 ai.binding 中配置，然后重新部署。',
    });
  }

  if (checks.moderation === 'cloudflare-ai-missing-kv') {
    problems.push({
      severity: 'warning',
      message: '图片审查未生效：缺少保存审查结果的 img_url KV 绑定。请在 wrangler.jsonc 的 kv_namespaces 中配置。',
    });
  }

  if (checks.moderation === 'unknown-provider') {
    problems.push({
      severity: 'warning',
      message: '图片审查未生效：请在「设置 → 变量和机密」中将 MODERATION_PROVIDER 改为 cloudflare-ai 或 none。',
    });
  }

  return problems;
}
