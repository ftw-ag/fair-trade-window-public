import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';

const DIR = 'dist/assets';
const LIMITS = {
  js: Number(process.env.BUNDLE_JS_KB ?? 400) * 1024,
  css: Number(process.env.BUNDLE_CSS_KB ?? 70) * 1024,
};

const totals = { js: 0, css: 0 };
const rows = [];
for (const name of readdirSync(DIR)) {
  if (!/\.(js|css)$/.test(name)) continue;
  const kind = name.endsWith('.css') ? 'css' : 'js';
  const file = join(DIR, name);
  const size = statSync(file).size ? gzipSync(readFileSync(file)).length : 0;
  totals[kind] += size;
  rows.push({ name, kind, kb: size / 1024 });
}

console.log('Bundle budget (gzip)');
for (const row of rows.sort((a, b) => b.kb - a.kb)) {
  console.log(`  ${row.kb.toFixed(1).padStart(7)} kB  ${row.kind}  ${row.name}`);
}
console.log(`  TOTAL   ${(totals.js / 1024).toFixed(1)} kB js / ${(totals.css / 1024).toFixed(1)} kB css`);

let failed = false;
if (totals.js > LIMITS.js) {
  console.error(`JS budget exceeded: ${(totals.js / 1024).toFixed(1)} kB > ${LIMITS.js / 1024} kB`);
  failed = true;
}
if (totals.css > LIMITS.css) {
  console.error(`CSS budget exceeded: ${(totals.css / 1024).toFixed(1)} kB > ${LIMITS.css / 1024} kB`);
  failed = true;
}
if (failed) process.exit(1);
