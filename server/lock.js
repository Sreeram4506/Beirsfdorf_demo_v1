import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';

const DUPLICATE_KEY = 11000;

// Lets one instance at a time change the library, even when several share the
// database. The lock is renewed while in use and expires if its owner crashes.
export async function createLock(db, { leaseMs = 30000, retryMs = 100 } = {}) {
  const locks = db.collection('locks');
  const _id = 'library';
  await locks.updateOne({ _id }, { $setOnInsert: { expiresAt: new Date(0) } }, { upsert: true })
    .catch((error) => { if (error.code !== DUPLICATE_KEY) throw error; });

  // Uses the database's clock, because instances' clocks can differ.
  const lease = [{ $set: { expiresAt: { $add: ['$$NOW', leaseMs] } } }];
  const take = (owner) => locks.updateOne({ _id, $expr: { $lt: ['$expiresAt', '$$NOW'] } }, [{ $set: { owner } }, ...lease]);

  return async function withLock(work) {
    const owner = randomUUID();
    while ((await take(owner)).matchedCount === 0) await sleep(retryMs);
    const renewal = setInterval(() => {
      locks.updateOne({ _id, owner }, lease).catch((error) => console.error('Could not renew the library lock:', error.name));
    }, leaseMs / 3);
    try {
      return await work();
    } finally {
      clearInterval(renewal);
      // If this fails, the lock expires by itself.
      await locks.updateOne({ _id, owner }, { $set: { expiresAt: new Date(0) } })
        .catch((error) => console.error('Could not release the library lock:', error.name));
    }
  };
}
