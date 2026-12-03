import { binaryKey, openBinaries, sha256, withDb } from "./jieba-cache-db";
import { deleteBinarySnapshots } from "./snapshot-store";

export function loadWasm(): Promise<ArrayBuffer | null> {
  return withDb(
    openBinaries,
    async (db) => (await db.get("binaries", binaryKey)) ?? null,
  );
}

export async function saveWasm(binary: ArrayBuffer): Promise<void> {
  if ((await sha256(binary)) !== __JIEBA_WASM_SHA256__) {
    throw new Error(
      `The selected file does not match jieba-wasm ${__JIEBA_VERSION__}.`,
    );
  }
  await withDb(openBinaries, (db) => db.put("binaries", binary, binaryKey));
}

export function listWasmVersions(): Promise<string[]> {
  return withDb(openBinaries, (db) => db.getAllKeys("binaries"));
}

export async function deleteWasm(version = binaryKey): Promise<boolean> {
  const existed = await withDb(openBinaries, async (db) => {
    const tx = db.transaction("binaries", "readwrite");
    const found = (await tx.store.count(version)) > 0;
    await tx.store.delete(version);
    await tx.done;
    return found;
  });
  try {
    await deleteBinarySnapshots(version);
  } catch (error) {
    console.warn(
      "Could not remove jieba snapshots for the deleted binary",
      error,
    );
  }
  return existed;
}
