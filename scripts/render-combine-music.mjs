#!/usr/bin/env node
/**
 * Requires ffmpeg (with its native AAC encoder) on the PATH.
 *
 * Renders Combine's five music tracks for the native app (T-0575) from the
 * web's own generative music (src/combine/audio/music.ts + core.ts), offline
 * in Chromium's OfflineAudioContext, into apps/app/assets/sounds/music/
 * <track>.m4a. The web composes forever with Math.random; here a seeded
 * generator writes one take per track, a whole number of chord changes long
 * (and, for Rainfall, of the rain bed's 2 s buffer and 7 s filter sweep), so
 * the loop lands where the web's own progression would turn.
 *
 * Seamless loops: nothing new starts after the loop point, the render runs
 * on for TAIL seconds while notes and reverb ring out, and that tail is
 * added back onto the start (a circular wrap). The loop's first seconds
 * then carry the previous pass's ringing, as they would on the web. AAC's
 * encoder delay and padding are dropped by the MP4 edit list ffmpeg writes,
 * which AVPlayer and ExoPlayer honour; the script decodes every file back
 * and checks its length and the seam.
 *
 *   node scripts/render-combine-music.mjs
 *
 * Needs ffmpeg, the e2e package installed (Playwright and its Chromium) and
 * npx for esbuild. GAIN matches scripts/render-combine-sfx.mjs (SFX_GAIN) so
 * the web's music-to-effects balance holds; mono, 32 kHz, AAC at KBPS.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

try {
  execFileSync('ffmpeg', ['-hide_banner', '-version'], { stdio: 'ignore' });
} catch {
  console.error('render-combine-music: ffmpeg is required (apt install ffmpeg / brew install ffmpeg).');
  process.exit(1);
}

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const { chromium } = createRequire(join(ROOT, 'e2e/package.json'))('playwright');
const SRC = execFileSync(
  'npx',
  ['--yes', 'esbuild', '--bundle', '--format=iife', '--global-name=MUSIC', '--loader=ts', '--resolve-extensions=.ts,.js', `--sourcefile=entry.ts`],
  {
    cwd: ROOT,
    input: 'export { startMusic } from "./src/combine/audio/music"; export { ensureContext } from "./src/combine/audio/core";',
    encoding: 'utf8',
    maxBuffer: 1 << 24,
  },
);
const OUT = join(ROOT, 'apps/app/assets/sounds/music') + '/';
/** `ONLY=challenge node scripts/render-combine-music.mjs` renders one track
 *  and leaves the others' files alone (T-0724). */
const ONLY = process.env.ONLY ?? null;
if (!ONLY) rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });
const TMP = mkdtempSync(join(tmpdir(), 'combine-music-'));

/** Same as render-combine-sfx.mjs's SFX_GAIN: keep the two in step. */
const GAIN = 3.6;
const SR = 32000;
const KBPS = 64;
/** Long enough for the slowest note (a Drift pad, 9.5 s) and the 3.4 s reverb to die away. */
const TAIL = 16;
/**
 * Loop length per track, in seconds: whole chord changes of the web's
 * scheduler (music.ts). Piano: 8 beats of 1.05 s per chord. Hearth: 16
 * beats of 1.6 s. Drift: two 6.2 s pads. Chimes: 16 half-beats of 0.39 s
 * (a bass bar). Rainfall: 14 s, the 2 s noise loop times the 7 s sweep.
 */
const TRACKS = {
  piano: 8 * 1.05 * 9, // 75.6 s
  hearth: 16 * 1.6 * 3, // 76.8 s
  drift: 2 * 6.2 * 6, // 74.4 s
  chimes: 16 * 0.39 * 12, // 74.88 s
  rainfall: 14 * 6, // 84 s
  // T-0724: the challenge track, 16 eighths of 0.36 s per chord.
  challenge: 16 * 0.36 * 13, // 74.88 s
};

