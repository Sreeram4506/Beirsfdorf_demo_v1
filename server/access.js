import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import express from 'express';
import { z } from 'zod';

const COOKIE = '__Host-repoans';
const SESSION_MS = 12 * 60 * 60 * 1000;
export const MIN_CODE_LENGTH = 24;

const LOCAL_HOST = /^(localhost|127\.0\.0\.1)(:\d+)?$/;
const signInBody = z.object({ code: z.string().min(1).max(500) });

export const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'X-Robots-Tag': 'noindex',
  'Content-Security-Policy': "default-src 'self'; img-src 'self' data:; object-src 'none'; frame-ancestors 'none'; base-uri 'none'",
};

const digest = (text) => createHash('sha256').update(text).digest();
const isSame = (a, b) => timingSafeEqual(digest(a), digest(b));

// Only pages served by this app may call it. Without a list of hosts, the app
// answers on this computer only.
export function guard(hosts) {
  return (req, res, next) => {
    const host = req.headers.host ?? '';
    const isWrite = !['GET', 'HEAD'].includes(req.method);
    if (!(hosts ? hosts.has(host) : LOCAL_HOST.test(host)) || (isWrite && req.headers['x-crepo'] !== '1')) {
      return res.status(403).json({ error: 'This request is not allowed.' });
    }
    res.set(SECURITY_HEADERS);
    if (req.path.startsWith('/api/')) res.set('Cache-Control', 'private, no-store');
    next();
  };
}

// One shared access code. Sessions are signed with it, so changing the code
// signs everyone out.
export function signIn(code) {
  const sign = (expires) => createHmac('sha256', code).update(`session:${expires}`).digest('hex');
  const cookieOptions = { httpOnly: true, secure: true, sameSite: 'strict', path: '/' };

  function isSignedIn(req) {
    const cookie = (req.headers.cookie ?? '').split(/;\s*/).find((c) => c.startsWith(`${COOKIE}=`));
    const [expires = '', signature = ''] = (cookie ?? '').slice(COOKIE.length + 1).split('.');
    return /^\d{13}$/.test(expires) && Number(expires) > Date.now() && isSame(signature, sign(expires));
  }

  const router = express.Router();
  router.post('/api/session', express.json({ limit: '2kb' }), (req, res) => {
    const body = signInBody.safeParse(req.body);
    if (!body.success) return res.status(400).json({ error: 'Enter the access code.' });
    if (!isSame(body.data.code.trim(), code)) return res.status(401).json({ error: 'That access code is not right.' });
    const expires = String(Date.now() + SESSION_MS);
    res.cookie(COOKIE, `${expires}.${sign(expires)}`, { ...cookieOptions, maxAge: SESSION_MS });
    res.status(204).end();
  });
  router.delete('/api/session', (req, res) => {
    res.clearCookie(COOKIE, cookieOptions);
    res.status(204).end();
  });
  router.use('/api', (req, res, next) => (isSignedIn(req) ? next() : res.status(401).json({ error: 'Sign in to continue.' })));
  return router;
}
