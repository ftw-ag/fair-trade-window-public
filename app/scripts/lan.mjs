/**
 * One-command laptop + phone test.
 * Starts the room server and Vite, prints the LAN URL and a QR code.
 */
import { spawn } from 'node:child_process';
import { networkInterfaces } from 'node:os';
import { createServer } from 'node:net';
import qrcode from 'qrcode-terminal';

const entries = Object.entries(networkInterfaces());
const preferred = entries.find(([name]) => name === 'en0')?.[1] ?? entries.flatMap(([, nets]) => nets ?? []);
const lan = preferred.find((n) => n && n.family === 'IPv4' && !n.internal)?.address;

if (!lan) {
  console.error('No LAN IPv4 address found. Connect to Wi-Fi first.');
  process.exit(1);
}

function portFree(port) {
  return new Promise((resolve) => {
    const probe = createServer();
    probe.once('error', () => resolve(false));
    probe.once('listening', () => probe.close(() => resolve(true)));
    probe.listen(port, '127.0.0.1');
  });
}

for (const [port, label] of [
  [5173, 'Vite'],
  [8787, 'room server'],
]) {
  if (!(await portFree(port))) {
    console.error(`
${label} port ${port} is already in use.`);
    console.error(`Stop that process, then rerun: npm run lan
`);
    process.exit(1);
  }
}

const appUrl = `http://${lan}:5173`;
const roomUrl = `ws://${lan}:8787`;

console.log('\n──────────────────────────────────────────────');
console.log(`  Laptop:  http://127.0.0.1:5173`);
console.log(`  Phone:   ${appUrl}`);
console.log(`  Room:    ${roomUrl}`);
console.log('  Phone: open the QR inside the Sui Wallet mobile in-app browser.');
console.log('──────────────────────────────────────────────\n');
qrcode.generate(appUrl, { small: true });

const children = [
  spawn(process.execPath, ['server/room.mjs'], { stdio: 'inherit' }),
  spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--host', '::', '--port', '5173', '--strictPort'], {
    stdio: 'inherit',
  }),
];

let stopping = false;
function stop(code = 0) {
  if (stopping) return;
  stopping = true;
  for (const child of children) child.kill('SIGTERM');
  setTimeout(() => process.exit(code), 300);
}

process.on('SIGINT', () => stop(0));
process.on('SIGTERM', () => stop(0));
for (const child of children) {
  child.on('exit', (code) => {
    if (code && !stopping) stop(code);
  });
}
