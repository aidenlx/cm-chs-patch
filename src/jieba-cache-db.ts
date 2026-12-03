import { openDB, type DBSchema } from "idb";

interface WasmCache extends DBSchema {
  binaries: {
    key: string;
    value: ArrayBuffer;
  };
}

// A fixed database name allows vaults on the same Obsidian origin to reuse it.
const databaseName = "cm-chs-patch-jieba";
export const binaryKey = `jieba-wasm@${__JIEBA_VERSION__}`;

export function openBinaries() {
  return openDB<WasmCache>(databaseName, 1, {
    upgrade(db) {
      db.createObjectStore("binaries");
    },
  });
}

export async function withDb<DB extends { close(): void }, T>(
  open: () => Promise<DB>,
  fn: (db: DB) => Promise<T>,
): Promise<T> {
  const db = await open();
  try {
    return await fn(db);
  } finally {
    db.close();
  }
}

export function binaryExists(version: string) {
  return withDb(
    openBinaries,
    async (db) => (await db.count("binaries", version)) > 0,
  );
}

export async function sha256(data: BufferSource): Promise<string> {
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", data));
  return Array.from(hash, (byte) => byte.toString(16).padStart(2, "0")).join(
    "",
  );
}
