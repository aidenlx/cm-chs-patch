import { openDB, type DBSchema } from "idb";
import { binaryExists, binaryKey, sha256, withDb } from "./jieba-cache-db";
import type { DictEntry } from "./jieba";

export interface Snapshot {
  format: "raw";
  length: number;
  pages: number;
  blob: Blob;
}

export type SnapshotKey = [
  version: string,
  binaryHash: string,
  dictionaryHash: string,
];

interface SnapshotCache extends DBSchema {
  snapshots: { key: SnapshotKey; value: Snapshot };
}

function openSnapshots() {
  return openDB<SnapshotCache>("cm-chs-patch-jieba-snapshot", 1, {
    upgrade(db) {
      db.createObjectStore("snapshots");
    },
  });
}

export async function snapshotKey(
  entries: readonly DictEntry[],
): Promise<SnapshotKey> {
  const dictionary = new TextEncoder().encode(JSON.stringify(entries));
  return [binaryKey, __JIEBA_WASM_SHA256__, await sha256(dictionary)];
}

export function loadSnapshot(key: SnapshotKey) {
  return withDb(openSnapshots, (db) => db.get("snapshots", key));
}

export function deleteSnapshot(key: SnapshotKey) {
  return withDb(openSnapshots, (db) => db.delete("snapshots", key));
}

function binaryPrefixRange(version: string) {
  return IDBKeyRange.bound([version], [version, []]);
}

export function deleteBinarySnapshots(version: string) {
  return withDb(openSnapshots, (db) =>
    db.delete("snapshots", binaryPrefixRange(version)),
  );
}

export function pruneOtherSnapshots(key: SnapshotKey) {
  return withDb(openSnapshots, async (db) => {
    const tx = db.transaction("snapshots", "readwrite");
    await Promise.all([
      tx.store.delete(IDBKeyRange.upperBound(key, true)),
      tx.store.delete(IDBKeyRange.lowerBound(key, true)),
      tx.done,
    ]);
  });
}

export async function saveSnapshot(key: SnapshotKey, entry: Snapshot) {
  const [version] = key;
  if (!(await binaryExists(version))) return;
  await withDb(openSnapshots, async (db) => {
    const tx = db.transaction("snapshots", "readwrite");
    // Another vault can save a different dictionary after miss-side pruning.
    await Promise.all([tx.store.clear(), tx.store.put(entry, key), tx.done]);
  });
  // Uninstall can finish between the existence check and opening the sidecar.
  if (!(await binaryExists(version))) await deleteBinarySnapshots(version);
}
