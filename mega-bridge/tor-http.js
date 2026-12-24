"use strict";

const fs = require("fs");
const os = require("os");
const path = require("path");

const DEFAULT_TRACKERS = [
  "udp://tracker.opentrackr.org:1337/announce",
  "udp://open.stealth.si:80/announce",
  "udp://tracker.torrent.eu.org:451/announce",
  "udp://tracker.dler.org:6969/announce",
  "udp://open.demonii.com:1337/announce",
  "udp://exodus.desync.com:6969/announce",
];

const VIDEO_EXT_RE = /\.(mkv|mp4|m4v|mov|avi|webm|ts|m2ts)$/i;
const MIME_BY_EXT = {
  ".mkv": "video/x-matroska",
  ".mp4": "video/mp4",
  ".m4v": "video/mp4",
  ".mov": "video/quicktime",
  ".avi": "video/x-msvideo",
  ".webm": "video/webm",
  ".ts": "video/mp2t",
  ".m2ts": "video/mp2t",
};
const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
  "Access-Control-Allow-Headers": "Range, Origin, Accept",
};

let torrentStreamFn = null;
let loadAttempted = false;
function getTorrentStream() {
  if (!loadAttempted) {
    loadAttempted = true;
    try {
      torrentStreamFn = require("torrent-stream");
    } catch {
      torrentStreamFn = null;
    }
  }
  return torrentStreamFn;
}

// torrent-stream (1.2.x) never downloads a piece twice and exposes no API to forget one. Its
// per-piece state lives in two arrays built with torrent.pieces.map() right after engine.torrent
// is assigned, so capture them there. Returns a function that marks a piece as missing again.
function attachPieceInvalidation(engine) {
  let torrent = engine.torrent;
  let pieces = null;
  let reservations = null;
  let PieceState = null;
  Object.defineProperty(engine, "torrent", {
    configurable: true,
    enumerable: true,
    get: () => torrent,
    set(value) {
      torrent = value;
      const list = value && value.pieces;
      if (!Array.isArray(list)) return;
      list.map = function captureMap(fn, thisArg) {
        const out = Array.prototype.map.call(list, fn, thisArg);
        if (!pieces) {
          pieces = out;
          PieceState = out[0] && out[0].constructor;
        } else {
          reservations = out;
          delete list.map;
        }
        return out;
      };
    },
  });
  return function invalidatePiece(index) {
    if (!pieces || !reservations || !PieceState || !engine.bitfield) return false;
    if (!pieces[index]) {
      const last = torrent.pieces.length - 1;
      const length = index === last ? (torrent.length % torrent.pieceLength) || torrent.pieceLength : torrent.pieceLength;
      pieces[index] = new PieceState(length);
      reservations[index] = [];
      engine.bitfield.set(index, false);
    }
    return true;
  };
}

