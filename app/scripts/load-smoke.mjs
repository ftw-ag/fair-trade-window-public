const base = process.env.LOAD_BASE_URL || 'https://ftw-agent-intents.onrender.com';
const requests = Math.max(1, Number(process.env.LOAD_REQUESTS || 120));
const concurrency = Math.max(1, Math.min(64, Number(process.env.LOAD_CONCURRENCY || 24)));
const paths = ['/health', '/v1/intents?limit=5'];
const latencies = [];
let failures = 0;
let index = 0;

async function worker() {
  while (true) {
    const current = index++;
    if (current >= requests) return;
    const path = paths[current % paths.length];
    const started = performance.now();
    try {
      const response = await fetch(`${base}${path}`, { signal: AbortSignal.timeout(15_000) });
      const body = await response.text();
      if (!response.ok) failures += 1;
      if (path === '/health' && response.ok && !body.includes('"ok":true')) failures += 1;
    } catch {
      failures += 1;
    } finally {
      latencies.push(performance.now() - started);
    }
  }
}

const started = performance.now();
await Promise.all(Array.from({ length: concurrency }, () => worker()));
latencies.sort((a, b) => a - b);
const p = (percent) => latencies[Math.min(latencies.length - 1, Math.floor(latencies.length * percent))] || 0;
const result = {
  base,
  requests,
  concurrency,
  durationMs: Math.round(performance.now() - started),
  failures,
  errorRate: failures / Math.max(1, requests),
  p50Ms: Math.round(p(0.5)),
  p95Ms: Math.round(p(0.95)),
  maxMs: Math.round(latencies[latencies.length - 1] || 0),
};
console.log(JSON.stringify(result, null, 2));
if (result.errorRate > 0.05 || result.p95Ms > 5_000) process.exit(1);
