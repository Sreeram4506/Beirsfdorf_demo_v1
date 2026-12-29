import fs from 'node:fs';
import { MongoClient } from 'mongodb';

const DB_NAME = 'crepo';
const LOCAL_PORT = 27180;

// Runs a real MongoDB server on this computer, for use without MONGODB_URI.
async function startLocalServer(dbPath) {
  const { MongoMemoryServer } = await import('mongodb-memory-server-core');
  fs.mkdirSync(dbPath, { recursive: true });
  return MongoMemoryServer.create({ instance: { dbPath, storageEngine: 'wiredTiger', port: LOCAL_PORT, ip: '127.0.0.1' } });
}

export async function connect({ uri, localPath }) {
  const local = uri ? null : await startLocalServer(localPath);
  const client = new MongoClient(uri ?? local.getUri(), { serverSelectionTimeoutMS: 10000, maxPoolSize: 10, maxIdleTimeMS: 60000 });
  const close = async () => {
    await client.close();
    await local?.stop({ doCleanup: false });
  };
  try {
    await client.connect();
    await client.db(DB_NAME).command({ ping: 1 });
  } catch (error) {
    await close();
    throw error;
  }
  return { db: client.db(DB_NAME), close };
}
