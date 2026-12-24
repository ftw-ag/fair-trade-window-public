import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const roots = [join(appDir, 'src'), join(appDir, 'server')];
const dangerous = [
  ['dangerouslySetInnerHTML', /dangerouslySetInnerHTML/],
  ['innerHTML assignment', /\.innerHTML\s*=/],
  ['outerHTML assignment', /\.outerHTML\s*=/],
  ['eval', /\beval\s*\(/],
  ['new Function', /new Function\s*\(/],
  ['document.write', /document\.write\s*\(/],
];
let failures = 0;
function walk(dir) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    const stat = statSync(path);
    if (stat.isDirectory()) { walk(path); continue; }
    if (!/\.(ts|tsx|mjs|js)$/.test(name)) continue;
    const text = readFileSync(path, 'utf8');
    for (const [label, pattern] of dangerous) {
      if (pattern.test(text)) {
        console.error(`FAIL ${label}: ${path}`);
        failures += 1;
      }
    }
  }
}
for (const root of roots) {
  try { walk(root); } catch { /* optional root */ }
}
if (failures) process.exit(1);
console.log('content safety scan: passed');
