#!/usr/bin/env node
/**
 * Requires ffmpeg (with its native AAC encoder) on the PATH.
 *
 * Renders Combine's sound effects for the native app (T-0557) from the web's
 * own synth (src/combine/audio/core.ts + sfx.ts), offline in Chromium's
 * OfflineAudioContext, into apps/app/assets/sounds/sfx/*.m4a: every pack
 * (Classic, Wood, Chime, Kalimba, Glass) on both palettes (the piano one under the Calm
 * piano and Hearth tracks, the handpan's D Kurd under the rest). Files that
 * come out identical are written once. It also writes the require() table,
 * apps/app/src/screens/combine/sound-sources.ts. Re-run it after changing
 * the web's sfx so the app keeps sounding the same.
 *
 *   node scripts/render-combine-sfx.mjs
 *
 * Needs ffmpeg, the e2e package installed (Playwright and its Chromium) and
 * npx for esbuild. One common gain lifts every file the same (the web mixes
 * them under music), tails are trimmed at -40 dB, rendered at 22.05 kHz mono
 * and encoded to AAC (.m4a, SFX_KBPS) through a temporary WAV that isn't kept.
 * The music loops come from the sibling scripts/render-combine-music.mjs,
 * which uses the same gain (SFX_GAIN) so the web's music-to-effects balance holds.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

try {
  execFileSync('ffmpeg', ['-hide_banner', '-version'], { stdio: 'ignore' });
} catch {
  console.error('render-combine-sfx: ffmpeg is required (apt install ffmpeg / brew install ffmpeg).');
  process.exit(1);
}
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const { chromium } = createRequire(join(ROOT, 'e2e/package.json'))('playwright');
const SRC = execFileSync(
  'npx',
  ['--yes', 'esbuild', '--bundle', '--format=iife', '--global-name=SFX', '--loader=ts', '--resolve-extensions=.ts,.js', `--sourcefile=entry.ts`],
  {
    cwd: ROOT,
    input: 'export { fx } from "./src/combine/audio/sfx"; export { ensureContext } from "./src/combine/audio/core";',
    encoding: 'utf8',
    maxBuffer: 1 << 24,
  },
);
const OUT = join(ROOT, 'apps/app/assets/sounds/sfx') + '/';
mkdirSync(OUT, { recursive: true });
const TMP = mkdtempSync(join(tmpdir(), 'combine-sfx-'));
// Encode into a staging folder and swap in at the end, so a running Metro
// never sees a file the require() table still names go missing.
const STAGE = join(TMP, 'm4a') + '/';
mkdirSync(STAGE);
/** AAC bitrate for the effects: short, mono, low-passed at 1.8 kHz on the web. */
const SFX_KBPS = 40;
/** Each palette and the music track that selects it on the web. */
const PALETTES = { piano: 'piano', handpan: 'drift' };
const PACKS = ['classic', 'wood', 'chime', 'kalimba', 'glass'];
/** One gain for every file (the loudest, wood or chime unlock, peaks near -1 dBFS), so the web's balance holds. */
const SFX_GAIN = 3.6; // keep in step with render-combine-music.mjs
const GAIN = SFX_GAIN;
const KINDS = [
  ...[0, 1, 2, 3, 4].map((i) => ({ file: `place-${i}`, kind: 'place', pick: i })),
  ...[1, 2, 3, 4].map((m) => ({ file: `fuse-${m}`, kind: 'fuse', arg: m })),
  ...['discover', 'unlock', 'age', 'ship', 'nope', 'crumble', 'over'].map((k) => ({ file: k, kind: k })),
  // The daily's and the missions' moments (T-0674): tick climbs 0..4 with the list's progress.
  ...[0, 1, 2, 3, 4].map((i) => ({ file: `tick-${i}`, kind: 'tick', arg: i })),
  ...['complete', 'star', 'mission'].map((k) => ({ file: k, kind: k })),
];
const JOBS = PACKS.flatMap((pack) =>
  Object.entries(PALETTES).flatMap(([palette, music]) => KINDS.map((k) => ({ ...k, pack, palette, music }))),
);
const written = new Map(); // content hash → file name
const table = [];
let loudest = 0;
const browser = await chromium.launch();
const page = await browser.newPage();
await page.goto('about:blank');
for (const job of JOBS) {
  const wav = await page.evaluate(
    async ({ src, job, gain }) => {
      const SR = 22050;
      const LEN = 8;
      const ctx = new OfflineAudioContext(2, SR * LEN, SR);
      window.AudioContext = function () {
        return ctx;
      };
      // Deterministic picks: `place` picks one of five notes, `fuse` a start of 2 or 3.
      // The reverb's impulse response and the voices' attacks are noise: a
      // seeded generator keeps renders repeatable.
      const rnd = Math.random;
      let seed = 0x5eed;
      Math.random = () => {
        seed = (seed + 0x6d2b79f5) | 0;
        let x = Math.imul(seed ^ (seed >>> 15), 1 | seed);
        x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
        return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
      };
      const SFX = new Function(`${src}; return SFX;`)();
      SFX.ensureContext({ music: job.music, sfxPack: job.pack, vol: 0.8 });
      // fx()'s first draw picks the note (place: one of five) or the chain's
      // start (fuse); fix it per file, and leave the noise seeded.
      const seeded = Math.random;
      let first = true;
      Math.random = () => {
        if (!first) return seeded();
        first = false;
        return job.kind === 'place' ? (job.pick + 0.5) / 5 : 0.25;
      };
      SFX.fx(job.kind, job.arg);
      Math.random = rnd;
      const buf = await ctx.startRendering();
      const l = buf.getChannelData(0);
      const r = buf.getChannelData(1);
      const n = l.length;
      const mono = new Float32Array(n);
      let peak = 0;
      for (let i = 0; i < n; i++) {
        mono[i] = (l[i] + r[i]) / 2;
        peak = Math.max(peak, Math.abs(mono[i]));
      }
      // Trim the tail where it falls under -60 dB of the peak, then a 30 ms fade.
      const floor = peak * 0.01;
      let end = n - 1;
      while (end > 0 && Math.abs(mono[end]) < floor) end--;
      end = Math.min(n, end + Math.round(SR * 0.05));
      const fade = Math.round(SR * 0.03);
      for (let i = 0; i < fade; i++) mono[end - 1 - i] *= i / fade;
      // 16-bit PCM WAV.
      const bytes = new DataView(new ArrayBuffer(44 + end * 2));
      const str = (o, s) => [...s].forEach((ch, i) => bytes.setUint8(o + i, ch.charCodeAt(0)));
      str(0, 'RIFF');
      bytes.setUint32(4, 36 + end * 2, true);
      str(8, 'WAVEfmt ');
      bytes.setUint32(16, 16, true);
      bytes.setUint16(20, 1, true);
      bytes.setUint16(22, 1, true);
      bytes.setUint32(24, SR, true);
      bytes.setUint32(28, SR * 2, true);
      bytes.setUint16(32, 2, true);
      bytes.setUint16(34, 16, true);
      str(36, 'data');
      bytes.setUint32(40, end * 2, true);
      for (let i = 0; i < end; i++) bytes.setInt16(44 + i * 2, Math.max(-1, Math.min(1, mono[i] * gain)) * 0x7fff, true);
      let bin = '';
      const u8 = new Uint8Array(bytes.buffer);
      for (let i = 0; i < u8.length; i++) bin += String.fromCharCode(u8[i]);
      return { b64: btoa(bin), secs: end / SR, peak };
    },
    { src: SRC, job, gain: GAIN },
  );
  const bytes = Buffer.from(wav.b64, 'base64');
  const hash = createHash('sha1').update(bytes).digest('hex');
  let name = written.get(hash);
  if (!name) {
    name = `${job.pack}-${job.palette}-${job.file}.m4a`;
    written.set(hash, name);
    const wavPath = join(TMP, name.replace(/\.m4a$/, '.wav'));
    writeFileSync(wavPath, bytes);
    execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-i', wavPath, '-c:a', 'aac', '-b:a', `${SFX_KBPS}k`, '-ac', '1', '-movflags', '+faststart', STAGE + name]);
  }
  loudest = Math.max(loudest, wav.peak * GAIN);
  table.push(`  '${job.pack}:${job.palette}:${job.file}': require('../../../assets/sounds/sfx/${name}'),`);
  console.log(job.pack, job.palette, job.file, wav.secs.toFixed(2) + 's', 'peak', (wav.peak * GAIN).toFixed(3), name);
}
await browser.close();
// New and changed files first, then the table, then drop files nothing names.
const keep = new Set(written.values());
for (const name of keep) copyFileSync(STAGE + name, OUT + name);
writeFileSync(
  join(ROOT, 'apps/app/src/screens/combine/sound-sources.ts'),
  `// Generated by scripts/render-combine-sfx.mjs. Don't edit by hand.\n\n/** pack:palette:sample → the rendered file (identical renders share one). */\nexport const SFX_SOURCES: Record<string, number> = {\n${table.join('\n')}\n};\n`,
);
for (const f of readdirSync(OUT)) if (!keep.has(f)) rmSync(OUT + f);
rmSync(TMP, { recursive: true, force: true });
console.log(written.size, 'files; loudest peak after gain', loudest.toFixed(3));
