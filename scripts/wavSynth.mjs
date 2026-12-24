// The synthesis toolkit the timer-sound generators share: voices, sequencing
// and a WAV writer. No recipes and no style keys live here — those belong to
// whoever owns the pack (apps/web for the built-ins, a plugin package for its
// own), which is what lets a plugin ship sounds without core naming it.
//
// It writes WAV rather than MP3 because the repo has no audio tooling and
// this needs none: 16-bit mono PCM at 44.1kHz is a 44-byte header plus raw
// samples, HTMLAudioElement plays it everywhere, and the clips are small.
// Synthesis is fully deterministic (no Date, no random), so re-running a
// generator reproduces the committed bytes exactly.

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export const RATE = 44100;

export function silence(seconds) {
  return new Float32Array(Math.round(seconds * RATE));
}

// Short percussive blip: fast attack, sharp decay, slight downward pitch
// bend for a "click" character rather than a musical note.
export function blip(freq, seconds, { gain = 0.45 } = {}) {
  const n = Math.round(seconds * RATE);
  const out = new Float32Array(n);
  const tau = seconds / 4;
  for (let i = 0; i < n; i++) {
    const t = i / RATE;
    const env = Math.min(1, t / 0.002) * Math.exp(-t / tau);
    const f = freq * (1 + 0.15 * Math.exp(-t / 0.008));
    out[i] = gain * env * Math.sin(2 * Math.PI * f * t);
  }
  return out;
}

// Marimba-ish tap: fundamental + a quickly-fading 2nd harmonic, rounded
// decay — warmer and rounder than blip.
export function wood(freq, seconds, { gain = 0.45 } = {}) {
  const n = Math.round(seconds * RATE);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / RATE;
    const env = Math.min(1, t / 0.004) * Math.exp(-t / (seconds / 3.5));
    out[i] =
      gain *
      env *
      (Math.sin(2 * Math.PI * freq * t) +
        0.35 * Math.sin(4 * Math.PI * freq * t) * Math.exp(-t / 0.05));
  }
  return out;
}

// Sung sine note: 10ms attack, gentle exponential decay — the melodic
// voice, closest to a plain tone.
export function note(freq, seconds, { gain = 0.5 } = {}) {
  const n = Math.round(seconds * RATE);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / RATE;
    const env = Math.min(1, t / 0.01) * Math.exp(-3 * (t / seconds));
    out[i] = gain * env * Math.sin(2 * Math.PI * freq * t);
  }
  return out;
}

// Two detuned sines beating against each other, slow attack, with octave
// and twelfth partials layered on top — an unsettled hum. The upper partials
// are not decoration: small laptop/phone speakers reproduce almost nothing
// below ~200Hz, so a bare low fundamental is inaudible on them; the
// harmonics are what actually carries. The beat rate is the detune (Hz).
export function drone(freq, seconds, { gain = 0.5, detune = 1.4 } = {}) {
  const n = Math.round(seconds * RATE);
  const out = new Float32Array(n);
  const attack = Math.min(0.04, seconds / 5);
  for (let i = 0; i < n; i++) {
    const t = i / RATE;
    const env = Math.min(1, t / attack) * Math.exp(-2.2 * (t / seconds));
    const beat =
      Math.sin(2 * Math.PI * freq * t) +
      Math.sin(2 * Math.PI * (freq + detune) * t);
    const partials =
      0.6 * Math.sin(2 * Math.PI * freq * 2 * t) +
      0.3 * Math.sin(2 * Math.PI * freq * 3.01 * t);
    out[i] = gain * env * 0.45 * (beat + partials);
  }
  return out;
}

// A distant, slightly inharmonic bell: stacked partials with the upper ones
// dying first, over a faint sub-octave.
export function bell(freq, seconds, { gain = 0.5 } = {}) {
  const n = Math.round(seconds * RATE);
  const out = new Float32Array(n);
  const partials = [
    { ratio: 0.5, amp: 0.3, tau: seconds / 2 },
    { ratio: 1, amp: 1, tau: seconds / 2.4 },
    { ratio: 2.03, amp: 0.45, tau: seconds / 4 },
    { ratio: 2.94, amp: 0.25, tau: seconds / 6 },
  ];
  for (let i = 0; i < n; i++) {
    const t = i / RATE;
    const attack = Math.min(1, t / 0.006);
    let sample = 0;
    for (const partial of partials) {
      sample +=
        partial.amp *
        Math.exp(-t / partial.tau) *
        Math.sin(2 * Math.PI * freq * partial.ratio * t);
    }
    out[i] = gain * 0.45 * attack * sample;
  }
  return out;
}

export function concat(...parts) {
  const total = parts.reduce((sum, p) => sum + p.length, 0);
  const out = new Float32Array(total);
  let offset = 0;
  for (const p of parts) {
    out.set(p, offset);
    offset += p.length;
  }
  return out;
}

// Sample-wise sum, padded to the longest part — for layering (a bell over a
// drone) as opposed to concat's sequencing.
export function mix(...parts) {
  const total = Math.max(...parts.map((p) => p.length));
  const out = new Float32Array(total);
  for (const p of parts) {
    for (let i = 0; i < p.length; i++) {
      out[i] += p[i];
    }
  }
  return out;
}

export function writeWav(file, samples) {
  const dataSize = samples.length * 2;
  const buf = Buffer.alloc(44 + dataSize);
  buf.write("RIFF", 0);
  buf.writeUInt32LE(36 + dataSize, 4);
  buf.write("WAVE", 8);
  buf.write("fmt ", 12);
  buf.writeUInt32LE(16, 16); // fmt chunk size
  buf.writeUInt16LE(1, 20); // PCM
  buf.writeUInt16LE(1, 22); // mono
  buf.writeUInt32LE(RATE, 24);
  buf.writeUInt32LE(RATE * 2, 28); // byte rate
  buf.writeUInt16LE(2, 32); // block align
  buf.writeUInt16LE(16, 34); // bits per sample
  buf.write("data", 36);
  buf.writeUInt32LE(dataSize, 40);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    buf.writeInt16LE(Math.round(s * 32767), 44 + i * 2);
  }
  writeFileSync(file, buf);
  return buf.length;
}

/**
 * Writes one style's four cues as timer-<cue>.wav under `outDir`/`style`.
 *
 * `styles` is `{ [styleKey]: { [cue]: () => Float32Array } }` — each cue a
 * thunk so nothing is synthesized until its style is written.
 */
export function writeTimerSoundStyles(outDir, styles, label = outDir) {
  for (const [style, cues] of Object.entries(styles)) {
    const dir = join(outDir, style);
    mkdirSync(dir, { recursive: true });
    for (const [cue, produce] of Object.entries(cues)) {
      const file = `timer-${cue}.wav`;
      const bytes = writeWav(join(dir, file), produce());
      console.log(
        `wrote ${label}/${style}/${file} (${(bytes / 1024).toFixed(1)} KB)`,
      );
    }
  }
}
