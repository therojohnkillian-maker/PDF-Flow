// Fails the build if a worker bundle comes out empty or truncated (this once shipped a 1-byte Kokoro worker).
import { readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const dir = 'dist/assets';
const files = readdirSync(dir);
const rules = [
  { name: 'Kokoro worker', match: /^kokoro\.worker-.*\.js$/, min: 1_000_000 },
  { name: 'Summary worker', match: /^summary\.worker-.*\.js$/, min: 2_000 },
  { name: 'PDF.js worker', match: /^pdf\.worker\.min-.*\.mjs$/, min: 500_000 },
  { name: 'Piper worker', match: /^piper\.worker-.*\.js$/, min: 100_000 },
  { name: 'Kitten worker', match: /^kitten\.worker-.*\.js$/, min: 100_000 },
];
let failed = false;
for (const r of rules) {
  const f = files.find((n) => r.match.test(n));
  const size = f ? statSync(join(dir, f)).size : 0;
  if (size < r.min) {
    console.error(`check-build: ${r.name} is missing or too small (${f ?? 'not found'}, ${size} bytes; expected at least ${r.min}).`);
    failed = true;
  } else console.log(`check-build: ${r.name} OK (${(size / 1024).toFixed(0)} KB)`);
}
if (!dir || failed) process.exit(1);
