import assert from "node:assert/strict";
import test from "node:test";
import { registerHooks } from "node:module";
import { captureSnapshot, restoreSnapshot } from "../src/jieba-snapshot.ts";

// The production scheduler uses the current renderer window.
globalThis.window = globalThis;

const page = 65536;
const memory = (initial) => new WebAssembly.Memory({ initial });

await test("the raw Blob keeps the checkpoint when the live engine changes", async () => {
  const source = memory(67);
  const bytes = new Uint8Array(source.buffer);
  bytes[0] = 19;
  bytes[64 * page] = 23;
  bytes[bytes.length - 1] = 41;
  const expected = bytes.slice();
  const entry = await captureSnapshot(source);
  bytes.fill(0);
  assert.equal(entry.format, "raw");
  assert.equal(entry.pages, 67);
  assert.equal(entry.length, expected.length);
  const target = memory(1);
  await restoreSnapshot(target, entry);
  assert.deepEqual(new Uint8Array(target.buffer), expected);
});

await test("invalid format, page count, byte count or Blob fails before growth", async () => {
  const valid = await captureSnapshot(memory(2));
  for (const change of [
    { format: "gzip" },
    { pages: 0 },
    { pages: 1.5 },
    { pages: 65537 },
    { length: 1 },
    { blob: new Uint8Array(valid.length) },
    { blob: new Blob() },
  ]) {
    const target = memory(1);
    await assert.rejects(
      restoreSnapshot(target, { ...valid, ...change }),
      /Invalid/,
    );
    assert.equal(target.buffer.byteLength, page);
  }
});

await test("stream truncation, overflow and read errors reject a partial restoration", async () => {
  for (const fault of ["short", "long", "error"]) {
    class FaultyBlob extends Blob {
      stream() {
        return new ReadableStream({
          start(controller) {
            if (fault === "error") controller.error(new Error("read failed"));
            else {
              controller.enqueue(
                new Uint8Array(page + (fault === "short" ? -1 : 1)),
              );
              controller.close();
            }
          },
        });
      }
    }
    const entry = {
      format: "raw",
      pages: 1,
      length: page,
      blob: new FaultyBlob([new Uint8Array(page)]),
    };
    await assert.rejects(
      restoreSnapshot(memory(1), entry),
      /snapshot|read failed/,
    );
  }
});

async function importWithDeps(path, replacements) {
  const url = new URL(path, import.meta.url).href;
  const hook = registerHooks({
    resolve(specifier, context, nextResolve) {
      const target = context.parentURL === url && replacements[specifier];
      return nextResolve(target || specifier, context);
    },
  });
  try {
    return await import(url);
  } finally {
    hook.deregister();
  }
}

await test("snapshot keys pin the version, binary digest and ordered dictionary arguments", async () => {
  globalThis.__JIEBA_VERSION__ = "2.4.0";
  globalThis.__JIEBA_WASM_SHA256__ = "test-binary-sha";
  try {
    const { snapshotKey } = await importWithDeps("../src/snapshot-store.ts", {
      "./jieba-cache-db": "./jieba-cache-db.ts",
    });
    assert.deepEqual(await snapshotKey([]), [
      "jieba-wasm@2.4.0",
      "test-binary-sha",
      "4f53cda18c2baa0c0354bb5f9a3ecbe5ed12ab4d8e11ba873c2f11161202b945",
    ]);
    const first = ["新词", 12000, "nz"];
    const second = ["三体", null, "n"];
    assert.notDeepEqual(
      await snapshotKey([first, second]),
      await snapshotKey([second, first]),
    );
  } finally {
    delete globalThis.__JIEBA_VERSION__;
    delete globalThis.__JIEBA_WASM_SHA256__;
  }
});

await test("discarding a trapped restore rebuilds with fresh memory and externrefs", async () => {
  const { readFile } = await import("node:fs/promises");
  const {
    default: init,
    cut,
    discardInstance,
  } = await import("jieba-wasm/web");
  const binary = await readFile(
    new URL(
      "../node_modules/jieba-wasm/pkg/web/jieba_rs_wasm_bg.wasm",
      import.meta.url,
    ),
  );
  const module = await WebAssembly.compile(binary);
  try {
    const donor = await init({ module_or_path: module });
    cut("", true);
    const expected = cut("我们中出了一个叛徒", false);
    // A nonempty cut grows the donor's externref table beyond the supported checkpoint.
    const dirty = await captureSnapshot(donor.memory);
    discardInstance();
    const recipient = await init({ module_or_path: module });
    await restoreSnapshot(recipient.memory, dirty);
    assert.throws(() => cut("中", true), WebAssembly.RuntimeError);

    discardInstance();
    const fresh = await init({ module_or_path: module });
    assert.notEqual(fresh.memory, recipient.memory);
    cut("", true);
    assert.deepEqual(cut("我们中出了一个叛徒", false), expected);
  } finally {
    discardInstance();
  }
});

await test("restore releases consumed chunk storage and leaves shared subviews intact", async () => {
  const first = new Uint8Array(page).fill(17);
  const shared = new Uint8Array(page + 2).fill(29);
  class ChunkedBlob extends Blob {
    stream() {
      return new ReadableStream({
        start(controller) {
          controller.enqueue(first);
          controller.enqueue(shared.subarray(1, page + 1));
          controller.close();
        },
      });
    }
  }
  const target = memory(1);
  await restoreSnapshot(target, {
    format: "raw",
    pages: 2,
    length: 2 * page,
    blob: new ChunkedBlob([first, shared.subarray(1, page + 1)]),
  });
  assert.equal(first.buffer.byteLength, 0);
  assert.equal(shared.buffer.byteLength, page + 2);
  const bytes = new Uint8Array(target.buffer);
  assert.equal(bytes[page - 1], 17);
  assert.equal(bytes[page], 29);
});

await test("a rejected snapshot is deleted and replaced from a freshly warmed instance", async (t) => {
  const fixture = new URL("./fixtures/jieba-init.mjs", import.meta.url).href;
  const { reset, calls } = await import(fixture);
  t.mock.method(console, "warn", () => {});
  for (const fault of ["restore", "capture", "save"]) {
    reset(fault);
    const { initJieba, cut } = await importWithDeps(
      `../src/jieba.ts?${fault}`,
      {
        "jieba-wasm/web": fixture,
        "./jieba-snapshot": fixture,
        "./snapshot-store": fixture,
      },
    );
    await initJieba(new ArrayBuffer(0), "新词 8 nz");
    const entry = ["新词", 8, "nz"];
    const recovered = fault === "restore";
    const instance = recovered ? 2 : 1;
    assert.deepEqual(cut("中"), ["中"]);
    assert.deepEqual(calls, [
      ["init", 1],
      ["key", [entry]],
      ...(recovered
        ? [["restore", 1], ["delete"], ["discard", 1], ["init", 2]]
        : []),
      ["prune"],
      ["add", ...entry],
      ["cut", instance, ""],
      ["capture", instance],
      ...(fault === "capture" ? [] : [["save", instance]]),
      ["cut", instance, "中"],
    ]);
  }
});
