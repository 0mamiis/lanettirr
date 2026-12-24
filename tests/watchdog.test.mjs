import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
async function freePort() {
  const s = net.createServer();
  await new Promise((r) => s.listen(0, '127.0.0.1', r));
  const { port } = s.address();
  await new Promise((r) => s.close(r));
  return port;
}

test('the Windows watchdog restarts only the service that died', { skip: process.platform !== 'win32', timeout: 60000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lanettirr-wd-'));
  const body = fs.readFileSync('scripts/start-all.ps1', 'utf8').match(/\$wdBody = @'\r?\n([\s\S]*?)\r?\n'@/)[1];
  const wdFile = path.join(dir, 'watchdog.ps1');
  const specFile = path.join(dir, 'specs.json');
  const pidFile = path.join(dir, 'pids.json');
  fs.writeFileSync(wdFile, body);
  fs.writeFileSync(path.join(dir, 'svc.js'), "require('net').createServer().listen(Number(process.argv[2]), '127.0.0.1');");
  const specs = [];
  for (const name of ['one', 'two']) {
    const port = await freePort();
    const args = ['svc.js', String(port)];
    const child = spawn(process.execPath, args, { cwd: dir, stdio: 'ignore', windowsHide: true });
    specs.push({ name, port, pid: child.pid, filePath: process.execPath, args, workDir: dir, outLog: path.join(dir, name + '.out'), errLog: path.join(dir, name + '.err') });
  }
  fs.writeFileSync(specFile, JSON.stringify(specs));
  fs.writeFileSync(pidFile, JSON.stringify({ processes: specs.map(({ name, port, pid }) => ({ name, port, pid })), updatedAt: '' }));
  const ps = path.join(process.env.WINDIR, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const wd = spawn(ps, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', wdFile, '-SpecFile', specFile, '-PidFile', pidFile], { stdio: 'ignore', windowsHide: true });
  const read = (file) => { try { return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')); } catch { return null; } };
  let tracked = specs.map((s) => s.pid);
  try {
    process.kill(specs[1].pid);
    const end = Date.now() + 35000;
    let now = null;
    while (Date.now() < end) {
      now = read(pidFile)?.processes;
      if (now && now[1].pid !== specs[1].pid) break;
      await sleep(300);
    }
    tracked = tracked.concat(now.map((p) => p.pid));
    assert.notEqual(now[1].pid, specs[1].pid, 'the dead service was not restarted');
    assert.ok(alive(now[1].pid));
    assert.equal(now[0].pid, specs[0].pid);
    assert.ok(alive(specs[0].pid));
    assert.deepEqual(read(specFile).map((s) => s.pid), now.map((p) => p.pid));
  } finally {
    wd.kill();
    for (const pid of new Set(tracked)) { try { process.kill(pid); } catch {} }
    await sleep(500);
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
});
