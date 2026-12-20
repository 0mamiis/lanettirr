import {wrapNativeProvider} from './native-special-guard.mjs';
import {promises as dns} from 'node:dns';
import net from 'node:net';
import {pinnedFetch} from '../unified/pinned-net.mjs';
export const NATIVE_REPOS={
 anthology:'https://raw.githubusercontent.com/falsisdev/anthology/main/manifest.json',
 tapframe:'https://raw.githubusercontent.com/phisher98/nuvio-providers/main/manifest.json',
 eclipsia:'https://raw.githubusercontent.com/ItsMe-95fx/eclipsia-nuvio/main/manifest.json',
 sinewix:'https://raw.githubusercontent.com/tcl-iffalcon/PrometheusTV/main/manifest.json',
};
const cache=new Map();
function parseIPv6(ip){
 let s=String(ip||'').replace(/^\[|\]$/g,'').toLowerCase().split('%')[0];
 if(!s)return null;
 const lc=s.lastIndexOf(':');
 if(lc!==-1&&s.slice(lc+1).includes('.')){
  const v4=s.slice(lc+1);
  if(!net.isIPv4(v4))return null;
  const [a,b,c,d]=v4.split('.').map(Number);
  s=s.slice(0,lc+1)+((a<<8)|b).toString(16)+':'+((c<<8)|d).toString(16);
 }
 const parts=s.split('::');
 if(parts.length>2)return null;
 const left=parts[0]?parts[0].split(':'):[];
 const right=parts.length===2&&parts[1]?parts[1].split(':'):[];
 const missing=parts.length===2?8-(left.length+right.length):0;
 if(missing<0||(parts.length===1&&left.length!==8))return null;
 const full=[...left,...Array(missing).fill('0'),...right];
 if(full.length!==8)return null;
 const words=[];
 for(const w of full){if(!/^[0-9a-f]{1,4}$/.test(w))return null;words.push(parseInt(w,16));}
 return words;
}
function isPrivateIp(ip){
 const clean=String(ip||'').replace(/^\[|\]$/g,'').toLowerCase().split('%')[0];
 if(net.isIPv4(clean)){
  const [a,b,c]=clean.split('.').map(Number);
  return a===10||a===127||a===0||(a===169&&b===254)||(a===172&&b>=16&&b<=31)||(a===192&&b===168)||(a===192&&b===0&&(c===0||c===2))||(a===198&&(b===18||b===19))||(a===198&&b===51&&c===100)||(a===203&&b===0&&c===113)||(a===100&&b>=64&&b<=127)||a>=224;
 }
 const w=parseIPv6(clean);
 if(!w)return true;
 const [g0,g1,g2,g3,g4,g5,g6,g7]=w;
 if(g0===0&&g1===0&&g2===0&&g3===0&&g4===0&&g5===0)return true;
 if(g0===0&&g1===0&&g2===0&&g3===0&&g4===0&&g5===0xffff)return isPrivateIp([(g6>>8)&255,g6&255,(g7>>8)&255,g7&255].join('.'));
 if(g0===0&&g1===0&&g2===0&&g3===0&&g4===0xffff&&g5===0)return true;
 if(g0===0x0064&&g1===0xff9b&&((g2===0&&g3===0&&g4===0&&g5===0)||g2===0x0001))return true;
 if(g0===0x0100&&g1===0&&g2===0&&g3===0)return true;
 if(g0===0x2002)return true;
 if(g0===0x2001&&(g1===0x0000||g1===0x0db8))return true;
 if((g0&0xfe00)===0xfc00||(g0&0xffc0)===0xfe80||(g0&0xffc0)===0xfec0||(g0&0xff00)===0xff00)return true;
 return false;
}
export async function resolveSafeScraperUrl(filename,upstream){
 const base=new URL(upstream);
 const target=new URL(String(filename||''),base);
 if(target.protocol!=='http:'&&target.protocol!=='https:')throw Error('invalid scraper scheme');
 if(target.origin!==base.origin)throw Error('cross-origin scraper url blocked');
 const host=target.hostname.replace(/^\[|\]$/g,'');
 if(net.isIP(host)){if(isPrivateIp(host))throw Error('blocked private address');return target.href;}
 const answers=await dns.lookup(host,{all:true});
 if(!answers.length||answers.some(a=>isPrivateIp(a.address)))throw Error('blocked private address');
 return target.href;
}
async function get(url){
 const old=cache.get(url);if(old&&Date.now()-old.time<3600000)return old.text;
 try{const r=await pinnedFetch(url,{timeoutMs:18000,maxRedirects:5,maxBytes:5*1024*1024});if(!r.ok){await r.cancel();throw Error('upstream HTTP '+r.status);}const text=await r.text();cache.set(url,{time:Date.now(),text});while(cache.size>100)cache.delete(cache.keys().next().value);return text;}
 catch(e){if(old)return old.text;throw e;}
}
export async function nativeRepoResponse(route,req,res){
 const m=route.match(/^\/native\/(anthology|tapframe|eclipsia|sinewix)\/(manifest\.json|providers\/([^/]+)\.js)$/);
 if(!m)return false;
 const upstream=NATIVE_REPOS[m[1]],headers={'access-control-allow-origin':'*','cache-control':'no-cache'};
 try{
  const manifest=JSON.parse(await get(upstream));
  if(m[2]==='manifest.json'){
   const output={...manifest,version:String(manifest.version||'1.0.0')+'-special1',scrapers:(manifest.scrapers||[]).map((s,i)=>({...s,version:String(s.version||'1.0.0')+'-special1',filename:'providers/'+i+'.js'}))};
   res.writeHead(200,{...headers,'content-type':'application/json; charset=utf-8'});res.end(JSON.stringify(output));
  }else{
   const scraper=manifest.scrapers[Number(m[3])];
   if(!scraper?.filename){res.writeHead(404,headers);res.end();return true;}
   const safeHref=await resolveSafeScraperUrl(scraper.filename,upstream);
   const code=wrapNativeProvider(await get(safeHref));
   res.writeHead(200,{...headers,'content-type':'application/javascript; charset=utf-8'});res.end(code);
  }
 }catch(e){const status=/blocked|invalid/i.test(String(e.message))?403:502;res.writeHead(status,{...headers,'content-type':'application/json'});res.end(JSON.stringify({error:String(e.message)}));}
 return true;
}
