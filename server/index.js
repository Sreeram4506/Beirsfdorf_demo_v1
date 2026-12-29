import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from './app.js';
import { readSettings } from './chat.js';
import { connect } from './database.js';
import { openLibrary } from './library.js';
import { createPictureReader } from './pictures.js';
import { openUploads } from './uploads.js';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const port = Number(process.env.PORT ?? 4180);

function fail(message, error) {
  console.error(`${message} ${error.message}`);
  process.exit(1);
}

const uri = process.env.MONGODB_URI || undefined;
const localPath = path.join(process.env.CREPO_DATA ?? path.join(ROOT, 'data'), 'mongodb');
const database = await connect({ uri, localPath }).catch((error) => fail('Could not start MongoDB.', error));
const settings = readSettings();
const [library, uploads] = await Promise.all([openLibrary(database.db, { readPicture: createPictureReader(settings) }), openUploads(database.db)]);

const server = createApp({ library, uploads, settings }).listen(port, '127.0.0.1', async (error) => {
  if (error) {
    await database.close();
    fail(`Could not start on port ${port}.`, error);
  }
  console.log(`Repoans is running at http://localhost:${port}`);
});

async function stop() {
  server.close();
  server.closeAllConnections();
  await database.close();
  process.exit(0);
}
process.once('SIGINT', stop);
process.once('SIGTERM', stop);
