// Packs dist/ into one HTML file that opens without a server: node tools/standalone.mjs [out.html]
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
const out = process.argv[2] ?? 'release/Eleven.html';
const MIME = { woff2: 'font/woff2', webp: 'image/webp', glb: 'model/gltf-binary', bin: 'application/octet-stream', json: 'application/json' };
const uri = (f) => `data:${MIME[f.split('.').pop()]};base64,${readFileSync(f).toString('base64')}`;
let html = readFileSync('dist/index.html', 'utf8');
const js = html.match(/<script[^>]+src="\.\/(assets\/[^"]+\.js)"[^>]*><\/script>/);
const css = html.match(/<link[^>]+href="\.\/(assets\/[^"]+\.css)"[^>]*>/);
if (!js || !css) throw new Error('dist/index.html does not look as expected; run npm run build first');
const style = readFileSync(`dist/${css[1]}`, 'utf8').replace(/url\((?:\.\/)?([^)"']+\.woff2)\)/g, (_, f) => `url(${uri(`dist/assets/${f}`)})`);
const assets = Object.fromEntries(['characters', 'motion'].flatMap((d) => readdirSync(`dist/assets/${d}`).map((f) => [f, uri(`dist/assets/${d}/${f}`)])));
const code = readFileSync(`dist/${js[1]}`, 'utf8').replaceAll('</script', '<\\/script');
// Replacement functions: the code itself contains "$&"-like sequences.
html = html
  .replace(css[0], () => `<style>${style}</style>`)
  .replace(js[0], () => '')
  .replace('</body>', () => `<script>globalThis.__ASSETS=${JSON.stringify(assets)}</script>\n<script type="module">${code}</script>\n</body>`);
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, html);
console.log(out, (html.length / 1e6).toFixed(1), 'MB');
