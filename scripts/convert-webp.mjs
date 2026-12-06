#!/usr/bin/env node
/* One-shot WebP conversion for public/game/assets.
 *
 *  - poses/ui/vfx  .png -> LOSSLESS WebP (pixel-exact; manifest w/h/draw_h valid)
 *  - stages        .jpg -> lossy WebP q82, replaced only if PSNR >= 42 dB AND smaller
 *  - a file is replaced only when the WebP is strictly smaller than the source
 *
 * Patches manifest.json file fields, deletes replaced originals and writes
 * /tmp/webp-map.json ({ "<old rel>": "<new rel>" }) for hardcoded-ref updates.
 */
import sharp from 'sharp';
import { readdirSync, readFileSync, writeFileSync, statSync, unlinkSync } from 'fs';
import path from 'path';

const ROOT = path.resolve('/home/z/my-project/public/game/assets');
const MAP_OUT = '/tmp/webp-map.json';

async function psnr(aBuf, bBuf) {
  const a = await sharp(aBuf).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const b = await sharp(bBuf).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  if (a.data.length !== b.data.length || a.info.width !== b.info.width) return -1;
  let mse = 0;
  for (let i = 0; i < a.data.length; i++) {
    const d = a.data[i] - b.data[i];
    mse += d * d;
  }
  mse /= a.data.length;
  if (mse === 0) return Infinity;
  return 10 * Math.log10(255 * 255 / mse);
}

async function convert(file, lossless) {
  const src = readFileSync(file);
  const opts = lossless
    ? { lossless: true, effort: 6 }
    : { quality: 82, effort: 6, smartSubsample: true };
  const webp = await sharp(src).webp(opts).toBuffer();
  const psnrDb = lossless ? Infinity : await psnr(src, webp);
  return { webp, psnrDb };
}

async function walk(dir, out = []) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) await walk(p, out);
    else out.push(p);
  }
  return out;
}

const map = {};
let before = 0, after = 0, converted = 0, kept = 0;

for (const file of await walk(ROOT)) {
  const ext = path.extname(file).toLowerCase();
  if (!['.png', '.jpg', '.jpeg'].includes(ext)) continue;
  const rel = path.relative(ROOT, file);
  const lossless = ext === '.png';
  if (rel.startsWith('docs/')) continue; // screenshots are README art, keep

  const srcSize = statSync(file).size;
  const { webp, psnrDb } = await convert(file, lossless);
  before += srcSize;
  if (!lossless && psnrDb < 42) {
    kept++; after += srcSize;
    console.log(`KEEP  ${rel}  psnr ${psnrDb.toFixed(1)} dB < 42`);
    continue;
  }
  if (webp.length >= srcSize) {
    kept++; after += srcSize;
    console.log(`KEEP  ${rel}  webp not smaller (${webp.length} >= ${srcSize})`);
    continue;
  }
  const next = file.slice(0, -ext.length) + '.webp';
  writeFileSync(next, webp);
  unlinkSync(file);
  map[rel] = path.relative(ROOT, next);
  converted++;
  after += webp.length;
  console.log(`OK    ${rel} -> ${path.relative(ROOT, next)}  ` +
    `${srcSize} -> ${webp.length} bytes  ` +
    `${psnrDb === Infinity ? 'lossless' : 'psnr ' + psnrDb.toFixed(1) + ' dB'}`);
}

/* patch manifest */
const manifestPath = path.join(ROOT, 'manifest.json');
const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
let patched = 0;
const patchFile = (entry) => {
  const rel = entry.file;
  if (map[rel]) { entry.file = map[rel]; patched++; }
};
manifest.poses.forEach(patchFile);
Object.values(manifest.ui).forEach(patchFile);
Object.values(manifest.vfx).forEach(patchFile);
Object.values(manifest.stages).forEach(patchFile);
writeFileSync(manifestPath, JSON.stringify(manifest, null, 1) + '\n');

writeFileSync(MAP_OUT, JSON.stringify(map, null, 1));
console.log(`\nconverted: ${converted}, kept: ${kept}, manifest refs patched: ${patched}`);
console.log(`assets: ${(before / 1e6).toFixed(2)} MB -> ${(after / 1e6).toFixed(2)} MB ` +
  `(-${(100 * (before - after) / before).toFixed(1)}%)`);
console.log('map written to', MAP_OUT);
