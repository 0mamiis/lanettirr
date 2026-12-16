// Runs the official Nuvio plugin worker bundle (QuickJS sandbox) inside a Node worker thread.
import { parentPort, workerData } from "node:worker_threads";
import fs from "node:fs";
import vm from "node:vm";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
const dir = path.dirname(fileURLToPath(import.meta.url));
globalThis.self = globalThis;
globalThis.require = createRequire(import.meta.url);
globalThis.postMessage = (m) => parentPort.postMessage(m);
const loadedScripts = new Set();
const quickjsScriptPath = path.join(dir, "libs", "quickjs-emscripten.global.js");
let preloadedPluginWorker = typeof workerData?.pluginWorkerCode === "string" ? workerData.pluginWorkerCode : null;
let preloadedQuickjs = typeof workerData?.quickjsCode === "string" ? workerData.quickjsCode : null;
if (workerData && typeof workerData === "object") {
  try { workerData.pluginWorkerCode = null; } catch {}
  try { workerData.quickjsCode = null; } catch {}
}
globalThis.importScripts = (...files) => {
  for (const rel of files) {
    const p = path.join(dir, "libs", path.basename(String(rel)));
    if (loadedScripts.has(p)) continue;
    let src;
    if (p === quickjsScriptPath && preloadedQuickjs !== null) {
      src = preloadedQuickjs;
      preloadedQuickjs = null;
    } else {
      src = fs.readFileSync(p, "utf8");
    }
    vm.runInThisContext(src, { filename: p });
    src = null;
    loadedScripts.add(p);
  }
};
let pluginWorkerSrc = preloadedPluginWorker !== null
  ? preloadedPluginWorker
  : fs.readFileSync(path.join(dir, "plugin-worker.js"), "utf8");
preloadedPluginWorker = null;
vm.runInThisContext(pluginWorkerSrc, { filename: "plugin-worker.js" });
pluginWorkerSrc = null;
// Pre-load and compile QuickJS-WASM during worker boot so "ready" means immediately executable.
globalThis.importScripts("../libs/quickjs-emscripten.global.js");
preloadedQuickjs = null;
if (globalThis.QJS && typeof globalThis.QJS.getQuickJS === "function") {
  await globalThis.QJS.getQuickJS();
}
parentPort.on("message", (data) => {
  try {
    if (typeof globalThis.onmessage === "function") globalThis.onmessage({ data });
  } catch (err) {
    parentPort.postMessage({ type: "error", error: String(err?.message || err || "worker message error") });
  }
});
parentPort.postMessage({ type: "ready" });
