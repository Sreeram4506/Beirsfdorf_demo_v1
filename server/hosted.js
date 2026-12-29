import { createApp } from './app.js';
import { readSettings } from './chat.js';
import { connect } from './database.js';
import { openLibrary } from './library.js';
import { createPictureReader } from './pictures.js';
import { openUploads } from './uploads.js';

const MB = 1024 * 1024;
const MIN_CODE_LENGTH = 24;
// A Vercel function has 2 GB of memory and holds the whole file while reading it.
const VERCEL_LIMITS = { uploadBytes: 100 * MB, unzippedBytes: 400 * MB, readingMs: 200 * 1000 }; // Requests end after 300 seconds.

function readHosts(env) {
  const names = [env.RENDER_EXTERNAL_HOSTNAME, env.VERCEL_URL, env.VERCEL_BRANCH_URL, env.VERCEL_PROJECT_PRODUCTION_URL, ...(env.APP_HOSTS ?? '').split(',')];
  return new Set(names.map((name) => name?.trim()).filter(Boolean));
}

export async function startHosted(env, limits = VERCEL_LIMITS, reading = {}, minCodeLength = MIN_CODE_LENGTH) {
  const code = (env.ACCESS_CODE ?? '').trim();
  if (!env.MONGODB_URI) throw new Error('MONGODB_URI is not set.');
  if (code.length < minCodeLength) throw new Error(`ACCESS_CODE must have at least ${minCodeLength} characters.`);
  const database = await connect({ uri: env.MONGODB_URI });
  const settings = readSettings(env);
  try {
    const [library, uploads] = await Promise.all([openLibrary(database.db, { readPicture: createPictureReader(settings), ...reading }), openUploads(database.db)]);
    const app = createApp({ library, uploads, settings, access: { hosts: readHosts(env), code, secret: env.MONGODB_URI }, limits });
    return { app, close: database.close };
  } catch (error) {
    await database.close();
    throw error;
  }
}

// Database errors can contain the server address, so only their type is shown.
export const startProblem = (error) => (error.constructor === Error ? error.message : error.name);

// For hosts that start and stop instances on demand. Nothing is kept on disk,
// and the app stays closed until it has a database and an access code.
export function createHostedHandler(env = process.env) {
  let started;
  async function handler(req, res) {
    try {
      started ??= startHosted(env);
      const { app } = await started;
      return app(req, res);
    } catch (error) {
      started = undefined; // The next request tries again.
      console.error('Repoans could not start:', startProblem(error));
      res.writeHead(503, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      return res.end(JSON.stringify({ error: 'Repoans is not available right now. Try again later.' }));
    }
  }
  handler.close = async () => (await started)?.close();
  return handler;
}
