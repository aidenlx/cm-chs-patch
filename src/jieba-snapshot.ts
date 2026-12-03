import type { Snapshot } from "./snapshot-store";

const pageBytes = 65536;
const chunkBytes = 4 * 1024 * 1024;
const yieldIntervalMs = 8;

function chunkYielder() {
  let lastYield = performance.now();
  return (more: boolean) => {
    if (!more || performance.now() - lastYield < yieldIntervalMs) return;
    const task =
      window.scheduler?.yield?.() ??
      new Promise<void>((resolve) => window.setTimeout(resolve, 0));
    return task.then(() => {
      lastYield = performance.now();
    });
  };
}

/** The caller holds the engine private until every chunk is immutable. */
export async function captureSnapshot(
  memory: WebAssembly.Memory,
): Promise<Snapshot> {
  const bytes = new Uint8Array(memory.buffer);
  const parts: Blob[] = [];
  const yieldIfDue = chunkYielder();
  for (let pos = 0; pos < bytes.length; pos += chunkBytes) {
    parts.push(new Blob([bytes.subarray(pos, pos + chunkBytes)]));
    const pause = yieldIfDue(pos + chunkBytes < bytes.length);
    if (pause) await pause;
  }
  return {
    format: "raw",
    pages: bytes.length / pageBytes,
    length: bytes.length,
    blob: new Blob(parts),
  };
}

export async function restoreSnapshot(
  memory: WebAssembly.Memory,
  entry: Snapshot,
) {
  const initialPages = memory.buffer.byteLength / pageBytes;
  if (
    entry.format !== "raw" ||
    !Number.isInteger(entry.pages) ||
    entry.pages < initialPages ||
    entry.pages > 65536 ||
    entry.length !== entry.pages * pageBytes ||
    !(entry.blob instanceof Blob) ||
    entry.blob.size !== entry.length
  )
    throw new Error("Invalid jieba snapshot");
  if (entry.pages > initialPages) memory.grow(entry.pages - initialPages);
  const target = new Uint8Array(memory.buffer);
  const reader = entry.blob.stream().getReader();
  let pos = 0;
  const yieldIfDue = chunkYielder();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value.length > target.length - pos)
        throw new Error("Oversized jieba snapshot");
      for (let offset = 0; offset < value.length; offset += chunkBytes) {
        const chunk = value.subarray(offset, offset + chunkBytes);
        target.set(chunk, pos);
        pos += chunk.length;
        const pause = yieldIfDue(pos < target.length);
        if (pause) await pause;
      }
      // Consumed chunks stayed resident until GC, adding ~61 MiB on phones.
      // Detach the backing storage once the entire buffer has been copied.
      const buffer = value.buffer;
      if (
        value.byteOffset === 0 &&
        value.byteLength === buffer.byteLength &&
        buffer instanceof ArrayBuffer &&
        "transfer" in buffer &&
        typeof buffer.transfer === "function"
      )
        buffer.transfer(0);
    }
    if (pos !== target.length) throw new Error("Incomplete jieba snapshot");
  } catch (error) {
    void reader.cancel().catch(() => {});
    throw error;
  } finally {
    reader.releaseLock();
  }
}
