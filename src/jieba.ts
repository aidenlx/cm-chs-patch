import init, {
  add_word,
  discardInstance,
  cut as jiebaCut,
  cut_for_search as jiebaCutForSearch,
} from "jieba-wasm/web";

import { captureSnapshot, restoreSnapshot } from "./jieba-snapshot";
import {
  deleteSnapshot,
  loadSnapshot,
  pruneOtherSnapshots,
  saveSnapshot,
  snapshotKey,
  type SnapshotKey,
} from "./snapshot-store";

const validateFreq = (freq: string): number | undefined =>
  freq && Number.isInteger(+freq) ? +freq : undefined;
const validateTag = (tag: string): keyof typeof validTags | undefined =>
  tag && Object.hasOwn(validTags, tag)
    ? (tag as keyof typeof validTags)
    : undefined;

let initialized = false;
let initializing: Promise<void> | undefined;

export const initJieba = (
  wasm: Promise<ArrayBuffer> | ArrayBuffer,
  dict?: string,
) =>
  (initializing ??= initializeJieba(wasm, dict).catch((error: unknown) => {
    discardInstance();
    initializing = undefined;
    throw error;
  }));

const initializeJieba = async (
  wasm: Promise<ArrayBuffer> | ArrayBuffer,
  dict?: string,
) => {
  if (initialized) return;
  const binary = await wasm;
  const entries = dictionaryEntries(dict);
  let instance = await init({ module_or_path: binary });
  let key: SnapshotKey | undefined;
  try {
    key = await snapshotKey(entries);
    const entry = await loadSnapshot(key);
    if (entry !== undefined) {
      await restoreSnapshot(instance.memory, entry);
      // Exercise externrefs before publishing a restored engine to synchronous callers.
      const check = jiebaCut("中", true);
      if (check.length !== 1 || check[0] !== "中")
        throw new Error("Invalid restored jieba state");
      initialized = true;
      return;
    }
  } catch (error) {
    console.warn("Could not restore jieba snapshot", error);
    if (key) await deleteSnapshot(key).catch(warnSnapshotUpdate);
    discardInstance();
    instance = await init({ module_or_path: binary });
  }

  if (key) await pruneOtherSnapshots(key).catch(warnSnapshotUpdate);
  for (const [word, freq, tag] of entries) add_word(word, freq, tag);
  jiebaCut("", true);
  if (key) {
    try {
      const snapshot = await captureSnapshot(instance.memory);
      void saveSnapshot(key, snapshot).catch(warnSnapshotUpdate);
    } catch (error) {
      warnSnapshotUpdate(error);
    }
  }
  initialized = true;
};

function warnSnapshotUpdate(error: unknown) {
  console.warn("Could not update jieba snapshot", error);
}

export type DictEntry = [
  word: string,
  freq: number | undefined,
  tag: keyof typeof validTags | undefined,
];

function dictionaryEntries(dict = "") {
  const entries: DictEntry[] = [];
  for (const line of dict.split(/\r?\n/)) {
    const [word, freqOrTag, tag] = line.trim().split(/\s+/);
    if (!word) continue;
    const shortTag = validateTag(freqOrTag);
    entries.push([
      word,
      shortTag ? undefined : validateFreq(freqOrTag),
      shortTag ?? validateTag(tag),
    ]);
  }
  return entries;
}

export const cut = (text: string, hmm = false) => {
  if (!initialized) throw new Error("jieba not loaded");
  return jiebaCut(text, hmm);
};
export const cutForSearch = (text: string, hmm = false) => {
  if (!initialized) throw new Error("jieba not loaded");
  return jiebaCutForSearch(text, hmm);
};

const validTags = {
  n: undefined, // 普通名词
  f: undefined, // 方位名词
  s: undefined, // 处所名词
  t: undefined, // 时间
  nr: undefined, // 人名
  ns: undefined, // 地名
  nt: undefined, // 机构名
  nw: undefined, // 作品名
  nz: undefined, // 其他专名
  v: undefined, // 普通动词
  vd: undefined, // 动副词
  vn: undefined, // 名动词
  a: undefined, // 形容词
  ad: undefined, // 副形词
  an: undefined, // 名形词
  d: undefined, // 副词
  m: undefined, // 数量词
  q: undefined, // 量词
  r: undefined, // 代词
  p: undefined, // 介词
  c: undefined, // 连词
  u: undefined, // 助词
  xc: undefined, // 其他虚词
  w: undefined, // 标点符号
  PER: undefined, // 人名
  LOC: undefined, // 地名
  ORG: undefined, // 机构名
  TIME: undefined, // 时间
};
