// Settings for the private version. It refuses to start if anything is missing
// or if a model address is outside the company's network.
import fs from 'node:fs';
import { isIP } from 'node:net';
import { z } from 'zod';

const required = z.string().trim().min(1);
const schema = z.object({
  APP_URL: z.url({ protocol: /^https$/ }),
  ENTRA_TENANT_ID: z.guid(),
  ENTRA_CLIENT_ID: z.guid(),
  ENTRA_CLIENT_SECRET: required,
  ENTRA_ROLE: required.default('Repoans.User'),
  GRAPH_USER_SCOPE: required.default('Sites.Selected'),
  SHAREPOINT_SITES: required,
  MONGODB_URI: required,
  LLM_URL: z.url(), LLM_MODEL: required, LLM_THINKING: z.enum(['on', 'off']).default('off'),
  VISION_URL: z.url(), VISION_MODEL: required,
  EMBED_URL: z.url(), EMBED_MODEL: required,
  RERANK_URL: z.url(), RERANK_MODEL: required,
  MODEL_API_KEY: required.default('not-needed'),
  APPROVED_AI_HOSTS: z.string().default(''),
  SYNC_MINUTES: z.coerce.number().min(1).max(1440).default(5),
  PORT: z.coerce.number().int().default(8080),
});
const SECRETS = ['ENTRA_CLIENT_SECRET', 'MONGODB_URI', 'MODEL_API_KEY'];

const splitList = (text) => text.split(',').map((part) => part.trim()).filter(Boolean);

function isPrivateAddress(host) {
  const address = host.replace(/^\[|\]$/g, '');
  if (isIP(address) === 4) return /^(10|127)\.|^192\.168\.|^172\.(1[6-9]|2\d|3[01])\./.test(address);
  if (isIP(address) === 6) return address === '::1' || /^f[cd]/i.test(address);
  return !address.includes('.'); // A name such as "llm" only exists inside a private network.
}

export function checkModelUrl(name, url, approvedHosts) {
  const { hostname, protocol } = new URL(url);
  if (!/^https?:$/.test(protocol)) throw new Error(`${name} must be a web address.`);
  if (!isPrivateAddress(hostname) && !approvedHosts.includes(hostname)) {
    throw new Error(`${name} is not a private address. Add its host to APPROVED_AI_HOSTS only if the company controls it.`);
  }
  return url.replace(/\/+$/, '');
}

// A secret can be given as NAME_FILE, so it need not appear in the environment.
function withSecretFiles(env) {
  const fromFiles = SECRETS.filter((name) => env[`${name}_FILE`]).map((name) => [name, fs.readFileSync(env[`${name}_FILE`], 'utf8').trim()]);
  return { ...env, ...Object.fromEntries(fromFiles) };
}

export function readPrivateConfig(env = process.env) {
  const given = Object.fromEntries(Object.entries(withSecretFiles(env)).filter(([, value]) => value !== ''));
  const result = schema.safeParse(given);
  // Only names are reported, because values can be secret.
  if (!result.success) throw new Error(`Check these settings: ${[...new Set(result.error.issues.map((issue) => issue.path[0]))].join(', ')}.`);
  const c = result.data;
  const approved = splitList(c.APPROVED_AI_HOSTS);
  const model = (name, id) => ({ baseURL: checkModelUrl(name, c[name], approved), model: id, apiKey: c.MODEL_API_KEY });
  return {
    appUrl: new URL(c.APP_URL).origin,
    port: c.PORT,
    mongoUri: c.MONGODB_URI,
    entra: { tenantId: c.ENTRA_TENANT_ID.toLowerCase(), clientId: c.ENTRA_CLIENT_ID.toLowerCase(), clientSecret: c.ENTRA_CLIENT_SECRET, role: c.ENTRA_ROLE, userScope: c.GRAPH_USER_SCOPE },
    sites: splitList(c.SHAREPOINT_SITES),
    syncMs: c.SYNC_MINUTES * 60 * 1000,
    chat: { ...model('LLM_URL', c.LLM_MODEL), thinking: c.LLM_THINKING === 'on', api: 'chat' },
    vision: { ...model('VISION_URL', c.VISION_MODEL), api: 'chat' },
    embed: model('EMBED_URL', c.EMBED_MODEL),
    rerank: model('RERANK_URL', c.RERANK_MODEL),
  };
}
