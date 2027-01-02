// Starts the private version: Entra ID sign-in, SharePoint files and self-hosted models.
import http from 'node:http';
import { connect } from '../database.js';
import { startProblem } from '../hosted.js';
import { readPrivateConfig } from './config.js';
import { createPrivateApp } from './server.js';

function stop(error) {
  console.error('Repoans could not start:', startProblem(error));
  process.exit(1);
}

async function start() {
  const config = readPrivateConfig();
  const database = await connect({ uri: config.mongoUri });
  const { app, sync } = await createPrivateApp({ config, db: database.db });
  const server = http.createServer((req, res) => {
    if (req.url === '/healthz') return res.writeHead(200, { 'Content-Type': 'text/plain' }).end('ok');
    return app(req, res);
  });
  server.on('error', stop);
  server.listen(config.port, '0.0.0.0', () => console.log(`Repoans is running on port ${config.port}`));
  const stopSync = sync.start(config.syncMs);
  process.once('SIGTERM', async () => {
    server.close();
    server.closeAllConnections();
    await stopSync();
    await database.close();
    process.exit(0);
  });
}

start().catch(stop);
