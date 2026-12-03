// Dependencies for exercising the real initJieba state machine in isolation.
export const calls = [];
let instance = 0;
let failure;
export function reset(failAt) {
  instance = 0;
  failure = failAt;
  calls.length = 0;
}
export default function init() {
  calls.push(["init", ++instance]);
  return { memory: instance };
}
export function discardInstance() {
  calls.push(["discard", instance]);
}
export function add_word(...entry) {
  calls.push(["add", ...entry]);
}
export function cut(text) {
  calls.push(["cut", instance, text]);
  return [text];
}
export { cut as cut_for_search };
export function snapshotKey(entries) {
  calls.push(["key", entries]);
  return ["version", "binary", "dictionary"];
}
export function loadSnapshot() {
  return failure === "restore" ? {} : undefined;
}
export async function deleteSnapshot() {
  calls.push(["delete"]);
}
export async function pruneOtherSnapshots() {
  calls.push(["prune"]);
}
export function restoreSnapshot(memory) {
  calls.push(["restore", memory]);
  throw new Error("bad snapshot");
}
export function captureSnapshot(memory) {
  calls.push(["capture", memory]);
  if (failure === "capture") throw new Error("capture failed");
  return { memory };
}
export async function saveSnapshot(_key, snapshot) {
  calls.push(["save", snapshot.memory]);
  if (failure === "save") throw new Error("save failed");
}
