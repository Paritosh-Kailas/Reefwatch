/**
 * CI / build guard: fails if demo, mock, illustrative, or fabricated data strings
 * appear in client/src or server/ source files.
 * Usage: node scripts/check-no-demo-data.js
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const SCAN_DIRS = [path.join(ROOT, 'client', 'src'), path.join(ROOT, 'server')];
const IGNORE_DIRS = new Set(['node_modules', 'dist', '.git', 'uploads']);
const EXTS = new Set(['.js', '.jsx', '.ts', '.tsx']);

const FORBIDDEN = [
  /\billustrative\b/i,
  /\bdemo\s+data\b/i,
  /\bDEMO_HOTSPOTS\b/,
  /\bFALLBACK_HOTSPOTS\b/,
  /\bMOCK_[A-Z0-9_]+\b/,
  /\bmockResult\b/i,
  /\blorem\s+ipsum\b/i,
  /\bfaker\b/i,
];

const hits = [];

function walk(dir) {
  if (!fs.existsSync(dir)) return;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (IGNORE_DIRS.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walk(full);
    } else if (EXTS.has(path.extname(entry.name))) {
      const lines = fs.readFileSync(full, 'utf8').split(/\r?\n/);
      lines.forEach((line, idx) => {
        for (const pattern of FORBIDDEN) {
          if (pattern.test(line)) {
            hits.push(`${path.relative(ROOT, full)}:${idx + 1}: ${line.trim()}`);
            break;
          }
        }
      });
    }
  }
}

for (const dir of SCAN_DIRS) walk(dir);

if (hits.length > 0) {
  console.error('❌ Forbidden demo/mock/illustrative data references found:');
  hits.forEach((h) => console.error(`  ${h}`));
  process.exit(1);
}

console.log('✅ No demo, mock, or illustrative data found in client/src or server/.');
