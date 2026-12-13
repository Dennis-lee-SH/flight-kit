// Builds sw.js from sw.template.js with the list of files to keep offline.
// Usage: node tools/make-sw.mjs  (run from the app folder)
import { readFileSync, writeFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const root = process.cwd();
const app = readFileSync(join(root, 'js/app.js'), 'utf8');
const m = app.match(/APP_VERSION = '([^']+)'/);
if (!m) throw new Error('APP_VERSION not found in js/app.js');
const version = m[1];

const include = ['index.html', 'manifest.webmanifest', 'css', 'js', 'icons', 'vendor'];
const skip = (p) => p.endsWith('.map') || p.endsWith('LICENSE') || p.endsWith('.DS_Store');
const files = [];
function walk(p) {
  const s = statSync(p);
  if (s.isDirectory()) { for (const n of readdirSync(p).sort()) walk(join(p, n)); return; }
  const rel = relative(root, p).split('\\').join('/');
  if (!skip(rel)) files.push(`./${rel}`);
}
for (const i of include) walk(join(root, i));
files.unshift('./');

const out = readFileSync(join(root, 'sw.template.js'), 'utf8')
  .replace('__VERSION__', version)
  .replace('__PRECACHE__', JSON.stringify(files, null, 2));
writeFileSync(join(root, 'sw.js'), out);
console.log(`sw.js: version ${version}, ${files.length} files`);
