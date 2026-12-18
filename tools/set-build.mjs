// Raise the site's build number everywhere at once, so browsers fetch fresh copies of every page, script and stylesheet.
//
//   node tools/set-build.mjs 51
//
// It changes, together:
//   * every ?v=N on a script or stylesheet in the root .html pages,
//   * every ?v=N in an import inside js/ (an import is a different module to the browser if its ?v= differs,
//     so they must all match),
//   * <meta name="rtn-build" content="N"> in the pages that have it, and
//   * BUILD in js/board/settings.js, which reloads a page that's older than its scripts.
// Then it checks that nothing was left on another number.
import { readFileSync, writeFileSync, readdirSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const n = process.argv[2];
if (!/^\d+$/.test(n || '')) { console.error('Usage: node tools/set-build.mjs <number>'); process.exit(1); }

const files = [];
for (const f of readdirSync(root)) if (f.endsWith('.html')) files.push(join(root, f));
(function walk(d) {
  for (const f of readdirSync(d)) {
    const p = join(d, f);
    if (statSync(p).isDirectory()) walk(p);
    else if (p.endsWith('.js') && !/[\\/]data[\\/]/.test(p)) files.push(p);
  }
})(join(root, 'js'));

const seen = new Map();
let changed = 0;
for (const p of files) {
  const t = readFileSync(p, 'utf8');
  const u = t
    .replace(/(\.(?:js|css)\?v=)\d+/g, `$1${n}`)
    .replace(/(<meta name="rtn-build" content=")\d+(")/g, `$1${n}$2`)
    .replace(/(export const BUILD = ')\d+(';)/g, `$1${n}$2`);
  if (u !== t) { writeFileSync(p, u); changed++; }
  for (const m of u.matchAll(/\.(?:js|css)\?v=(\d+)|rtn-build" content="(\d+)"|export const BUILD = '(\d+)'/g)) {
    const v = m[1] || m[2] || m[3];
    seen.set(v, (seen.get(v) || 0) + 1);
  }
}
const others = [...seen.keys()].filter(v => v !== n);
console.log(`Build ${n}: ${changed} files changed, ${seen.get(n) || 0} places on ${n}.`);
if (others.length) { console.error('Still on another number: ' + others.join(', ')); process.exit(1); }
const board = readFileSync(join(root, 'js', 'board', 'settings.js'), 'utf8');
if (!board.includes(`export const BUILD = '${n}';`)) { console.error('BUILD in js/board/settings.js was not found'); process.exit(1); }
