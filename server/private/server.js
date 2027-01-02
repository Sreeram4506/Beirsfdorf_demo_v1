// Puts the private version together. Everything it talks to can be replaced in tests.
import { createApp } from '../app.js';
import { createPictureReader } from '../pictures.js';
import { createAudit } from './audit.js';
import { createAppToken, createEntra } from './entra.js';
import { createGraph } from './graph.js';
import { createUserLibrary } from './library.js';
import { createModels } from './models.js';
import { openStore } from './store.js';
import { createSync } from './sync.js';

const SYNC_MAX_WAIT_MS = 5 * 60 * 1000;
const NO_LIMITS = { uploadBytes: 0 }; // Nothing can be uploaded here.

export async function createPrivateApp({ config, db, audit = createAudit(), addresses = {}, log = console }) {
  const { loginUrl, graphUrl } = addresses;
  const baseUrl = graphUrl && `${graphUrl}/v1.0`;
  const models = createModels(config);
  const store = await openStore(db, { models, readPicture: createPictureReader(config.vision) });
  const entra = createEntra({ ...config.entra, appUrl: config.appUrl, audit, loginUrl, graphUrl });
  const sync = createSync({
    store, sites: config.sites, log,
    graph: createGraph({ getToken: createAppToken({ ...config.entra, loginUrl, graphUrl }), baseUrl, maxWaitMs: SYNC_MAX_WAIT_MS }),
  });

  function libraryFor({ session }) {
    const graph = createGraph({ getToken: () => entra.getToken(session), baseUrl });
    return createUserLibrary({ store, models, graph, audit, user: session.userId, session });
  }

  const app = createApp({
    libraryFor, fromSharePoint: true, settings: config.chat, limits: NO_LIMITS,
    access: { hosts: new Set([new URL(config.appUrl).host]), router: entra.router },
  });
  return { app, sync };
}
