/* Image optimizer with per-pixel safety gate.
 * - PNG: palette quantization (256 colors, best quality, dithered) ONLY if the
 *   raw pixel diff stays invisible (maxDelta <= 16/255, meanDelta <= 0.4/255).
 *   Otherwise fall back to lossless recompression (pixel-identical).
 * - JPEG: mozjpeg re-encode at q85, accepted only if PSNR >= 42 dB vs original
 *   (visually transparent); retries q90/q95, else keeps the original bytes.
 * - Filenames, pixel dimensions and alpha channels are never changed, so the
 *   manifest, code and README references stay valid. */
import sharp from 'sharp';
import { readdirSync, statSync, readFileSync, writeFileSync } from 'fs';
import { join, extname, basename } from 'path';

const TARGETS = [
  '/home/z/my-project/public/game/assets',
  '/home/z/my-project/arbiter-dojo/docs/screenshots',
];
const MAX_DELTA = 16;      // per-channel max allowed delta (of 255)
const MEAN_DELTA = 0.4;    // per-channel mean allowed delta
const PSNR_MIN = 42;       // dB, for jpegs
const MIN_SAVING_PCT = 3;  // don't rewrite files for <3% gain

function* walk(dir) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) yield* walk(p);
    else yield p;
  }
}

function diffStats(a, b, ch) {
  let max = 0, sum = 0, sq = 0;
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) {
    const d = Math.abs(a[i] - b[i]);
    if (d > max) max = d;
    sum += d; sq += d * d;
  }
  const cnt = n / ch;
  const mse = sq / n;
  const psnr = mse === 0 ? Infinity : 20 * Math.log10(255 / Math.sqrt(mse));
  return { max, mean: sum / cnt, psnr };
}

async function optimizePng(path) {
  const orig = readFileSync(path);
  const meta = await sharp(orig).metadata();
  const raw = await sharp(orig).ensureAlpha().raw().toBuffer();
  const ch = 4;

  // attempt 1: palette quantization, best quality, dithered
  const pal = await sharp(orig)
    .png({ palette: true, quality: 100, effort: 10, dither: 1.0 })
    .toBuffer();
  const palRaw = await sharp(pal).ensureAlpha().raw().toBuffer();
  const ds = diffStats(raw, palRaw, ch);
  const saving = (1 - pal.length / orig.length) * 100;

  if (ds.max <= MAX_DELTA && ds.mean <= MEAN_DELTA && saving >= MIN_SAVING_PCT) {
    writeFileSync(path, pal);
    return { mode: 'palette', from: orig.length, to: pal.length, max: ds.max, mean: ds.mean };
  }

  // attempt 2: lossless recompression (pixel-identical by construction)
  const lossless = await sharp(orig).png({ compressionLevel: 9, effort: 10 }).toBuffer();
  const lsaving = (1 - lossless.length / orig.length) * 100;
  if (lsaving >= MIN_SAVING_PCT) {
    writeFileSync(path, lossless);
    return { mode: 'lossless', from: orig.length, to: lossless.length, max: 0, mean: 0 };
  }
  return { mode: 'kept', from: orig.length, to: orig.length, max: 0, mean: 0, dim: `${meta.width}x${meta.height}` };
}

async function optimizeJpg(path) {
  const orig = readFileSync(path);
  const raw = await sharp(orig).ensureAlpha().raw().toBuffer();
  const ch = 4;
  for (const q of [85, 90, 95]) {
    const buf = await sharp(orig)
      .jpeg({ quality: q, mozjpeg: true, progressive: true })
      .toBuffer();
    const bRaw = await sharp(buf).ensureAlpha().raw().toBuffer();
    const ds = diffStats(raw, bRaw, ch);
    const saving = (1 - buf.length / orig.length) * 100;
    if (ds.psnr >= PSNR_MIN && saving >= MIN_SAVING_PCT) {
      writeFileSync(path, buf);
      return { mode: `mozjpeg-q${q}`, from: orig.length, to: buf.length, psnr: ds.psnr };
    }
  }
  return { mode: 'kept', from: orig.length, to: orig.length, psnr: Infinity };
}

let totFrom = 0, totTo = 0;
const rows = [];
for (const dir of TARGETS) {
  for (const file of walk(dir)) {
    const ext = extname(file).toLowerCase();
    if (!['.png', '.jpg', '.jpeg'].includes(ext)) continue;
    if (statSync(file).size < 8 * 1024) continue; // skip tiny files
    try {
      const r = ext === '.png' ? await optimizePng(file) : await optimizeJpg(file);
      r.file = file.replace('/home/z/my-project/', '');
      rows.push(r);
      totFrom += r.from; totTo += r.to;
      const pct = ((1 - r.to / r.from) * 100).toFixed(0);
      const extra = r.mode === 'palette' ? ` maxΔ${r.max} meanΔ${r.mean.toFixed(2)}`
        : r.mode.startsWith('mozjpeg') ? ` psnr${r.psnr.toFixed(1)}dB` : '';
      console.log(`${r.mode.padEnd(12)} ${pct.padStart(3)}%  ${(r.from / 1024).toFixed(0).padStart(5)}K -> ${(r.to / 1024).toFixed(0).padStart(5)}K  ${r.file}${extra}`);
    } catch (e) {
      console.log(`ERROR ${file}: ${e.message}`);
    }
  }
}
console.log('---');
console.log(`TOTAL ${(totFrom / 1048576).toFixed(1)}MB -> ${(totTo / 1048576).toFixed(1)}MB  (-${((1 - totTo / totFrom) * 100).toFixed(1)}%)`);
console.log(`files: ${rows.length}, kept: ${rows.filter(r => r.mode === 'kept').length}`);
