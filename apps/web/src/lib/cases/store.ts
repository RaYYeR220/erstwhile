'use client';

import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { CaseRecord } from './types';

interface Schema extends DBSchema {
  cases: { key: string; value: CaseRecord; indexes: { createdAt: string } };
  files: { key: string; value: Blob };
}

let db: Promise<IDBPDatabase<Schema>> | null = null;

/** Everything about a case, including the evidence file, stays in this browser's IndexedDB. */
function open() {
  db ??= openDB<Schema>('erstwhile', 1, {
    upgrade(d) {
      const cases = d.createObjectStore('cases', { keyPath: 'id' });
      cases.createIndex('createdAt', 'createdAt');
      d.createObjectStore('files');
    },
  });
  return db;
}

export async function listCases(): Promise<CaseRecord[]> {
  return (await (await open()).getAllFromIndex('cases', 'createdAt')).reverse();
}

export async function getCase(id: string): Promise<CaseRecord | undefined> {
  return (await open()).get('cases', id);
}

export async function putCase(c: CaseRecord): Promise<void> {
  await (await open()).put('cases', c);
}

export async function putFile(id: string, file: Blob): Promise<void> {
  await (await open()).put('files', file, id);
}

export async function getFile(id: string): Promise<Uint8Array | null> {
  const blob = await (await open()).get('files', id);
  return blob ? new Uint8Array(await blob.arrayBuffer()) : null;
}

export async function deleteCase(id: string): Promise<void> {
  const d = await open();
  await d.delete('cases', id);
  await d.delete('files', id);
}
