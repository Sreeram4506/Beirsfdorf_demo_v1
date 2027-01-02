import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { z } from 'zod';
import { guard, signIn } from './access.js';
import { isZip, unpack } from './archive.js';
import { answer, describeError, publicSettings, readSettings } from './chat.js';
import { InputError, cleanPath, isJunk } from './paths.js';
import { createBudget } from './queue.js';
import { PART_BYTES, readCount, readUploadId } from './uploads.js';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const MB = 1024 * 1024;
const LOCAL_LIMITS = { uploadBytes: 300 * MB, unzippedBytes: 1024 * MB, readingMs: 60 * 60 * 1000 };
const INLINE_TYPES = { pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', txt: 'text/plain; charset=utf-8' };

const searchBody = z.object({ query: z.string().trim().min(1).max(500) });
const chatBody = z.object({
  messages: z.array(z.object({ role: z.enum(['user', 'assistant']), content: z.string().trim().min(1).max(50000) })).min(1).max(60),
}).refine(({ messages }) => messages[0]?.role === 'user' && messages.at(-1).role === 'user');

function parse(schema, body) {
  const result = schema.safeParse(body);
  if (!result.success) throw new InputError('The request is not valid.');
  return result.data;
}

// Messages can quote documents, file names or server addresses, so they are not logged.
function logError(what, error) {
  console.error(`${what}:`, error.name, error.status ?? '', error.code ?? '');
}

function documentId(req) {
  if (!/^[0-9a-f]{24}$/.test(req.params.id)) throw new InputError('The document address is not valid.');
  return req.params.id;
}

function uploadPath(req) {
  try {
    return cleanPath(decodeURIComponent(req.headers['x-file-path'] ?? ''));
  } catch {
    throw new InputError('The file has an invalid name or folder path.');
  }
}

// Without "access", the app has no sign-in and answers on this computer only.
// "libraryFor" gives each person their own view. With "fromSharePoint", nothing can be uploaded or deleted.
export function createApp({ library, libraryFor = () => library, uploads, fromSharePoint = false, answerChat = answer, settings = readSettings(), access = null, limits = LOCAL_LIMITS }) {
  const maxParts = Math.ceil(limits.uploadBytes / PART_BYTES);
  const app = express();
  app.disable('x-powered-by');
  app.use(guard(access?.hosts));
  app.use(express.static(path.join(ROOT, 'public')));

  if (access) app.use(access.router ?? signIn(access));

  // Servers with little memory open small files side by side and large ones alone.
  const run = limits.openBytes ? createBudget(limits.openBytes) : (cost, work) => work();
  const costOf = (filePath, bytes) => (isZip(filePath) ? Infinity : Math.max(bytes * 2, MB));

  async function addFiles(filePath, body) {
    const files = isZip(filePath) ? unpack(filePath, body, limits.unzippedBytes) : [{ path: filePath, data: body }];
    return library.addMany(files.filter((file) => !isJunk(file.path)), AbortSignal.timeout(limits.readingMs));
  }

  if (!fromSharePoint) addUploads();

  function addUploads() {
    // Large files arrive in parts, then POST /api/files names the upload.
    app.put('/api/uploads/:id/:index', express.raw({ type: () => true, limit: PART_BYTES }), async (req, res) => {
      const id = readUploadId(req.params.id);
      const total = readCount(req.headers['x-upload-parts'], { min: 1, max: maxParts });
      const index = readCount(req.params.index, { min: 0, max: total - 1 });
      if (!Buffer.isBuffer(req.body)) throw new InputError('The upload is not valid.');
      await uploads.savePart(id, index, req.body);
      res.status(204).end();
    });

    app.post('/api/files', express.raw({ type: () => true, limit: access ? PART_BYTES : limits.uploadBytes }), async (req, res) => {
      const filePath = uploadPath(req);
      if (!req.headers['x-upload-id']) {
        const body = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
        return res.json({ files: await run(costOf(filePath, body.length), () => addFiles(filePath, body)) });
      }
      const id = readUploadId(req.headers['x-upload-id']);
      const total = readCount(req.headers['x-upload-parts'], { min: 1, max: maxParts });
      try {
        res.json({ files: await run(costOf(filePath, total * PART_BYTES), async () => addFiles(filePath, await uploads.join(id, total))) });
      } finally {
        await uploads.discard(id);
      }
    });

    app.delete('/api/documents/:id', async (req, res) => {
      if (!(await library.remove(documentId(req)))) return res.status(404).json({ error: 'This document is no longer in the library.' });
      res.status(204).end();
    });
  }

  app.get('/api/settings', (req, res) => res.json({ ...publicSettings(settings), ...(fromSharePoint && { fromSharePoint }), ...(access && { canSignOut: true }) }));

  app.get('/api/documents', async (req, res) => res.json({ documents: await libraryFor(req).list() }));

  app.get('/api/documents/:id', async (req, res) => {
    const doc = await libraryFor(req).get(documentId(req));
    if (!doc) return res.status(404).json({ error: 'This document is no longer in the library.' });
    res.json(doc);
  });

  app.get('/api/documents/:id/file', async (req, res) => {
    const files = libraryFor(req);
    const doc = await files.get(documentId(req));
    if (!doc) return res.status(404).json({ error: 'This document is no longer in the library.' });
    const file = await files.openFile(doc);
    const inlineType = req.query.download ? null : INLINE_TYPES[doc.extension];
    if (inlineType) res.type(inlineType);
    else res.attachment(doc.name).type('application/octet-stream');
    if (!files.isLive) res.set('Content-Length', String(doc.size));
    await pipeline(file, res);
  });

  app.post('/api/search', express.json(), async (req, res) => {
    res.json({ results: await libraryFor(req).search(parse(searchBody, req.body).query, 20) });
  });

  // Streams one JSON event per line.
  app.post('/api/chat', express.json({ limit: '2mb' }), async (req, res) => {
    const { messages } = parse(chatBody, req.body);
    if (!publicSettings(settings).enabled) throw new InputError('Written answers are off.');
    const abort = new AbortController();
    res.on('close', () => abort.abort());
    res.type('application/x-ndjson');
    const onEvent = (event) => { if (!res.writableEnded && !res.destroyed) res.write(`${JSON.stringify(event)}\n`); };
    try {
      await answerChat({ library: libraryFor(req), messages, onEvent, signal: abort.signal, settings });
    } catch (error) {
      if (!abort.signal.aborted) {
        logError('Chat failed', error);
        onEvent({ type: 'error', message: describeError(error) });
      }
    }
    res.end();
  });

  app.use((req, res) => res.status(404).json({ error: 'Not found.' }));

  app.use((error, req, res, next) => {
    // Express's own handler would log the whole error, so a reply cut short ends here.
    if (res.headersSent || res.destroyed) {
      logError('Reply cut short', error);
      return res.destroy();
    }
    if (error.userMessage) return res.status(error.httpStatus).json({ error: error.userMessage, ...(error.httpStatus === 401 && { signInUrl: '/auth/login' }) });
    if (error instanceof InputError) return res.status(400).json({ error: error.message });
    if (error.type === 'entity.too.large') return res.status(413).json({ error: `This file is over the ${limits.uploadBytes / MB} MB limit.` });
    if (error.status >= 400 && error.status < 500) return res.status(error.status).json({ error: 'The request is not valid.' });
    logError('Request failed', error);
    res.status(500).json({ error: 'Something went wrong on the server.' });
  });
  return app;
}
