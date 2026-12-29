import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { z } from 'zod';
import { isZip, unpack } from './archive.js';
import { answer, describeError, publicSettings, readSettings } from './chat.js';
import { InputError, cleanPath, isJunk } from './paths.js';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const MAX_UPLOAD = '300mb';
const INLINE_TYPES = { pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', txt: 'text/plain; charset=utf-8' };
const LOCAL_HOST = /^(localhost|127\.0\.0\.1)(:\d+)?$/;

const searchBody = z.object({ query: z.string().trim().min(1).max(500) });
const chatBody = z.object({
  messages: z.array(z.object({ role: z.enum(['user', 'assistant']), content: z.string().trim().min(1).max(50000) })).min(1).max(60),
}).refine(({ messages }) => messages[0]?.role === 'user' && messages.at(-1).role === 'user');

// There are no user accounts, so only pages served by this app may call it.
function localOnly(req, res, next) {
  const isWrite = !['GET', 'HEAD'].includes(req.method);
  if (!LOCAL_HOST.test(req.headers.host ?? '') || (isWrite && req.headers['x-crepo'] !== '1')) {
    return res.status(403).json({ error: 'This request is not allowed.' });
  }
  res.set({
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'no-referrer',
    'Content-Security-Policy': "default-src 'self'; img-src 'self' data:; object-src 'none'; frame-ancestors 'none'; base-uri 'none'",
  });
  next();
}

function parse(schema, body) {
  const result = schema.safeParse(body);
  if (!result.success) throw new InputError('The request is not valid.');
  return result.data;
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

export function createApp({ library, answerChat = answer, settings = readSettings() }) {
  const app = express();
  app.disable('x-powered-by');
  app.use(localOnly);
  app.use(express.static(path.join(ROOT, 'public')));

  app.post('/api/files', express.raw({ type: () => true, limit: MAX_UPLOAD }), async (req, res) => {
    const filePath = uploadPath(req);
    const body = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    const files = isZip(filePath) ? unpack(filePath, body) : [{ path: filePath, data: body }];
    const results = [];
    for (const file of files.filter((f) => !isJunk(f.path))) results.push(await library.add(file.path, file.data));
    res.json({ files: results });
  });

  app.get('/api/settings', (req, res) => res.json(publicSettings(settings)));

  app.get('/api/documents', async (req, res) => res.json({ documents: await library.list() }));

  app.get('/api/documents/:id', async (req, res) => {
    const doc = await library.get(documentId(req));
    if (!doc) return res.status(404).json({ error: 'This document is no longer in the library.' });
    res.json(doc);
  });

  app.get('/api/documents/:id/file', async (req, res) => {
    const doc = await library.get(documentId(req));
    if (!doc) return res.status(404).json({ error: 'This document is no longer in the library.' });
    const inlineType = req.query.download ? null : INLINE_TYPES[doc.extension];
    if (inlineType) res.type(inlineType);
    else res.attachment(doc.name).type('application/octet-stream');
    res.set('Content-Length', String(doc.size));
    await pipeline(library.openFile(doc), res);
  });

  app.delete('/api/documents/:id', async (req, res) => {
    if (!(await library.remove(documentId(req)))) return res.status(404).json({ error: 'This document is no longer in the library.' });
    res.status(204).end();
  });

  app.post('/api/search', express.json(), async (req, res) => {
    res.json({ results: await library.search(parse(searchBody, req.body).query, 20) });
  });

  // Streams one JSON event per line.
  app.post('/api/chat', express.json({ limit: '2mb' }), async (req, res) => {
    const { messages } = parse(chatBody, req.body);
    if (!publicSettings(settings).enabled) throw new InputError('Written answers are off. Add OPENAI_API_KEY to the .env file, then restart the app.');
    const abort = new AbortController();
    res.on('close', () => abort.abort());
    res.type('application/x-ndjson');
    const onEvent = (event) => { if (!res.writableEnded && !res.destroyed) res.write(`${JSON.stringify(event)}\n`); };
    try {
      await answerChat({ library, messages, onEvent, signal: abort.signal, settings });
    } catch (error) {
      if (!abort.signal.aborted) {
        console.error('Chat failed:', error);
        onEvent({ type: 'error', message: describeError(error) });
      }
    }
    res.end();
  });

  app.use((req, res) => res.status(404).json({ error: 'Not found.' }));

  app.use((error, req, res, next) => {
    if (res.headersSent || res.destroyed) return next(error);
    if (error instanceof InputError) return res.status(400).json({ error: error.message });
    if (error.type === 'entity.too.large') return res.status(413).json({ error: `This file is over the ${MAX_UPLOAD} limit.` });
    if (error.status >= 400 && error.status < 500) return res.status(error.status).json({ error: 'The request is not valid.' });
    console.error(error);
    res.status(500).json({ error: 'Something went wrong on the server.' });
  });
  return app;
}
