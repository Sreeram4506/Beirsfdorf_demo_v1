// Sign-in with Microsoft Entra ID. Tokens stay in this server's memory: the
// browser only gets a random session number, and a restart signs everyone out.
import { createCipheriv, createDecipheriv, createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import express from 'express';
import { SignedOutError, ShownError } from './errors.js';

const SESSION_COOKIE = '__Host-repoans-sso';
const LOGIN_COOKIE = '__Host-repoans-login';
const SESSION_MS = 8 * 60 * 60 * 1000;
const LOGIN_MS = 10 * 60 * 1000;
const RENEW_BEFORE_MS = 5 * 60 * 1000;
const TIMEOUT_MS = 15000;
// Lax, because Microsoft's sign-in page sends people back here from another site.
const COOKIE = { httpOnly: true, secure: true, sameSite: 'lax', path: '/' };

const random = () => randomBytes(32).toString('base64url');
const sha256 = (text) => createHash('sha256').update(text).digest();
const isSame = (a, b) => timingSafeEqual(sha256(String(a)), sha256(String(b)));

function readCookie(req, name) {
  return (req.headers.cookie ?? '').split(/;\s*/).find((c) => c.startsWith(`${name}=`))?.slice(name.length + 1) ?? '';
}

// Encrypts what a sign-in needs to remember, so it can wait in the browser.
function createSeal() {
  const key = randomBytes(32);
  return {
    seal(value) {
      const iv = randomBytes(12);
      const cipher = createCipheriv('aes-256-gcm', key, iv);
      const body = Buffer.concat([cipher.update(JSON.stringify(value)), cipher.final()]);
      return Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64url');
    },
    open(text) {
      try {
        const data = Buffer.from(text, 'base64url');
        const decipher = createDecipheriv('aes-256-gcm', key, data.subarray(0, 12), { authTagLength: 16 });
        decipher.setAuthTag(data.subarray(12, 28));
        return JSON.parse(Buffer.concat([decipher.update(data.subarray(28)), decipher.final()]).toString());
      } catch {
        return null;
      }
    },
  };
}

class RefusedError extends Error {}

export function createEntra({ tenantId, clientId, clientSecret, role, userScope, appUrl, audit, loginUrl = 'https://login.microsoftonline.com', graphUrl = 'https://graph.microsoft.com' }) {
  const authority = `${loginUrl}/${tenantId}`;
  const redirectUri = `${appUrl}/auth/callback`;
  const scope = `openid profile offline_access ${userScope.split(/\s+/).map((name) => `${graphUrl}/${name}`).join(' ')}`;
  const sessions = new Map();
  const { seal, open } = createSeal();

  async function requestToken(fields) {
    const res = await fetch(`${authority}/oauth2/v2.0/token`, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(TIMEOUT_MS),
      body: new URLSearchParams({ client_id: clientId, client_secret: clientSecret, ...fields }),
    });
    if (res.ok) return res.json();
    await res.body?.cancel();
    if (res.status >= 400 && res.status < 500 && res.status !== 429) throw new RefusedError('Microsoft refused the sign-in.');
    throw new ShownError('Microsoft sign-in is not available right now. Try again.', 503);
  }

  // The token comes straight from Microsoft over HTTPS, so its contents are
  // checked but its signature need not be (OpenID Connect Core, 3.1.3.7).
  function readUser(idToken, nonce) {
    const claims = JSON.parse(Buffer.from(String(idToken).split('.')[1] ?? '', 'base64url').toString() || '{}');
    const isValid = claims.iss === `${authority}/v2.0` && claims.aud === clientId && claims.tid === tenantId && claims.exp * 1000 > Date.now()
      && typeof claims.oid === 'string' && (nonce === undefined || (claims.nonce && isSame(claims.nonce, nonce)));
    if (!isValid) throw new RefusedError('The sign-in did not match.');
    return { id: claims.oid, hasRole: Array.isArray(claims.roles) && claims.roles.includes(role) };
  }

  const toTokens = (reply, previous) => ({
    accessToken: reply.access_token, refreshToken: reply.refresh_token ?? previous, renewAt: Date.now() + reply.expires_in * 1000 - RENEW_BEFORE_MS,
  });

  function findSession(req) {
    const session = sessions.get(readCookie(req, SESSION_COOKIE));
    if (!session) return null;
    if (session.expires > Date.now()) return session;
    sessions.delete(session.id);
    return null;
  }

  async function renew(session) {
    try {
      const reply = await requestToken({ grant_type: 'refresh_token', refresh_token: session.tokens.refreshToken, scope });
      const user = readUser(reply.id_token);
      if (user.id !== session.userId || !user.hasRole) throw new RefusedError('The person may no longer use the app.');
      session.tokens = toTokens(reply, session.tokens.refreshToken);
    } catch (error) {
      if (!(error instanceof RefusedError)) throw error;
      sessions.delete(session.id);
      throw new SignedOutError();
    }
  }

  // Gives this person's own Microsoft Graph token, renewed when it is about to end.
  async function getToken(session) {
    if (!sessions.has(session.id)) throw new SignedOutError();
    if (session.tokens.renewAt <= Date.now()) {
      session.renewing ??= renew(session).finally(() => { session.renewing = null; });
      await session.renewing;
    }
    return session.tokens.accessToken;
  }

  const router = express.Router();

  router.get('/auth/login', (req, res) => {
    const login = { state: random(), nonce: random(), verifier: random(), expires: Date.now() + LOGIN_MS };
    res.cookie(LOGIN_COOKIE, seal(login), { ...COOKIE, maxAge: LOGIN_MS });
    res.set('Cache-Control', 'no-store').redirect(`${authority}/oauth2/v2.0/authorize?${new URLSearchParams({
      client_id: clientId, response_type: 'code', response_mode: 'query', redirect_uri: redirectUri, scope, state: login.state, nonce: login.nonce,
      code_challenge: sha256(login.verifier).toString('base64url'), code_challenge_method: 'S256',
    })}`);
  });

  router.get('/auth/callback', async (req, res) => {
    const login = open(readCookie(req, LOGIN_COOKIE));
    res.clearCookie(LOGIN_COOKIE, COOKIE).set('Cache-Control', 'no-store');
    const { code, state } = req.query;
    if (!login || login.expires < Date.now() || typeof code !== 'string' || !isSame(state, login.state)) return res.redirect('/?signin=failed');
    try {
      const reply = await requestToken({ grant_type: 'authorization_code', code, redirect_uri: redirectUri, code_verifier: login.verifier, scope });
      const user = readUser(reply.id_token, login.nonce);
      if (!user.hasRole) {
        audit({ user: user.id, action: 'sign_in_refused' });
        return res.redirect('/?signin=no-access');
      }
      for (const [id, { expires }] of sessions) if (expires < Date.now()) sessions.delete(id);
      const session = { id: random(), userId: user.id, tokens: toTokens(reply), expires: Date.now() + SESSION_MS };
      sessions.set(session.id, session);
      audit({ user: user.id, action: 'sign_in' });
      res.cookie(SESSION_COOKIE, session.id, { ...COOKIE, maxAge: SESSION_MS });
      return res.redirect('/');
    } catch (error) {
      console.error('Sign-in failed:', error.constructor.name);
      return res.redirect('/?signin=failed');
    }
  });

  router.delete('/api/session', (req, res) => {
    const session = findSession(req);
    if (session) {
      sessions.delete(session.id);
      audit({ user: session.userId, action: 'sign_out' });
    }
    res.clearCookie(SESSION_COOKIE, COOKIE).status(204).end();
  });

  router.use('/api', (req, res, next) => {
    req.session = findSession(req);
    return next(req.session ? undefined : new SignedOutError());
  });

  return { router, getToken };
}

// The sync's own token. It never stands in for a person's.
export function createAppToken({ tenantId, clientId, clientSecret, loginUrl = 'https://login.microsoftonline.com', graphUrl = 'https://graph.microsoft.com' }) {
  let current = null;
  return async function getToken() {
    if (current && current.renewAt > Date.now()) return current.token;
    const res = await fetch(`${loginUrl}/${tenantId}/oauth2/v2.0/token`, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(TIMEOUT_MS),
      body: new URLSearchParams({ client_id: clientId, client_secret: clientSecret, grant_type: 'client_credentials', scope: `${graphUrl}/.default` }),
    });
    if (!res.ok) throw new Error(`Microsoft refused the sync's sign-in (${res.status}).`);
    const reply = await res.json();
    current = { token: reply.access_token, renewAt: Date.now() + reply.expires_in * 1000 - RENEW_BEFORE_MS };
    return current.token;
  };
}