const browser = await chromium.launch();
const page = await browser.newPage();
await page.goto('about:blank');
let total = 0;
for (const [track, beats] of Object.entries(TRACKS)) {
  if (ONLY && track !== ONLY) continue;
  // A whole number of AAC frames (1024 samples), so no decoder has end
  // padding to guess at: at most 16 ms off the beat grid.
  const loop = (Math.round((beats * SR) / 1024) * 1024) / SR;
  const res = await page.evaluate(
    async ({ src, track, loop, tail, sr, gain }) => {
      const ctx = new OfflineAudioContext(2, Math.round(sr * (loop + tail)), sr);
      window.AudioContext = function () {
        return ctx;
      };
      let seed = 0x5eed;
      Math.random = () => {
        seed = (seed + 0x6d2b79f5) | 0;
        let x = Math.imul(seed ^ (seed >>> 15), 1 | seed);
        x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
        return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
      };
      // The web schedules from a 120 ms setInterval against ctx.currentTime;
      // drive both by hand.
      let now = 0;
      Object.defineProperty(ctx, 'currentTime', { get: () => now, configurable: true });
      let tick = null;
      window.setInterval = (fn) => {
        tick = fn;
        return 1;
      };
      window.clearInterval = () => {};
      // Nothing starts at or after the loop point (the wrap supplies it), and
      // looping sources (Rainfall's bed and its sweep) stop there.
      const skipped = new WeakSet();
      const stopped = new WeakSet();
      const running = [];
      for (const Node of [OscillatorNode, AudioBufferSourceNode]) {
        const start = Node.prototype.start;
        const stop = Node.prototype.stop;
        Node.prototype.start = function (when = 0, ...rest) {
          if (when >= loop) {
            skipped.add(this);
            return;
          }
          running.push(this);
          return start.call(this, when, ...rest);
        };
        Node.prototype.stop = function (when = 0) {
          if (skipped.has(this)) return;
          stopped.add(this);
          return stop.call(this, when);
        };
      }
      const M = new Function(`${src}; return MUSIC;`)();
      M.ensureContext({ music: track, sfxPack: 'off', vol: 0.8 });
      M.startMusic({ busyGetter: () => 0 });
      for (now = 0; now < loop; now += 0.12) tick();
      // Sources that never got a stop (the rain bed, the sweep's LFO) end at the loop.
      for (const n of running) if (!stopped.has(n)) n.stop(loop);
      const buf = await ctx.startRendering();
      const l = buf.getChannelData(0);
      const r = buf.getChannelData(1);
      const n = Math.round(sr * loop);
      const out = new Float32Array(n);
      for (let i = 0; i < l.length; i++) out[i % n] += (l[i] + r[i]) / 2;
      let peak = 0;
      for (let i = 0; i < n; i++) peak = Math.max(peak, Math.abs(out[i]));
      const bytes = new DataView(new ArrayBuffer(44 + n * 2));
      const str = (o, s) => [...s].forEach((ch, i) => bytes.setUint8(o + i, ch.charCodeAt(0)));
      str(0, 'RIFF');
      bytes.setUint32(4, 36 + n * 2, true);
      str(8, 'WAVEfmt ');
      bytes.setUint32(16, 16, true);
      bytes.setUint16(20, 1, true);
      bytes.setUint16(22, 1, true);
      bytes.setUint32(24, sr, true);
      bytes.setUint32(28, sr * 2, true);
      bytes.setUint16(32, 2, true);
      bytes.setUint16(34, 16, true);
      str(36, 'data');
      bytes.setUint32(40, n * 2, true);
      for (let i = 0; i < n; i++) bytes.setInt16(44 + i * 2, Math.max(-1, Math.min(1, out[i] * gain)) * 0x7fff, true);
      let bin = '';
      const u8 = new Uint8Array(bytes.buffer);
      for (let i = 0; i < u8.length; i += 0x8000) bin += String.fromCharCode(...u8.subarray(i, i + 0x8000));
      return { b64: btoa(bin), n, peak: peak * gain };
    },
    { src: SRC, track, loop, tail: TAIL, sr: SR, gain: GAIN },
  );
  const wav = join(TMP, `${track}.wav`);
  const m4a = `${OUT}${track}.m4a`;
  writeFileSync(wav, Buffer.from(res.b64, 'base64'));
  execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-i', wav, '-c:a', 'aac', '-b:a', `${KBPS}k`, '-ac', '1', '-movflags', '+faststart', m4a]);
  // Decode it back: the edit list must give exactly the loop's samples, and
  // the jump across the seam must look like any other sample step.
  const back = join(TMP, `${track}.back.raw`);
  execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-i', m4a, '-f', 's16le', '-ac', '1', back]);
  const pcm = new Int16Array(readFileSync(back).buffer.slice(0));
  let steps = 0;
  for (let i = 1; i < pcm.length; i++) steps += Math.abs(pcm[i] - pcm[i - 1]);
  const seam = Math.abs(pcm[0] - pcm[pcm.length - 1]);
  const mean = steps / (pcm.length - 1);
  const size = statSync(m4a).size;
  total += size;
  console.log(
    track,
    `${loop.toFixed(2)}s`,
    `peak ${res.peak.toFixed(3)}`,
    `${(size / 1024).toFixed(0)} KB`,
    `decoded ${pcm.length}/${res.n} samples`,
    `seam step ${seam} (mean ${mean.toFixed(0)})`,
  );
  if (pcm.length !== res.n) console.warn(`  ${track}: decoded length differs from the loop by ${pcm.length - res.n} samples`);
}
await browser.close();
rmSync(TMP, { recursive: true, force: true });
console.log(`music total ${(total / 1024 / 1024).toFixed(2)} MB`);
