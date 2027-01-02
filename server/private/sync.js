// Keeps the private index in step with the SharePoint sites it was given.
import { ObjectId } from 'mongodb';
import { isJunk } from '../paths.js';
import { createBudget } from '../queue.js';

const PARALLEL_FILES = 3;
const MAX_FILE_BYTES = 200 * 1024 * 1024;
const MAX_TRIES = 5; // How often a file that could not be read is tried again.

// A site is given as an id, or as "company.sharepoint.com:/sites/Name".
const siteAddress = (site) => `/sites/${site}?$select=id,displayName`;
const versionOf = (item) => item.cTag ?? item.file?.hashes?.quickXorHash ?? item.eTag;
const safeName = (name) => String(name).replaceAll('/', '-');

export function createSync({ store, graph, sites, log = console }) {
  const { documents, folders, drives } = store;

  async function readFile(item, driveId, run, tries) {
    const fields = {
      parentId: item.parentReference?.id ?? null, size: item.size ?? 0, webUrl: item.webUrl, uploadedAt: new Date(item.lastModifiedDateTime ?? Date.now()),
      version: versionOf(item), run,
    };
    const target = { driveId, itemId: item.id, name: safeName(item.name) };
    try {
      const buffer = fields.size > MAX_FILE_BYTES ? null : await graph.read(target);
      await store.saveContent({ ...target, fields, buffer });
      const saved = await documents.findOne({ driveId, itemId: item.id });
      const needsRetry = saved.unreadPages > 0 && tries + 1 < MAX_TRIES;
      await documents.updateOne({ _id: saved._id }, { $set: { needsRetry, tries: tries + 1 } });
    } catch (error) {
      if (error.status === 404) return void await store.removeDocuments({ driveId, itemId: item.id });
      log.error('Could not read a SharePoint file:', error.name, error.status ?? '');
      // An older copy stays searchable. The empty version makes the next sync try again.
      await documents.updateOne({ driveId, itemId: item.id }, { $set: { ...target, ...fields, version: null, needsRetry: true, tries: 0 }, $setOnInsert: { status: 'failed', scanned: false, unreadPages: 0, revision: new ObjectId(), embedModel: null } }, { upsert: true });
    }
  }

  async function applyFile(item, driveId, run) {
    const known = await documents.findOne({ driveId, itemId: item.id });
    if (!known || known.needsRetry || known.version !== versionOf(item)) return readFile(item, driveId, run, known?.version === versionOf(item) ? known.tries ?? 0 : 0);
    return documents.updateOne({ _id: known._id }, { $set: { name: safeName(item.name), parentId: item.parentReference?.id ?? null, webUrl: item.webUrl, run } });
  }

  async function applyPage(items, drive, prefix, run) {
    const latest = [...new Map(items.map((item) => [item.id, item])).values()]; // The last mention of an item counts.
    const gone = latest.filter((item) => item.deleted).map((item) => item.id);
    if (gone.length > 0) {
      await store.removeDocuments({ driveId: drive.id, itemId: { $in: gone } });
      await folders.deleteMany({ driveId: drive.id, itemId: { $in: gone } });
    }
    const kept = latest.filter((item) => !item.deleted);
    const newFolders = kept.filter((item) => item.folder || item.root);
    if (newFolders.length > 0) {
      await folders.bulkWrite(newFolders.map((item) => ({ updateOne: {
        filter: { driveId: drive.id, itemId: item.id },
        update: { $set: { name: safeName(item.name), parentId: item.parentReference?.id ?? null, isRoot: Boolean(item.root), run } }, upsert: true,
      } })));
    }
    const files = kept.filter((item) => item.file && !isJunk(item.name));
    const run3 = createBudget(PARALLEL_FILES);
    await Promise.all(files.map((item) => run3(1, () => applyFile(item, drive.id, run))));
    await store.updatePaths(drive.id, prefix, { itemId: { $in: files.map((item) => item.id) } });
  }

  async function syncDrive(drive, prefix) {
    const saved = await drives.findOne({ _id: drive.id });
    let isFull = !saved?.deltaLink;
    const run = new ObjectId();
    let deltaLink;
    async function follow(address) {
      for await (const page of graph.pages(address)) {
        await applyPage(page.value, drive, prefix, run);
        deltaLink = page['@odata.deltaLink'] ?? deltaLink;
      }
    }
    const fromStart = `/drives/${encodeURIComponent(drive.id)}/root/delta`;
    try {
      await follow(saved?.deltaLink ?? fromStart);
    } catch (error) {
      if (error.status !== 410 || isFull) throw error;
      isFull = true; // SharePoint no longer knows where the last sync ended.
      await follow(fromStart);
    }
    if (isFull) {
      await store.removeDocuments({ driveId: drive.id, run: { $ne: run } });
      await folders.deleteMany({ driveId: drive.id, run: { $ne: run } });
    }
    await retryFiles(drive, run);
    await store.updatePaths(drive.id, prefix);
    if (deltaLink) await drives.updateOne({ _id: drive.id }, { $set: { deltaLink } }, { upsert: true });
  }

  async function retryFiles(drive, run) {
    for (const doc of await documents.find({ driveId: drive.id, needsRetry: true, run: { $ne: run } }).toArray()) {
      try {
        const item = await graph.getJson(`/drives/${encodeURIComponent(drive.id)}/items/${encodeURIComponent(doc.itemId)}`);
        await readFile(item, drive.id, run, doc.tries ?? 0);
      } catch (error) {
        if (error.status !== 404) throw error;
        await store.removeDocuments({ _id: doc._id });
      }
    }
  }

  async function findDrives() {
    const found = [];
    for (const site of sites) {
      const { id, displayName } = await graph.getJson(siteAddress(site));
      for await (const { value } of graph.pages(`/sites/${id}/drives?$select=id,name`)) {
        found.push(...value.map((drive) => ({ drive, prefix: [safeName(displayName || 'SharePoint'), safeName(drive.name)] })));
      }
    }
    return found;
  }

  async function syncNow() {
    const found = await findDrives();
    const ids = found.map(({ drive }) => drive.id);
    // A site taken out of the settings leaves the index too.
    await store.removeDocuments({ driveId: { $nin: ids } });
    await Promise.all([folders.deleteMany({ driveId: { $nin: ids } }), drives.deleteMany({ _id: { $nin: ids } })]);
    await store.renewVectors();
    let failures = 0;
    for (const { drive, prefix } of found) {
      await syncDrive(drive, prefix).catch((error) => {
        failures += 1;
        log.error('Could not sync a document library:', error.name, error.status ?? '');
      });
    }
    return { libraries: found.length, failures, files: await documents.countDocuments() };
  }

  let running = null;
  const run = () => { running ??= syncNow().finally(() => { running = null; }); return running; };

  // Syncs now and then again after each pause. Returns a function that stops it.
  function start(everyMs) {
    let timer;
    let stopped = false;
    async function next() {
      try {
        const { libraries, failures, files } = await run();
        log.log(`SharePoint sync finished: ${files} files in ${libraries} libraries, ${failures} libraries failed.`);
      } catch (error) {
        log.error('SharePoint sync failed:', error.name, error.status ?? '');
      }
      if (!stopped) timer = setTimeout(next, everyMs);
    }
    next();
    return async () => { stopped = true; clearTimeout(timer); await running?.catch(() => {}); };
  }

  return { run, start };
}
