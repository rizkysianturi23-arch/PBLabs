import { spawn, spawnSync } from 'node:child_process';
import net from 'node:net';
import { resolve, join } from 'node:path';

const root = process.cwd();
const prefix = process.env.PREFIX || '/data/data/com.termux/files/usr';
const dataDir = join(prefix, 'var/lib/postgresql');
const pgCtl = join(prefix, 'bin/pg_ctl');
const pgReady = join(prefix, 'bin/pg_isready');

function run(file, args) {
  return spawnSync(file, args, { stdio: 'inherit', env: process.env });
}

async function waitPort(port, timeout = 120000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const ok = await new Promise(resolvePromise => {
      const socket = net.connect(port, '127.0.0.1');
      socket.setTimeout(700);
      socket.once('connect', () => { socket.destroy(); resolvePromise(true); });
      socket.once('error', () => resolvePromise(false));
      socket.once('timeout', () => { socket.destroy(); resolvePromise(false); });
    });
    if (ok) return;
    await new Promise(r => setTimeout(r, 500));
  }
  throw new Error(`Port ${port} belum aktif setelah menunggu.`);
}

console.log('[one] Memeriksa PostgreSQL...');
const status = spawnSync(pgCtl, ['status', '-D', dataDir], { stdio: 'ignore' });
if (status.status !== 0) {
  console.log('[one] Menyalakan PostgreSQL lokal...');
  const started = run(pgCtl, ['-D', dataDir, '-l', join(dataDir, 'postgres.log'), 'start']);
  if (started.status !== 0) process.exit(1);
}
let ready = false;
for (let i = 0; i < 40; i++) {
  const r = spawnSync(pgReady, ['-h', '127.0.0.1', '-p', '5433', '-d', 'pblabs'], { stdio: 'ignore' });
  if (r.status === 0) { ready = true; break; }
  await new Promise(r => setTimeout(r, 500));
}
if (!ready) {
  console.error('[one] PostgreSQL belum menerima koneksi di port 5433.');
  process.exit(1);
}
console.log('[one] PostgreSQL aktif.');

const supervisor = spawn(process.execPath, [
  resolve(root, 'scripts/prod-all.mjs'), ...process.argv.slice(2)
], {
  cwd: root,
  env: { ...process.env, PB_PUBLIC_ASSETS: '1' },
  stdio: 'inherit'
});

let tunnel;
let stopping = false;
function shutdown() {
  if (stopping) return;
  stopping = true;
  console.log('\n[one] Menghentikan frontend, backend, dan Cloudflare...');
  if (tunnel) tunnel.kill('SIGTERM');
  supervisor.kill('SIGINT');
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

supervisor.on('exit', (code) => {
  if (!stopping) {
    stopping = true;
    if (tunnel) tunnel.kill('SIGTERM');
    process.exitCode = code ?? 1;
  }
});

try {
  console.log('[one] Menunggu frontend di port 8000...');
  await waitPort(Number(process.env.PB_WEB_PORT) || 8000);
  if (stopping) process.exit(0);
  console.log('[one] Menyalakan Cloudflare Quick Tunnel...');
  tunnel = spawn('cloudflared', [
    'tunnel', '--protocol', 'http2', '--url',
    `http://127.0.0.1:${Number(process.env.PB_WEB_PORT) || 8000}`
  ], { cwd: root, stdio: 'inherit' });
  tunnel.on('error', e => console.error('[one] Cloudflare gagal:', e.message));
  tunnel.on('exit', (code) => {
    if (!stopping) console.log(`[one] Cloudflare berhenti (code=${code}).`);
  });
} catch (e) {
  console.error('[one]', e.message);
  shutdown();
  process.exitCode = 1;
}
