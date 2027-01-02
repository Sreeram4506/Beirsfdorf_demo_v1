// Calls Microsoft Graph with one token: either a person's or the sync's.
import { Readable } from 'node:stream';
import { ShownError } from './errors.js';

const BATCH_SIZE = 20; // The most requests Graph takes at once.
const PARALLEL_BATCHES = 4;
const MAX_TRIES = 5;
const TIMEOUT_MS = 60000;
const BUSY = new Set([429, 502, 503, 504]);
const HIDDEN = new Set([403, 404]);

export class GraphError extends ShownError {
  constructor(status) {
    super('SharePoint could not be reached. Try again in a minute.', 502);
    this.status = status;
  }
}

const wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
export const itemKey = ({ driveId, itemId }) => `${driveId}/${itemId}`;
const itemUrl = ({ driveId, itemId }) => `/drives/${encodeURIComponent(driveId)}/items/${encodeURIComponent(itemId)}`;

// "maxWaitMs" is the longest it will wait when SharePoint asks it to slow down.
export function createGraph({ getToken, baseUrl = 'https://graph.microsoft.com/v1.0', maxWaitMs = 5000 }) {
  const pause = (retryAfter, attempt) => wait(Math.min(maxWaitMs, retryAfter ? Number(retryAfter) * 1000 || 1000 : 500 * 2 ** attempt));

  async function call(address, options = {}) {
    const url = address.startsWith('/') ? baseUrl + address : address;
    // Graph returns whole addresses for the next page. The token must not go anywhere else.
    if (!url.startsWith(`${baseUrl}/`)) throw new Error('Graph returned an address on another site.');
    for (let attempt = 1; ; attempt += 1) {
      const res = await fetch(url, { ...options, signal: AbortSignal.timeout(options.timeoutMs ?? TIMEOUT_MS), headers: { ...options.headers, authorization: `Bearer ${await getToken()}` } });
      if (res.ok) return res;
      await res.body?.cancel();
      if (!BUSY.has(res.status) || attempt === MAX_TRIES) throw new GraphError(res.status);
      await pause(res.headers.get('retry-after'), attempt);
    }
  }

  const getJson = async (address) => (await call(address)).json();

  async function* pages(address) {
    for (let next = address; next;) {
      const page = await getJson(next);
      yield page;
      next = page['@odata.nextLink'];
    }
  }

  async function checkBatch(items) {
    const visible = new Set();
    let waiting = items;
    for (let attempt = 1; waiting.length > 0; attempt += 1) {
      const res = await call('/$batch', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ requests: waiting.map((item, i) => ({ id: String(i), method: 'GET', url: `${itemUrl(item)}?$select=id` })) }),
      });
      const statuses = new Map((await res.json()).responses.map(({ id, status }) => [id, status]));
      const again = [];
      waiting.forEach((item, i) => {
        const status = statuses.get(String(i));
        if (status === 200) visible.add(itemKey(item));
        else if (BUSY.has(status)) again.push(item);
        else if (!HIDDEN.has(status)) throw new GraphError(status); // Never guess that someone may see a file.
      });
      if (again.length > 0 && attempt === MAX_TRIES) throw new GraphError(429);
      if (again.length > 0) await pause(null, attempt);
      waiting = again;
    }
    return visible;
  }

  // Asks SharePoint which of these files the token's owner can open right now.
  async function findVisible(items) {
    const batches = Array.from({ length: Math.ceil(items.length / BATCH_SIZE) }, (_, i) => items.slice(i * BATCH_SIZE, (i + 1) * BATCH_SIZE));
    const visible = new Set();
    for (let i = 0; i < batches.length; i += PARALLEL_BATCHES) {
      for (const found of await Promise.all(batches.slice(i, i + PARALLEL_BATCHES).map(checkBatch))) found.forEach((key) => visible.add(key));
    }
    return visible;
  }

  // Graph sends downloads on to a temporary address. fetch drops the token when the site changes.
  const download = (item, timeoutMs = 10 * 60 * 1000) => call(`${itemUrl(item)}/content`, { timeoutMs });

  return {
    getJson, pages, findVisible,
    read: async (item) => Buffer.from(await (await download(item)).arrayBuffer()),
    openFile: async (item) => Readable.fromWeb((await download(item)).body),
  };
}
