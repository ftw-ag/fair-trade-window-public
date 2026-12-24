// A tiny two-note chime. No asset, no dependency: browsers block audio until a
// user gesture, so call unlock() from a click handler (create/join/connect).
let ctx: AudioContext | null = null;

type AudioCtor = typeof AudioContext;

export function unlockAudio() {
  if (ctx) {
    if (ctx.state === 'suspended') void ctx.resume();
    return;
  }
  const Ctor: AudioCtor | undefined =
    window.AudioContext ?? (window as unknown as { webkitAudioContext?: AudioCtor }).webkitAudioContext;
  if (!Ctor) return;
  try {
    ctx = new Ctor();
    if (ctx.state === 'suspended') void ctx.resume();
  } catch {
    ctx = null;
  }
}

export function playJoinChime() {
  unlockAudio();
  if (!ctx) return;
  const now = ctx.currentTime;
  const notes = [
    { freq: 880, at: 0 },
    { freq: 1174.66, at: 0.11 },
  ];
  for (const note of notes) {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.value = note.freq;
    const start = now + note.at;
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.linearRampToValueAtTime(0.09, start + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.32);
    osc.connect(gain).connect(ctx.destination);
    osc.start(start);
    osc.stop(start + 0.34);
  }
}

export function vibrateJoin() {
  navigator.vibrate?.([30, 50, 30]);
}

/**
 * A soft, low placement thud: one quick pitch drop plus a tiny noise
 * transient. Short enough to feel like an MMO inventory move, not a chime.
 */
export function playItemPlaced() {
  unlockAudio();
  if (!ctx) return;
  const start = ctx.currentTime;

  const osc = ctx.createOscillator();
  const body = ctx.createGain();
  osc.type = 'triangle';
  osc.frequency.setValueAtTime(190, start);
  osc.frequency.exponentialRampToValueAtTime(82, start + 0.13);
  body.gain.setValueAtTime(0.0001, start);
  body.gain.linearRampToValueAtTime(0.11, start + 0.012);
  body.gain.exponentialRampToValueAtTime(0.0001, start + 0.18);
  osc.connect(body).connect(ctx.destination);
  osc.start(start);
  osc.stop(start + 0.2);

  const length = Math.max(1, Math.floor(ctx.sampleRate * 0.055));
  const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < length; i += 1) {
    data[i] = (Math.random() * 2 - 1) * (1 - i / length) ** 2;
  }
  const noise = ctx.createBufferSource();
  const filter = ctx.createBiquadFilter();
  const snap = ctx.createGain();
  noise.buffer = buffer;
  filter.type = 'highpass';
  filter.frequency.value = 1800;
  snap.gain.value = 0.035;
  noise.connect(filter).connect(snap).connect(ctx.destination);
  noise.start(start);
}

/** Bright, short coin "ching" for money entering the offer. */
export function playCoinPlaced() {
  unlockAudio();
  if (!ctx) return;
  const start = ctx.currentTime;
  const notes = [
    { freq: 1318.51, at: 0, gain: 0.075 },
    { freq: 1760, at: 0.045, gain: 0.06 },
  ];
  for (const note of notes) {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    const at = start + note.at;
    osc.type = 'sine';
    osc.frequency.value = note.freq;
    gain.gain.setValueAtTime(0.0001, at);
    gain.gain.linearRampToValueAtTime(note.gain, at + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.22);
    osc.connect(gain).connect(ctx.destination);
    osc.start(at);
    osc.stop(at + 0.24);
  }
}

/** Soft, warm acknowledgement for Accept. */
export function playAccept() {
  unlockAudio();
  if (!ctx) return;
  const start = ctx.currentTime;
  const notes = [
    { freq: 528, at: 0, gain: 0.038 },
    { freq: 792, at: 0.07, gain: 0.026 },
  ];
  for (const note of notes) {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    const at = start + note.at;
    osc.type = 'sine';
    osc.frequency.value = note.freq;
    gain.gain.setValueAtTime(0.0001, at);
    gain.gain.linearRampToValueAtTime(note.gain, at + 0.025);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.38);
    osc.connect(gain).connect(ctx.destination);
    osc.start(at);
    osc.stop(at + 0.4);
  }
}

/** Final, lower confirmation: two stacked notes for Confirm, not Accept. */
export function playConfirm() {
  unlockAudio();
  if (!ctx) return;
  const start = ctx.currentTime;
  const notes = [
    { freq: 392, at: 0, gain: 0.08 },
    { freq: 587.33, at: 0.075, gain: 0.07 },
  ];
  for (const note of notes) {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    const at = start + note.at;
    osc.type = 'sawtooth';
    osc.frequency.value = note.freq;
    gain.gain.setValueAtTime(0.0001, at);
    gain.gain.linearRampToValueAtTime(note.gain, at + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.26);
    osc.connect(gain).connect(ctx.destination);
    osc.start(at);
    osc.stop(at + 0.28);
  }
}

/** Warm two-note lock-in for a completed Terminus deposit. */
export function playDeposit() {
  unlockAudio();
  if (!ctx) return;
  const start = ctx.currentTime;
  const notes = [
    { freq: 329.63, at: 0, gain: 0.07 },
    { freq: 493.88, at: 0.09, gain: 0.065 },
  ];
  for (const note of notes) {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    const at = start + note.at;
    osc.type = 'sine';
    osc.frequency.value = note.freq;
    gain.gain.setValueAtTime(0.0001, at);
    gain.gain.linearRampToValueAtTime(note.gain, at + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.3);
    osc.connect(gain).connect(ctx.destination);
    osc.start(at);
    osc.stop(at + 0.32);
  }
}

/** Bright rising arpeggio when Terminus settles. */
export function playSettle() {
  unlockAudio();
  if (!ctx) return;
  const start = ctx.currentTime;
  const notes = [
    { freq: 523.25, at: 0, gain: 0.065 },
    { freq: 659.25, at: 0.07, gain: 0.06 },
    { freq: 783.99, at: 0.14, gain: 0.055 },
  ];
  for (const note of notes) {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    const at = start + note.at;
    osc.type = 'triangle';
    osc.frequency.value = note.freq;
    gain.gain.setValueAtTime(0.0001, at);
    gain.gain.linearRampToValueAtTime(note.gain, at + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.26);
    osc.connect(gain).connect(ctx.destination);
    osc.start(at);
    osc.stop(at + 0.28);
  }
}

/** Final major fanfare for a completed trade. */
export function playVictory() {
  unlockAudio();
  if (!ctx) return;
  const start = ctx.currentTime;
  const notes = [
    { freq: 523.25, at: 0, gain: 0.07 },
    { freq: 659.25, at: 0.1, gain: 0.07 },
    { freq: 783.99, at: 0.2, gain: 0.07 },
    { freq: 1046.5, at: 0.32, gain: 0.085 },
  ];
  for (const note of notes) {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    const at = start + note.at;
    osc.type = 'sine';
    osc.frequency.value = note.freq;
    gain.gain.setValueAtTime(0.0001, at);
    gain.gain.linearRampToValueAtTime(note.gain, at + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.55);
    osc.connect(gain).connect(ctx.destination);
    osc.start(at);
    osc.stop(at + 0.58);
  }
}
