import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const listening = (port) => new Promise((resolve) => {
  const s = net.connect(port, '127.0.0.1', () => { s.destroy(); resolve(true); });
  s.on('error', () => resolve(false));
});
async function freePort() {
  const s = net.createServer();
  await new Promise((r) => s.listen(0, '127.0.0.1', r));
  const { port } = s.address();
  await new Promise((r) => s.close(r));
  return port;
}

test('stop-all stops services started with a relative script name and leaves other processes alone', { skip: process.platform !== 'win32', timeout: 60000 }, async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lanettirr-stop-'));
  const children = [];
  try {
    for (const d of ['scripts', '.runtime', 'svc']) fs.mkdirSync(path.join(root, d));
    fs.copyFileSync('scripts/stop-all.ps1', path.join(root, 'scripts', 'stop-all.ps1'));
    const start = async (script) => {
      const port = await freePort();
      fs.writeFileSync(path.join(root, 'svc', script), "require('net').createServer().listen(" + port + ", '127.0.0.1');");
      const child = spawn('node.exe', [script], { cwd: path.join(root, 'svc'), stdio: 'ignore', windowsHide: true });
      children.push(child);
      for (let i = 0; i < 50 && !(await listening(port)); i++) await sleep(100);
      return { port, pid: child.pid };
    };
    const mega = await start('index.js');
    const unrelated = await start('other.js');
    fs.writeFileSync(path.join(root, '.runtime', 'pids.json'), JSON.stringify({ processes: [
      { name: 'mega-bridge', ...mega },
      { name: 'trhub', ...unrelated }, // recorded PID that now belongs to another program
    ] }));
    const ps = path.join(process.env.WINDIR, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    const out = spawnSync(ps, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(root, 'scripts', 'stop-all.ps1')], { encoding: 'utf8', windowsHide: true });
    assert.equal(out.status, 0, out.stderr);
    await sleep(300);
    assert.equal(alive(mega.pid), false, 'the service is still running');
    assert.equal(alive(unrelated.pid), true, 'an unrelated process was stopped');
  } finally {
    for (const c of children) c.kill();
    await sleep(300);
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
});