function createPieceFileStoreFactory(tmpDir, maxCacheBytes, hooks = {}) {
  function PieceFileChunkStore(chunkLength, storeOpts) {
    const pieceLength = Math.max(1, Number(chunkLength) || 1);
    const files = Array.isArray(storeOpts && storeOpts.files) ? storeOpts.files : [];
    const totalLength = files.reduce((sum, f) => sum + (Number(f && f.length) || 0), 0);
    const totalPieces = totalLength > 0 ? Math.ceil(totalLength / pieceLength) : 0;
    const piecesDir = path.join(tmpDir, "pieces");
    const capBytes = Math.max(pieceLength * 8, Number(maxCacheBytes) || (512 * 1024 * 1024));
    const lru = new Map();
    const unlinking = new Map();
    const writing = new Set();
    let totalBytes = 0;
    let writingBytes = 0; // on disk already, but not yet in the LRU
    let closed = false;
    let dirPromise = null;
    if (hooks.onOpen) hooks.onOpen(capBytes);

    function piecePath(index) {
      return path.join(piecesDir, String(index) + ".bin");
    }

    function isPinned(index) {
      if (index <= 1) return true;
      if (totalPieces > 2 && index >= totalPieces - 2) return true;
      return false;
    }

    function ensureDir() {
      if (!dirPromise) {
        dirPromise = fs.promises.mkdir(piecesDir, { recursive: true });
      }
      return dirPromise;
    }

    function evictOverflow(keepIndex) {
      if (totalBytes + writingBytes <= capBytes) return;
      for (const [idx, sz] of lru.entries()) {
        if (totalBytes + writingBytes <= capBytes) break;
        if (idx === keepIndex || isPinned(idx) || (hooks.isProtected && hooks.isProtected(idx))) continue;
        // A piece the engine cannot be told to forget must stay on disk.
        if (hooks.onEvict && hooks.onEvict(idx) === false) continue;
        lru.delete(idx);
        totalBytes = Math.max(0, totalBytes - sz);
        const removal = fs.promises.unlink(piecePath(idx)).catch(() => {}).then(() => {
          if (unlinking.get(idx) === removal) unlinking.delete(idx);
        });
        unlinking.set(idx, removal);
      }
    }

    function forget(index) {
      const sz = lru.get(index);
      if (sz !== undefined) {
        lru.delete(index);
        totalBytes = Math.max(0, totalBytes - sz);
      }
      if (hooks.onEvict) hooks.onEvict(index);
    }

    function whenIdle() {
      return Promise.all([...writing, ...unlinking.values()]);
    }

    return {
      chunkLength: pieceLength,
      put(index, buf, cb) {
        const done = typeof cb === "function" ? cb : () => {};
        if (closed) return process.nextTick(() => done(new Error("Storage is closed")));
        const data = Buffer.isBuffer(buf) ? buf : Buffer.from(buf);
        writingBytes += data.length;
        evictOverflow(index);
        let pending = true;
        const settle = () => {
          if (pending) writingBytes -= data.length;
          pending = false;
        };
        const write = ensureDir()
          .then(() => unlinking.get(index))
          .then(() => {
            if (closed) throw new Error("Storage is closed");
            return fs.promises.writeFile(piecePath(index), data);
          })
          .then(() => {
            settle();
            if (closed) return done(null);
            const prev = lru.get(index) || 0;
            if (prev) {
              lru.delete(index);
              totalBytes = Math.max(0, totalBytes - prev);
            }
            lru.set(index, data.length);
            totalBytes += data.length;
            evictOverflow(index);
            done(null);
          })
          .catch((err) => {
            settle();
            // e.g. disk full: the engine already counts this piece as present.
            if (!closed) forget(index);
            done(err);
          })
          .finally(() => writing.delete(write));
        writing.add(write);
      },
      get(index, opts, cb) {
        let options = opts;
        let callback = cb;
        if (typeof options === "function") {
          callback = options;
          options = null;
        }
        const done = typeof callback === "function" ? callback : () => {};
        if (closed) return process.nextTick(() => done(new Error("Storage is closed")));
        if (lru.has(index)) {
          const sz = lru.get(index);
          lru.delete(index);
          lru.set(index, sz);
        }
        fs.promises.readFile(piecePath(index))
          .then((buf) => {
            const start = (options && Number(options.offset)) || 0;
            const end = options && options.length != null ? start + Number(options.length) : buf.length;
            done(null, start > 0 || end < buf.length ? buf.subarray(start, end) : buf);
          })
          .catch((err) => {
            if (!closed && err && err.code === "ENOENT") forget(index);
            done(err);
          });
      },
      close(cb) {
        closed = true;
        whenIdle().then(() => {
          if (typeof cb === "function") cb(null);
        });
      },
      destroy(cb) {
        closed = true;
        lru.clear();
        totalBytes = 0;
        whenIdle()
          .then(() => fs.promises.rm(piecesDir, { recursive: true, force: true }))
          .catch(() => {})
          .finally(() => {
            if (typeof cb === "function") cb(null);
          });
      },
    };
  }
  PieceFileChunkStore.hooks = hooks;
  return PieceFileChunkStore;
}

