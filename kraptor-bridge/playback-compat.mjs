import { execFile } from 'node:child_process';
import { pinnedFetch, toPinnedFfmpegUrl } from '../unified/pinned-net.mjs';
const probes = new Map();
const COMPAT_AUDIO = new Set(['aac', 'mp3', 'mp2']);
const COMPAT_H264_PIX_FMT = new Set(['yuv420p', 'yuvj420p']);
function isAllowedLocalCompat(u) {
  const host = String(u.hostname || '').replace(/^\[|\]$/g, '').toLowerCase();
  const port = u.port || (u.protocol === 'https:' ? '443' : '80');
  const bridgePort = String(process.env.BRIDGE_PORT || 7000);
  return (host === '127.0.0.1' || host === 'localhost') && port === bridgePort && /^\/(?:[0-9a-f]{16,}\/)?px(?:\/|$)/.test(String(u.pathname || ''));
}
export function canFastPathPlaylist(text) {
  const clean = String(text || '').replace(/^\uFEFF/, '').trimStart();
  if (!clean.startsWith('#EXTM3U')) return false;
  if (/^#EXT-X-(?:SESSION-)?KEY(?::|\b)/im.test(clean)) return false;
  if (/^#EXT-X-MEDIA:[^\r\n]*\bTYPE=AUDIO\b/im.test(clean)) return false;
  const variants = clean.split(/\r?\n/).filter(l => l.startsWith('#EXT-X-STREAM-INF:'));
  if (!variants.length) return false;
  const codecs = variants.map(l => l.match(/CODECS="([^"]+)"/i)?.[1]);
  return codecs.every(c => c && c.split(',').every(raw => {
    const x = raw.trim();
    if (!/^(avc[13]\.|mp4a\.)/i.test(x)) return false;
    if (/^avc[13]\.6e/i.test(x)) return false;
    return true;
  }));
}
export function isCompatibleFfprobeStreams(streams) {
  if (!Array.isArray(streams)) return false;
  const video = streams.filter(s => s && s.codec_type === 'video');
  const audio = streams.filter(s => s && s.codec_type === 'audio');
  return (
    video.length > 0
    && video.every(s => (
      String(s.codec_name || '').toLowerCase() === 'h264'
      && COMPAT_H264_PIX_FMT.has(String(s.pix_fmt || '').toLowerCase())
    ))
    && audio.every(s => COMPAT_AUDIO.has(String(s.codec_name || '').toLowerCase()))
  );
}
// Prefer original VOD timelines for formats the native player already decodes.
export async function canPlayDirect(url, ffprobe) {
  let parsed;
  try { parsed = new URL(String(url || '').trim()); } catch { return false; }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
  const safeUrl = parsed.href;
  const prior = probes.get(safeUrl);
  if (prior && Date.now() - prior.time < 300000) return prior.promise;
  if (prior) probes.delete(safeUrl);
  const promise = (async () => {
    try {
      const r = await pinnedFetch(safeUrl, { redirect: 'manual', timeoutMs: 10000, maxBytes: 2 * 1024 * 1024, isAllowedLocal: isAllowedLocalCompat });
      if (!r.ok) { try { await r.cancel(); } catch {} return false; }
      const text = await r.text();
      if (!text.replace(/^\uFEFF/, '').trimStart().startsWith('#EXTM3U')) return false;
      if (canFastPathPlaylist(text)) return true;
      const probeTarget = await toPinnedFfmpegUrl(safeUrl, isAllowedLocalCompat);
      if (!probeTarget) return false;
      return await new Promise(resolve => {
        execFile(ffprobe, ['-v','error','-protocol_whitelist','http,https,tcp,tls,crypto','-analyzeduration','1000000','-probesize','1000000','-show_entries','stream=codec_type,codec_name,pix_fmt','-of','json','-i',probeTarget],
          {windowsHide:true, timeout:18000, maxBuffer:1048576}, (error,out) => {
            if(error) return resolve(false);
            try {
              const streams = JSON.parse(out).streams || [];
              resolve(isCompatibleFfprobeStreams(streams));
            }
            catch { resolve(false); }
          });
      });
    } catch { return false; }
  })();
  const now = Date.now();
  for (const [k, v] of probes) { if (now - v.time >= 300000) probes.delete(k); }
  probes.set(safeUrl, { time: now, promise });
  while (probes.size > 100) probes.delete(probes.keys().next().value);
  return promise;
}
export function fixTargetDuration(playlist) {
  if (playlist.includes('#EXT-X-STREAM-INF:')) return playlist;
  const values = [...playlist.matchAll(/^#EXTINF:([\d.]+)/gm)].map(m=>Number(m[1]));
  const current = playlist.match(/^#EXT-X-TARGETDURATION:(\d+)/m);
  if(!values.length || !current) return playlist;
  const target=Math.ceil(values.reduce((m, v) => (v > m ? v : m), 0));
  return target>Number(current[1]) ? playlist.replace(/^#EXT-X-TARGETDURATION:\d+/m,'#EXT-X-TARGETDURATION:'+target) : playlist;
}
export function createMediaCache({maxBytes=64*1024*1024,maxEntries=128,ttl=120000}={}) {
  const entries=new Map(), pending=new Map(); let total=0;
  const evictExpired = (now) => {
    for (const [k, e] of entries) {
      if (now - e.time >= ttl) {
        entries.delete(k);
        total = Math.max(0, total - e.value.body.length);
      }
    }
  };
  return async function get(key,loader) {
    const now = Date.now();
    const old=entries.get(key);
    if(old && now-old.time<ttl)return old.value;
    if(old){entries.delete(key);total=Math.max(0,total-old.value.body.length);}
    if(pending.has(key))return pending.get(key);
    const promise=Promise.resolve().then(loader).then(value=>{
      if(value && value.status===200 && value.body && value.body.length && value.body.length<=maxBytes/2){
        const ts = Date.now();
        evictExpired(ts);
        const prev=entries.get(key);
        if(prev){entries.delete(key);total=Math.max(0,total-prev.value.body.length);}
        while((total+value.body.length>maxBytes || entries.size>=maxEntries) && entries.size){const k=entries.keys().next().value;total=Math.max(0,total-entries.get(k).value.body.length);entries.delete(k);}
        entries.set(key,{time:ts,value});total+=value.body.length;
      }
      return value;
    }).finally(()=>pending.delete(key));
    pending.set(key,promise);return promise;
  };
}
