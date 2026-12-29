// Runs Repoans as an ordinary web server on Render. It always asks for the access code.
import http from 'node:http';
import { startHosted, startProblem } from './hosted.js';

const MB = 1024 * 1024;
// Render's free plan has 512 MB of memory and a tenth of a processor.
const LIMITS = { uploadBytes: 10 * MB, unzippedBytes: 25 * MB, readingMs: 15 * 60 * 1000, openBytes: 6 * MB };
const READING = { parallelPictures: 6 };
const MIN_CODE_LENGTH = 4; // Short enough for a demo. Use a long code before adding real files.
const port = Number(process.env.PORT ?? 10000);

const { app, close } = await startHosted(process.env, LIMITS, READING, MIN_CODE_LENGTH).catch((error) => {
  console.error('Repoans could not start:', startProblem(error));
  process.exit(1);
});

const server = http.createServer((req, res) => {
  if (req.url === '/healthz') return res.writeHead(200, { 'Content-Type': 'text/plain' }).end('ok');
  return app(req, res);
});
server.on('error', (error) => {
  console.error('Repoans could not start:', error.code);
  process.exit(1);
});
server.listen(port, '0.0.0.0', () => console.log(`Repoans is running on port ${port}`));

process.once('SIGTERM', async () => {
  server.close();
  server.closeAllConnections();
  await close();
  process.exit(0);
});