function createTorrentHttpBridge(opts = {}) {
  const maxEngines = Math.max(1, Number(opts.maxEngines) || 2);
  const idleTtlMs = Math.max(30000, Number(opts.idleTtlMs) || 2 * 60 * 1000);
  const envCacheMb = Number(process.env.LANETTIRR_TOR_CACHE_MB);
  const defaultCacheMb = Number.isFinite(envCacheMb) && envCacheMb > 0 ? envCacheMb : ((process.platform === "android" || os.totalmem() < 3 * 1024 * 1024 * 1024) ? 192 : 512);
  const maxCacheBytes = Math.max(32 * 1024 * 1024, Number(opts.maxCacheBytes) || (defaultCacheMb * 1024 * 1024));
  const readyTimeoutMs = Math.max(5000, Number(opts.readyTimeoutMs) || 22000);
  const envStallMs = Number(process.env.LANETTIRR_TOR_STREAM_STALL_MS);
  const defaultStallMs = Number.isFinite(envStallMs) && envStallMs > 0 ? envStallMs : 45000;
  const streamStallTimeoutMs = Math.max(25, Number(opts.streamStallTimeoutMs) || defaultStallMs);
  const cacheRoot = opts.cacheRoot ? path.resolve(String(opts.cacheRoot)) : path.join(os.tmpdir(), "lanettirr-tor-http");
  const injectedTorrentStream = typeof opts.torrentStream === "function" ? opts.torrentStream : null;

  const registry = new Map(); // token -> { infoHash, fileIdx, fileName, trackers, sizeBytes, createdAt }
  const engines = new Map();  // infoHash -> { engine, readyPromise, ready, files, lastAccess, tmpDir, activeStreams }
  const registryFile = path.join(cacheRoot, "registry.json");

  function loadPersistedRegistry() {
    try {
      if (!fs.existsSync(registryFile)) return;
      const parsed = JSON.parse(fs.readFileSync(registryFile, "utf8"));
      const entries = Array.isArray(parsed && parsed.entries) ? parsed.entries : [];
      for (const item of entries.slice(-240)) {
        if (!item || typeof item.token !== "string" || !/^[a-f0-9]{40}$/i.test(String(item.infoHash || ""))) continue;
        registry.set(item.token, {
          infoHash: String(item.infoHash).toLowerCase(),
          fileIdx: Number.isInteger(item.fileIdx) && item.fileIdx >= 0 ? item.fileIdx : null,
          fileName: String(item.fileName || "").trim(),
          trackers: normalizeTrackers(item.trackers),
          sizeBytes: Number(item.sizeBytes) || 0,
          createdAt: Number(item.createdAt) || Date.now(),
        });
      }
    } catch {}
  }

  function persistRegistry() {
    try {
      fs.mkdirSync(cacheRoot, { recursive: true });
      const entries = [];
      for (const [token, meta] of registry.entries()) {
        entries.push({ token, infoHash: meta.infoHash, fileIdx: meta.fileIdx, fileName: meta.fileName, trackers: meta.trackers, sizeBytes: meta.sizeBytes, createdAt: meta.createdAt });
      }
      const tmp = registryFile + ".tmp";
      fs.writeFileSync(tmp, JSON.stringify({ entries: entries.slice(-240) }));
      fs.renameSync(tmp, registryFile);
    } catch {}
  }

  function resolveTorrentStreamFn() {
    return injectedTorrentStream || getTorrentStream();
  }

  function isAvailable() {
    return typeof resolveTorrentStreamFn() === "function";
  }

  function removeDirAsync(dirPath) {
    if (!dirPath) return Promise.resolve();
    return fs.promises.rm(dirPath, { recursive: true, force: true }).catch(() => {});
  }

  function isActiveTmpDir(fullPath) {
    const target = path.resolve(fullPath);
    for (const ent of engines.values()) {
      if (ent && ent.tmpDir && path.resolve(ent.tmpDir) === target) return true;
    }
    return false;
  }

  async function sweepOrphanedCacheDirs() {
    try {
      const entries = await fs.promises.readdir(cacheRoot, { withFileTypes: true });
      await Promise.all(entries.map((dirent) => {
        if (!dirent.isDirectory()) return Promise.resolve();
        const fullPath = path.resolve(cacheRoot, dirent.name);
        if (isActiveTmpDir(fullPath)) return Promise.resolve();
        return removeDirAsync(fullPath);
      }));
    } catch {}
  }

  function normalizeTrackers(sources) {
    const out = [];
    const seen = new Set();
    if (Array.isArray(sources)) {
      for (const s of sources) {
        if (typeof s !== "string") continue;
        const tr = s.startsWith("tracker:") ? s.slice(8).trim() : s.trim();
        if (/^(?:udp|https?):\/\//i.test(tr) && !seen.has(tr)) {
          seen.add(tr);
          out.push(tr);
        }
      }
    }
    for (const tr of DEFAULT_TRACKERS) {
      if (!seen.has(tr)) { seen.add(tr); out.push(tr); }
    }
    return out.slice(0, 12);
  }

  function register({ infoHash, fileIdx, fileName, sources, sizeBytes }) {
    const hash = String(infoHash || "").trim().toLowerCase();
    if (!/^[a-f0-9]{40}$/i.test(hash)) return null;
    const idxPart = Number.isInteger(fileIdx) && fileIdx >= 0 ? String(fileIdx) : "auto";
    const token = hash + "_" + idxPart;
    if (registry.size > 240) {
      const oldestKey = registry.keys().next().value;
      if (oldestKey) registry.delete(oldestKey);
    }
    registry.set(token, {
      infoHash: hash,
      fileIdx: Number.isInteger(fileIdx) && fileIdx >= 0 ? fileIdx : null,
      fileName: String(fileName || "").trim(),
      trackers: normalizeTrackers(sources),
      sizeBytes: Number(sizeBytes) || 0,
      createdAt: Date.now(),
    });
    persistRegistry();
    return token;
  }

  function destroyEngine(hash) {
    const entry = engines.get(hash);
    if (!entry) return;
    engines.delete(hash);
    for (const abort of [...entry.streams]) abort();
    try {
      entry.engine.destroy(() => {
        removeDirAsync(entry.tmpDir);
      });
    } catch {
      removeDirAsync(entry.tmpDir);
    }
  }

  function evictIfNeeded(keepHash) {
    if (engines.size < maxEngines) return;
    let victimHash = null;
    let victimTime = Infinity;
    for (const [h, ent] of engines.entries()) {
      if (h === keepHash) continue;
      if (ent.activeStreams > 0) continue;
      if (ent.lastAccess < victimTime) {
        victimTime = ent.lastAccess;
        victimHash = h;
      }
    }
    if (!victimHash) {
      for (const [h, ent] of engines.entries()) {
        if (h === keepHash) continue;
        if (ent.lastAccess < victimTime) {
          victimTime = ent.lastAccess;
          victimHash = h;
        }
      }
    }
    if (victimHash) destroyEngine(victimHash);
  }

  function getOrCreateEngine(meta) {
    const existing = engines.get(meta.infoHash);
    if (existing) {
      existing.lastAccess = Date.now();
      return existing;
    }
    const tsFn = resolveTorrentStreamFn();
    if (!tsFn) throw new Error("torrent-stream unavailable");
    evictIfNeeded(meta.infoHash);
    const tmpDir = path.join(cacheRoot, meta.infoHash.slice(0, 16) + "-" + Date.now().toString(36));
    try { fs.mkdirSync(tmpDir, { recursive: true }); } catch {}
    let magnet = "magnet:?xt=urn:btih:" + meta.infoHash;
    if (meta.fileName) magnet += "&dn=" + encodeURIComponent(meta.fileName.slice(0, 100));
    for (const tr of meta.trackers) magnet += "&tr=" + encodeURIComponent(tr);
    const windows = new Set(); // piece ranges that open responses still have to read
    const storeState = { cap: maxCacheBytes, invalidate: null };
    const storeHooks = {
      onOpen: (cap) => { storeState.cap = cap; },
      isProtected: (index) => {
        for (const w of windows) if (index >= w.from && index <= w.to) return true;
        return false;
      },
      onEvict: (index) => (storeState.invalidate ? storeState.invalidate(index) : false),
    };
    const engine = tsFn(magnet, {
      connections: 60,
      uploads: 2,
      tmp: tmpDir,
      storage: createPieceFileStoreFactory(tmpDir, maxCacheBytes, storeHooks),
      // verify only controls the startup scan of existing files; downloaded pieces are always hash-checked.
      verify: false,
      dht: true,
      tracker: true,
      trackers: meta.trackers,
    });
    storeState.invalidate = attachPieceInvalidation(engine);
    const entry = {
      engine,
      windows,
      storeState,
      streams: new Set(),
      tmpDir,
      ready: false,
      files: [],
      lastAccess: Date.now(),
      activeStreams: 0,
      readyPromise: null,
    };
    entry.readyPromise = new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        if (!entry.ready) reject(new Error("torrent metadata timeout"));
      }, readyTimeoutMs);
      engine.once("ready", () => {
        clearTimeout(timer);
        entry.ready = true;
        entry.files = Array.isArray(engine.files) ? engine.files : [];
        entry.lastAccess = Date.now();
        resolve(entry);
      });
      engine.on("error", (err) => {
        if (!entry.ready) {
          clearTimeout(timer);
          reject(err || new Error("torrent engine error"));
        }
      });
    });
    engines.set(meta.infoHash, entry);
    return entry;
  }

  function pickTargetFile(files, fileIdx) {
    if (!Array.isArray(files) || !files.length) return null;
    if (Number.isInteger(fileIdx) && fileIdx >= 0 && fileIdx < files.length) {
      return files[fileIdx];
    }
    const videoFiles = files.filter(f => VIDEO_EXT_RE.test(f.name || ""));
    const pool = videoFiles.length ? videoFiles : files;
    return pool.slice().sort((a, b) => (b.length || 0) - (a.length || 0))[0] || null;
  }

  async function handleRequest(req, res, token) {
    if (req && req.method === "OPTIONS") {
      res.writeHead(204, CORS_HEADERS);
      res.end();
      return;
    }
    const tok = String(token || "").trim();
    let meta = registry.get(tok);
    if (!meta) {
      const m = /^([a-f0-9]{40})_(\d+|auto)$/i.exec(tok);
      if (m) {
        meta = {
          infoHash: m[1].toLowerCase(),
          fileIdx: m[2] === "auto" ? null : parseInt(m[2], 10),
          fileName: "",
          trackers: DEFAULT_TRACKERS.slice(),
          sizeBytes: 0,
          createdAt: Date.now(),
        };
        if (registry.size > 240) {
          const oldestKey = registry.keys().next().value;
          if (oldestKey) registry.delete(oldestKey);
        }
        registry.set(tok, meta);
      }
    }
    if (!meta) {
      res.writeHead(404, Object.assign({ "Content-Type": "text/plain" }, CORS_HEADERS));
      res.end("Torrent token not found");
      return;
    }
    if (!isAvailable()) {
      res.writeHead(503, Object.assign({ "Content-Type": "text/plain" }, CORS_HEADERS));
      res.end("Local torrent bridge unavailable");
      return;
    }
    let entry;
    try {
      entry = getOrCreateEngine(meta);
      await entry.readyPromise;
    } catch (err) {
      if (entry && !entry.ready) destroyEngine(meta.infoHash);
      if (!res.headersSent) {
        res.writeHead(504, Object.assign({ "Content-Type": "text/plain" }, CORS_HEADERS));
        res.end(String(err && err.message || "Torrent ready failed"));
      }
      return;
    }
    entry.lastAccess = Date.now();
    const file = pickTargetFile(entry.files, meta.fileIdx);
    if (!file || !file.length) {
      res.writeHead(404, Object.assign({ "Content-Type": "text/plain" }, CORS_HEADERS));
      res.end("No playable file in torrent");
      return;
    }
    const total = file.length;
    const ext = path.extname(file.name || "").toLowerCase();
    const mime = MIME_BY_EXT[ext] || "application/octet-stream";

    let start = 0;
    let end = total - 1;
    let status = 200;
    const rangeHdr = req.headers && req.headers.range;
    if (rangeHdr) {
      const m = /^bytes=(\d*)-(\d*)$/i.exec(String(rangeHdr).trim());
      if (m) {
        if (m[1] === "" && m[2] === "") {
          res.writeHead(416, Object.assign({ "Content-Range": "bytes */" + total }, CORS_HEADERS));
          res.end();
          return;
        }
        if (m[1] === "" && m[2] !== "") {
          const suffix = parseInt(m[2], 10);
          if (!Number.isFinite(suffix) || !(suffix > 0)) {
            res.writeHead(416, Object.assign({ "Content-Range": "bytes */" + total }, CORS_HEADERS));
            res.end();
            return;
          }
          start = Math.max(0, total - suffix);
          end = total - 1;
        } else {
          if (m[1] !== "") start = parseInt(m[1], 10);
          if (m[2] !== "") end = parseInt(m[2], 10);
        }
        if (!Number.isFinite(start) || start < 0) start = 0;
        if (!Number.isFinite(end) || end >= total) end = total - 1;
        if (start > end || start >= total) {
          res.writeHead(416, Object.assign({ "Content-Range": "bytes */" + total }, CORS_HEADERS));
          res.end();
          return;
        }
        status = 206;
      }
    }

    const headers = Object.assign({}, CORS_HEADERS, {
      "Content-Type": mime,
      "Accept-Ranges": "bytes",
      "Content-Length": String(end - start + 1),
      "Cache-Control": "no-store",
    });
    if (status === 206) {
      headers["Content-Range"] = "bytes " + start + "-" + end + "/" + total;
    }
    res.writeHead(status, headers);
    if (req.method === "HEAD") {
      res.end();
      return;
    }

    entry.activeStreams++;
    let closed = false;
    let stallTimer = null;
    let rs = null;
    let held = null;
    let prefetch = null;
    // Without a bounded read-ahead the engine downloads the whole range at swarm speed and the
    // store would have to evict pieces that the player has not read yet.
    const pieceLength = Number(entry.engine.torrent && entry.engine.torrent.pieceLength) || 0;
    // A response protects its window and the next one, so all open responses share half the cap.
    const windowShare = () => (pieceLength
      ? Math.max(1, Math.floor(entry.storeState.cap / pieceLength / (4 * Math.max(1, entry.streams.size))))
      : 0);
    let windowPieces = 0;
    let position = start; // next byte to hand to the response
    const fileOffset = Number(file.offset) || 0;
    const pieceOf = (byte) => Math.floor((fileOffset + byte) / pieceLength);
    const windowEnd = (from) => (windowPieces
      ? Math.min(end, (pieceOf(from) + windowPieces) * pieceLength - fileOffset - 1)
      : end);
    const releaseWindow = () => {
      if (held) entry.windows.delete(held);
      held = null;
      if (prefetch) entry.engine.deselect(prefetch.from, prefetch.to, false, prefetch.notify);
      prefetch = null;
    };
    const clearStallTimer = () => {
      if (stallTimer) {
        clearTimeout(stallTimer);
        stallTimer = null;
      }
    };
    const done = () => {
      if (closed) return;
      closed = true;
      clearStallTimer();
      entry.activeStreams = Math.max(0, entry.activeStreams - 1);
      entry.lastAccess = Date.now();
      entry.streams.delete(abort);
      releaseWindow();
      try { rs.destroy(); } catch {}
    };
    // Drop the connection so the player sees a failed transfer and retries the range.
    const abort = () => {
      done();
      try { if (!res.writableEnded) res.destroy(); } catch {}
    };
    const armStallTimer = () => {
      clearStallTimer();
      stallTimer = setTimeout(() => {
        done();
        try { if (!res.writableEnded) res.end(); } catch {}
      }, streamStallTimeoutMs);
      if (stallTimer.unref) stallTimer.unref();
    };
    const onData = (chunk) => {
      position += chunk.length;
      entry.lastAccess = Date.now();
      armStallTimer();
    };
    const openWindow = (from) => {
      releaseWindow();
      windowPieces = windowShare();
      const to = windowEnd(from);
      let next = null;
      if (windowPieces) {
        const nextEnd = to < end ? windowEnd(to + 1) : to;
        held = { from: pieceOf(from), to: pieceOf(nextEnd) };
        entry.windows.add(held);
        if (to < end) next = { from: pieceOf(to + 1), to: pieceOf(nextEnd), notify: () => {} };
      }
      const current = file.createReadStream({ start: from, end: to });
      rs = current;
      if (next) {
        prefetch = next;
        entry.engine.select(next.from, next.to, false, next.notify);
      }
      let ended = false;
      // A replaced stream can still emit a buffered chunk that never reaches the response.
      current.on("data", (chunk) => { if (current === rs) onData(chunk); });
      current.on("end", () => {
        ended = true;
        if (closed || current !== rs) return;
        if (to < end) return openWindow(to + 1);
        done();
        res.end();
      });
      // torrent-stream reports a failed piece read as a bare "close", without "error" or "end".
      current.on("close", () => { if (!ended && !closed && current === rs) abort(); });
      current.on("error", abort);
      current.pipe(res, { end: false });
    };
    // Another response opened: restart this one from its position with a smaller window.
    abort.rebalance = () => {
      if (closed || !rs || position > end || windowShare() >= windowPieces) return;
      const previous = rs;
      previous.unpipe(res);
      openWindow(position);
      previous.destroy();
    };
    entry.streams.add(abort);
    armStallTimer();
    res.on("finish", done);
    res.on("close", () => {
      if (!res.writableEnded) done();
    });
    openWindow(start);
    for (const other of entry.streams) if (other !== abort) other.rebalance();
  }

  loadPersistedRegistry();
  const startupSweepPromise = sweepOrphanedCacheDirs();

  const gcTimer = setInterval(() => {
    const now = Date.now();
    for (const [h, ent] of engines.entries()) {
      if (ent.activeStreams <= 0 && now - ent.lastAccess > idleTtlMs) {
        destroyEngine(h);
      }
    }
  }, 60 * 1000);
  if (gcTimer.unref) gcTimer.unref();

  function getEngineStats() {
    let activeStreams = 0;
    const byHash = {};
    for (const [h, ent] of engines.entries()) {
      activeStreams += ent.activeStreams;
      byHash[h] = { activeStreams: ent.activeStreams, ready: ent.ready, tmpDir: ent.tmpDir };
    }
    return { engineCount: engines.size, activeStreams, byHash };
  }

  function cleanupAll() {
    for (const h of [...engines.keys()]) destroyEngine(h);
  }

  return {
    isAvailable,
    register,
    handleRequest,
    cleanupAll,
    getEngineStats,
    sweepOrphanedCacheDirs,
    startupSweepPromise,
  };
}

module.exports = { createTorrentHttpBridge, createPieceFileStoreFactory, attachPieceInvalidation };
