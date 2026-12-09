// Her torrent parcasini ayri kucuk dosyaya yazar: diskte sadece gercekten inen parcalar yer tutar
// (varsayilan depo dosyayi tam boyutta ayirir ve dev torrentlerde diski doldurur).
import fs from 'node:fs';
import path from 'node:path';

export function makePieceStore(root) {
  const resolvedRoot = path.resolve(root);
  return class PieceStore {
    constructor(chunkLength, opts = {}) {
      this.chunkLength = Number(chunkLength);
      this.length = Number(opts.length) || Infinity;
      if (this.length !== Infinity) { this.lastChunkLength = (this.length % this.chunkLength) || this.chunkLength; this.lastChunkIndex = Math.ceil(this.length / this.chunkLength) - 1; }
      const rawId = (opts.torrent && opts.torrent.infoHash) || String(opts.name || 'x');
      let id = String(rawId).replace(/[^\w.-]+/g, '_').replace(/^\.+/, '');
      if (!id || id === '.' || id === '..') id = 'x';
      const targetDir = path.resolve(resolvedRoot, id);
      if (!targetDir.startsWith(resolvedRoot + path.sep)) throw new Error('Invalid store directory');
      this.dir = targetDir;
      fs.mkdirSync(this.dir, { recursive: true });
      this.closed = false;
    }
    put(index, buf, opts, cb) {
      if (typeof opts === 'function') cb = opts;
      cb = cb || (() => {});
      if (this.closed) return queueMicrotask(() => cb(new Error('Storage is closed')));
      if (!Number.isInteger(index) || index < 0) return queueMicrotask(() => cb(new Error('Invalid chunk index')));
      const last = index === this.lastChunkIndex;
      if (last && buf.length !== this.lastChunkLength) return queueMicrotask(() => cb(new Error('Last chunk length must be ' + this.lastChunkLength)));
      if (!last && buf.length !== this.chunkLength) return queueMicrotask(() => cb(new Error('Chunk length must be ' + this.chunkLength)));
      const finalPath = path.join(this.dir, String(index));
      const tmpPath = finalPath + '.' + process.pid + '.' + Math.random().toString(36).slice(2) + '.tmp';
      fs.writeFile(tmpPath, buf, (we) => {
        if (we) { fs.unlink(tmpPath, () => {}); return cb(we); }
        const doRename = (attempt) => {
          fs.rename(tmpPath, finalPath, (re) => {
            if (!re) return cb(null);
            if ((re.code === 'EPERM' || re.code === 'EBUSY' || re.code === 'EACCES') && attempt < 4) {
              return setTimeout(() => doRename(attempt + 1), 20 * (attempt + 1));
            }
            fs.unlink(tmpPath, () => {});
            cb(re);
          });
        };
        doRename(0);
      });
    }
    get(index, opts, cb) {
      if (typeof opts === 'function') { cb = opts; opts = null; }
      cb = cb || (() => {});
      if (this.closed) return queueMicrotask(() => cb(new Error('Storage is closed')));
      if (!Number.isInteger(index) || index < 0) return queueMicrotask(() => cb(new Error('Invalid chunk index')));
      fs.readFile(path.join(this.dir, String(index)), (e, buf) => {
        if (e) { const err = new Error('Chunk not found'); err.notFound = true; return cb(err); }
        const o = (opts && opts.offset) || 0, len = (opts && opts.length !== undefined) ? opts.length : (buf.length - o);
        cb(null, (o !== 0 || len !== buf.length) ? buf.subarray(o, o + len) : buf);
      });
    }
    close(cb) { this.closed = true; (cb || (() => {}))(null); }
    destroy(cb) {
      this.closed = true;
      if (!path.resolve(this.dir).startsWith(resolvedRoot + path.sep)) return queueMicrotask(() => (cb || (() => {}))(null));
      fs.rm(this.dir, { recursive: true, force: true }, () => (cb || (() => {}))(null));
    }
  };
}
