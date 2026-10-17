const { readFileSync, readdirSync, statSync } = require('node:fs');
const { join } = require('node:path');

const APP_DIR = join(__dirname, '..');
const EXAMPLE = join(APP_DIR, '.env.example');
const ROOTS = ['src', 'scripts'].map((dir) => join(APP_DIR, dir));
// Biến runtime tự có, code không cần khai trong .env.example.
const SKIP = new Set(['NODE_ENV', 'PORT', 'HOSTNAME']);
const IGNORED_DIRS = new Set(['node_modules', '.next']);

function walk(dir, out = []) {
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) {
      if (!IGNORED_DIRS.has(entry)) walk(path, out);
    } else {
      out.push(path);
    }
  }
  return out;
}

/** Tên khoá của .env.example, kể cả khoá bị comment. */
function declaredKeys() {
  return new Set(
    readFileSync(EXAMPLE, 'utf8')
      .split('\n')
      .map((line) => line.replace(/^\s*#\s*/, '').match(/^([A-Z][A-Z0-9_]*)=/))
      .filter(Boolean)
      .map((match) => match[1]),
  );
}

function usedKeys() {
  const used = new Set();
  for (const root of ROOTS) {
    for (const file of walk(root)) {
      const text = readFileSync(file, 'utf8');
      for (const match of text.matchAll(/process\.env\.([A-Z][A-Z0-9_]*)/g)) {
        used.add(match[1]);
      }
    }
  }
  return used;
}

function report(label, keys) {
  console.error(label);
  for (const key of [...keys].sort()) console.error(`  ${key}`);
}

const declared = declaredKeys();
const used = usedKeys();

const missing = [...used].filter((k) => !SKIP.has(k) && !declared.has(k));
// Chiều ngược lại: khai mà không ai đọc, nằm lại trong .env.example và trên
// Vercel mà không ai biết.
const orphan = [...declared].filter((k) => !used.has(k));

if (missing.length) {
  report('biến được đọc trong code nhưng thiếu trong frontend-web/.env.example:', missing);
}
if (orphan.length) {
  report('biến khai trong frontend-web/.env.example nhưng không code nào đọc:', orphan);
}
if (missing.length || orphan.length) process.exit(1);

console.log(`frontend-web/.env.example khớp với code (${declared.size} khoá).`);
