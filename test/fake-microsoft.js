// A stand-in for Entra ID and SharePoint. People and files are made up.
// "access" says which people can open which files, as SharePoint itself would.
import http from 'node:http';

export const TENANT = '11111111-1111-4111-8111-111111111111';
export const CLIENT = '22222222-2222-4222-8222-222222222222';
const PAGE = 2;

export async function startFakeMicrosoft() {
  const state = { people: new Map(), items: new Map(), access: new Map(), changes: [], codes: new Map(), requests: [], failDownload: new Set(), expired: false, busy: 0, refuseRefresh: false, tokenSeconds: 3600, badNonce: false, strayDownloadAuth: 0 };
  let files; // A second address, as SharePoint uses for downloads.
  const json = (res, status, body, headers = {}) => res.writeHead(status, { 'content-type': 'application/json', ...headers }).end(JSON.stringify(body));
  const idToken = (person, nonce) => `x.${Buffer.from(JSON.stringify({ iss: `${url()}/${TENANT}/v2.0`, aud: CLIENT, tid: TENANT, oid: person.id, roles: person.roles, nonce, exp: Math.floor(Date.now() / 1000) + 3600 })).toString('base64url')}.x`;
  const canOpen = (token, id) => token === 'app' || state.access.get(id)?.has(token);

  function itemStatus(token, id) { return state.items.has(id) && canOpen(token, id) ? 200 : state.items.has(id) ? 403 : 404; }

  function token(res, form) {
    if (form.get('client_secret') !== 'test-secret') return json(res, 401, {});
    if (form.get('grant_type') === 'client_credentials') return json(res, 200, { access_token: 'app', expires_in: 3600 });
    if (form.get('grant_type') === 'refresh_token') {
      const person = state.people.get(form.get('refresh_token'));
      return state.refuseRefresh ? json(res, 400, { error: 'invalid_grant' }) : json(res, 200, { access_token: person.id, refresh_token: person.id, expires_in: 3600, id_token: idToken(person) });
    }
    const login = state.codes.get(form.get('code'));
    if (!login || !form.get('code_verifier')) return json(res, 400, { error: 'invalid_grant' });
    state.codes.delete(form.get('code'));
    return json(res, 200, { access_token: login.person.id, refresh_token: login.person.id, expires_in: state.tokenSeconds, id_token: idToken(login.person, state.badNonce ? 'other' : login.nonce) });
  }

  function delta(res, query) {
    if (query.has('since') && state.expired) { state.expired = false; return json(res, 410, {}); }
    const all = query.has('since') ? state.changes.slice(Number(query.get('since'))) : [...state.items.values()];
    const at = Number(query.get('skip') ?? 0);
    const rest = `${url()}/v1.0/drives/drive1/root/delta?`;
    const keep = query.has('since') ? `since=${query.get('since')}&` : '';
    const next = at + PAGE < all.length ? { '@odata.nextLink': `${rest}${keep}skip=${at + PAGE}` } : { '@odata.deltaLink': `${rest}since=${state.changes.length}` };
    return json(res, 200, { value: all.slice(at, at + PAGE).map(({ content, ...item }) => item), ...next });
  }

  const server = http.createServer(async (req, res) => {
    let body = '';
    for await (const part of req) body += part;
    const { pathname, searchParams } = new URL(req.url, 'http://x');
    state.requests.push(`${req.method} ${pathname}`);
    if (pathname === `/${TENANT}/oauth2/v2.0/token`) return token(res, new URLSearchParams(body));
    const caller = req.headers.authorization?.replace('Bearer ', '');
    if (!caller) return json(res, 401, {});
    if (state.busy > 0) { state.busy -= 1; return json(res, 429, {}, { 'retry-after': '0' }); }
    if (pathname === '/v1.0/$batch') {
      const responses = JSON.parse(body).requests.map(({ id, url: path }) => ({ id, status: itemStatus(caller, /items\/([^?]+)/.exec(path)[1]) }));
      return json(res, 200, { responses });
    }
    if (pathname === '/v1.0/sites/made-up.sharepoint.com:/sites/Clinical') return json(res, 200, { id: 'site1', displayName: 'Clinical' });
    if (pathname === '/v1.0/sites/site1/drives') return json(res, 200, { value: [{ id: 'drive1', name: 'Documents' }] });
    if (pathname === '/v1.0/drives/drive1/root/delta') return delta(res, searchParams);
    const [, id, isContent] = /^\/v1\.0\/drives\/drive1\/items\/([^/]+)(\/content)?$/.exec(pathname) ?? [];
    if (!id || itemStatus(caller, id) !== 200) return json(res, id ? itemStatus(caller, id) : 404, {});
    if (!isContent) return json(res, 200, state.items.get(id));
    if (state.failDownload.has(id)) return json(res, 500, {});
    return res.writeHead(302, { location: `http://127.0.0.1:${files.address().port}/${id}` }).end();
  });
  files = http.createServer((req, res) => {
    if (req.headers.authorization) state.strayDownloadAuth += 1;
    res.end(state.items.get(req.url.slice(1)).content);
  });
  await Promise.all([server, files].map((s) => new Promise((resolve) => { s.listen(0, '127.0.0.1', resolve); })));
  const url = () => `http://127.0.0.1:${server.address().port}`;

  const change = (item) => { state.items.set(item.id, item); state.changes.push(item); };
  let version = 0;
  change({ id: 'root', name: 'root', root: {}, folder: {} });
  return {
    state, url: url(),
    addPerson: (id, roles = ['Repoans.User']) => state.people.set(id, { id, roles }),
    addFolder: (id, name, parent = 'root') => change({ id, name, folder: {}, parentReference: { id: parent } }),
    addFile(id, name, parent, content, ...people) {
      version += 1;
      change({ id, name, file: {}, cTag: `c${version}`, size: Buffer.byteLength(content), webUrl: `https://made-up.sharepoint.com/${id}`, lastModifiedDateTime: '2026-05-04T00:00:00Z', parentReference: { id: parent }, content });
      state.access.set(id, new Set(people));
    },
    remove(id) { state.items.delete(id); state.changes.push({ id, deleted: {} }); },
    // What happens on Microsoft's page: the person signs in and is sent back with a code.
    signInAt(address, personId) {
      const query = new URL(address).searchParams;
      const code = `code-${Math.random()}`;
      state.codes.set(code, { person: state.people.get(personId), nonce: query.get('nonce') });
      return `/auth/callback?${new URLSearchParams({ code, state: query.get('state') })}`;
    },
    close: () => { server.close(); files.close(); },
  };
}
