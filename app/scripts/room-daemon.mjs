// Supervises the room server: if it exits, restart with backoff.
import { spawn } from 'node:child_process';

let child = null;
let stopping = false;
let backoff = 1000;

function start() {
  const started = Date.now();
  child = spawn(process.execPath, ['server/room.mjs'], { stdio: 'inherit' });
  child.on('exit', (code, signal) => {
    if (stopping) return;
    const lived = Date.now() - started;
    backoff = lived > 10_000 ? 1000 : Math.min(backoff * 2, 10_000);
    console.error(`[room-daemon] exited code=${code} signal=${signal}; restarting in ${backoff}ms`);
    setTimeout(start, backoff);
  });
}

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    stopping = true;
    child?.kill(signal);
    setTimeout(() => process.exit(0), 500);
  });
}

start();
