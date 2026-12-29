import { MIN_CODE_LENGTH } from './access.js';
import { createApp } from './app.js';
import { readSettings } from './chat.js';
import { connect } from './database.js';
import { openLibrary } from './library.js';
import { openUploads } from './uploads.js';

const MB = 1024 * 1024;
// A Vercel function has 2 GB of memory and holds the whole file while reading it.
const LIMITS = { uploadBytes: 100 * MB, unzippedBytes: 400 * MB };

function readHosts(env) {
  const names = [env.VERCEL_URL, env.VERCEL_BRANCH_URL, env.VERCEL_PROJECT_PRODUCTION_URL, ...(env.APP_HOSTS ?? '').split(',')];
  return new Set(names.map((name) => name?.trim()).filter(Boolean));
}

async function start(env) {
  const code = (env.ACCESS_CODE ?? '').trim();
  if (!env.MONGODB_URI) throw new Error('MONGODB_URI is not set.');
  if (code.length < MIN_CODE_LENGTH) throw new Error(`ACCESS_CODE must have at least ${MIN_CODE_LENGTH} characters.`);
  const database = await connect({ uri: env.MONGODB_URI });
  try {
    const [library, uploads] = await Promise.all([openLibrary(database.db), openUploads(database.db)]);
    const app = createApp({ library, uploads, settings: readSettings(env), access: { hosts: readHosts(env), code }, limits: LIMITS });
    return { app, close: database.close };
  } catch (error) {
    await database.close();
    throw error;
  }
}

// For hosts that start and stop instances on demand. Nothing is kept on disk,
// and the app stays closed until it has a database and an access code.
export function createHostedHandler(env = process.env) {
  let started;
  async function handler(req, res) {
    try {
      started ??= start(env);
      const { app } = await started;
      return app(req, res);
    } catch (error) {
      started = undefined; // The next request tries again.
      // Database errors can contain the server address, so only the type is logged.
      console.error('Repoans could not start:', error.constructor === Error ? error.message : error.name);
      res.writeHead(503, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      return res.end(JSON.stringify({ error: 'Repoans is not available right now. Try again later.' }));
    }
  }
  handler.close = async () => (await started)?.close();
  return handler;
}
