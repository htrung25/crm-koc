const { readFileSync, readdirSync, statSync } = require('node:fs');
const { join } = require('node:path');

const APP_DIR = join(__dirname, '..');
const EXAMPLE = join(APP_DIR, '.env.example');
const ROOTS = ['src', 'migrations'].map((dir) => join(APP_DIR, dir));
// Biến container tự có, code không cần khai trong .env.example.
const SKIP = new Set(['NODE_ENV']);
const IGNORED_DIRS = new Set(['node_modules', 'dist']);

function die(message) {
  console.error(`check-env: ${message}`);
  process.exit(2);
}

function walk(dir, out = []) {
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) {
      if (!IGNORED_DIRS.has(entry)) walk(path, out);
    } else if (path.endsWith('.ts')) {
      out.push(path);
    }
  }
  return out;
}

/** Tên khoá của một file env, kể cả khoá bị comment. */
function keysOf(file) {
  return new Set(
    readFileSync(file, 'utf8')
      .split('\n')
      .map((line) => line.replace(/^\s*#\s*/, '').match(/^([A-Z][A-Z0-9_]*)=/))
      .filter(Boolean)
      .map((match) => match[1]),
  );
}

/** Tên khoá thực sự được set (không comment, có thể rỗng). */
function setKeysOf(file) {
  return new Set(
    readFileSync(file, 'utf8')
      .split('\n')
      .map((line) => line.match(/^\s*([A-Z][A-Z0-9_]*)=/))
      .filter(Boolean)
      .map((match) => match[1]),
  );
}

// Nối cả file thành một dòng để bắt được lời gọi `.get(` xuống dòng.
function usedKeys() {
  const used = new Set();
  for (const root of ROOTS) {
    for (const file of walk(root)) {
      const text = readFileSync(file, 'utf8').replaceAll('\n', ' ');
      const configGet =
        /\.get(?:OrThrow)?\s*(?:<[^>]*>)?\s*\(\s*['"]([A-Z][A-Z0-9_]*)['"]/g;
      for (const match of text.matchAll(configGet)) used.add(match[1]);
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

function scan() {
  const declared = keysOf(EXAMPLE);
  const used = usedKeys();

  const missing = [...used].filter((k) => !SKIP.has(k) && !declared.has(k));
  // Chiều ngược lại: khai mà không ai đọc. Bỏ qua thì biến chết nằm lại trong
  // .env.example và cả deploy không ai biết.
  const orphan = [...declared].filter((k) => !used.has(k));

  if (missing.length) {
    report('biến được đọc trong code nhưng thiếu trong api/.env.example:', missing);
  }
  if (orphan.length) {
    report('biến khai trong api/.env.example nhưng không code nào đọc:', orphan);
  }
  if (missing.length || orphan.length) process.exit(1);

  console.log(`api/.env.example khớp với code (${declared.size} khoá).`);
}

function compare(example, actual) {
  const wanted = setKeysOf(example);
  const have = setKeysOf(actual);

  const missing = [...wanted].filter((k) => !have.has(k));
  if (missing.length) {
    report(`${actual} thiếu khoá so với ${example}:`, missing);
    process.exit(1);
  }

  console.log(`${actual} đủ khoá so với ${example}.`);
}

const USAGE = 'usage: check-env.js --scan | --compare <example> <env>';
const [mode, first, second] = process.argv.slice(2);

try {
  if (mode === '--scan') scan();
  else if (mode === '--compare') {
    if (!first || !second) die(USAGE);
    compare(first, second);
  } else {
    die(USAGE);
  }
} catch (error) {
  if (error?.code === 'ENOENT') die(`không thấy ${error.path}`);
  throw error;
}
