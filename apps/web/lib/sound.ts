'use client';

/**
 * Tiny UI sound engine built on the Web Audio API — no audio files, works
 * offline in the Electron shell. Every sound is a short phrase (PHRASES) played
 * by the instrument of the chosen style (STYLES). Controlled by the user's
 * preferences (see `configureSound`, wired from SoundSync). A sound is a no-op
 * when disabled, at volume 0, or before the first user gesture (autoplay policy).
 */

export const SOUND_STYLES = [
  { key: 'soft', label: 'Morbido' },
  { key: 'crystal', label: 'Cristallo' },
  { key: 'classic', label: 'Classico' },
] as const;
export type SoundStyle = (typeof SOUND_STYLES)[number]['key'];

/** Every UI sound, in the order shown in the preferences. */
export const SOUND_TYPES = [
  { key: 'success', label: 'Conferma' },
  { key: 'error', label: 'Errore' },
  { key: 'in', label: 'Carico' },
  { key: 'out', label: 'Scarico' },
  { key: 'scan', label: 'Codice letto' },
  { key: 'remove', label: 'Eliminazione' },
  { key: 'notify', label: 'Notifica' },
  { key: 'open', label: 'Apertura' },
  { key: 'close', label: 'Chiusura' },
  { key: 'print', label: 'Stampa' },
  { key: 'click', label: 'Clic' },
] as const;
export type SoundType = (typeof SOUND_TYPES)[number]['key'];

export interface SoundConfig {
  enabled: boolean;
  /** 0..1 */
  volume: number;
  style: SoundStyle;
  /** Play the small sounds of the interface: clicks, opening and closing. */
  clicks: boolean;
}

/** f: Hz; to: glide target; at/dur: seconds. */
type Note = { f: number; to?: number; at?: number; dur: number; gain?: number; wave?: OscillatorType };

/** Rising = something comes in, falling = something goes out. */
const PHRASES: Record<SoundType, Note[]> = {
  success: [{ f: 784, dur: 0.22 }, { f: 1047, at: 0.085, dur: 0.38 }],
  error: [{ f: 349, dur: 0.2 }, { f: 262, at: 0.14, dur: 0.34 }],
  in: [{ f: 523, dur: 0.18 }, { f: 659, at: 0.07, dur: 0.2 }, { f: 784, at: 0.14, dur: 0.36 }],
  out: [{ f: 784, dur: 0.18 }, { f: 659, at: 0.07, dur: 0.2 }, { f: 523, at: 0.14, dur: 0.36 }],
  scan: [{ f: 1319, dur: 0.14, gain: 0.8 }],
  remove: [{ f: 494, to: 262, dur: 0.26, gain: 1.1 }],
  notify: [{ f: 880, dur: 0.4 }, { f: 1319, at: 0.13, dur: 0.6, gain: 0.8 }],
  open: [{ f: 587, dur: 0.14, gain: 0.6 }, { f: 880, at: 0.05, dur: 0.2, gain: 0.6 }],
  close: [{ f: 880, dur: 0.12, gain: 0.5 }, { f: 587, at: 0.05, dur: 0.2, gain: 0.5 }],
  // The paper feeding, then the label out.
  print: [
    { f: 392, dur: 0.07, gain: 0.7 }, { f: 392, at: 0.075, dur: 0.07, gain: 0.7 }, { f: 392, at: 0.15, dur: 0.07, gain: 0.7 },
    { f: 659, at: 0.25, dur: 0.3, gain: 0.8 },
  ],
  click: [{ f: 1175, dur: 0.05, gain: 0.35 }],
};

const CLASSIC_SUCCESS: Note[] = [{ f: 660, dur: 0.12 }, { f: 880, at: 0.09, dur: 0.15 }];
const CLASSIC_OPEN: Note[] = [{ f: 520, dur: 0.1, wave: 'triangle' }, { f: 784, at: 0.06, dur: 0.12, wave: 'triangle' }];
/** The plain tones used up to 1.0.1. */
const CLASSIC: Record<SoundType, Note[]> = {
  success: CLASSIC_SUCCESS,
  in: CLASSIC_SUCCESS,
  out: CLASSIC_SUCCESS,
  remove: CLASSIC_SUCCESS,
  error: [{ f: 311, dur: 0.16, wave: 'square', gain: 0.64 }, { f: 233, at: 0.12, dur: 0.2, wave: 'square', gain: 0.64 }],
  scan: CLASSIC_OPEN,
  open: CLASSIC_OPEN,
  notify: [{ f: 784, dur: 0.14 }, { f: 1047, at: 0.11, dur: 0.18 }],
  close: [{ f: 784, dur: 0.1, wave: 'triangle' }, { f: 520, at: 0.06, dur: 0.12, wave: 'triangle' }],
  print: [
    { f: 330, dur: 0.05 }, { f: 330, at: 0.075, dur: 0.05 }, { f: 330, at: 0.15, dur: 0.05 },
    { f: 660, at: 0.25, dur: 0.14 },
  ],
  click: [{ f: 880, dur: 0.05, gain: 0.44 }],
};

/** partials: [frequency ratio, level, decay time ratio]. */
type Instrument = {
  phrases: Record<SoundType, Note[]>;
  partials: [number, number, number][];
  gain: number;
  attack: number;
  pitch?: number;
  /** Low-pass cutoff (Hz) and room amount: they turn a beep into an "object". */
  cutoff?: number;
  room?: number;
};
const STYLES: Record<SoundStyle, Instrument> = {
  // Wooden bar (marimba): strong fundamental, a quick 4th partial as the "knock".
  soft: { phrases: PHRASES, partials: [[1, 1, 1], [2, 0.12, 0.6], [4, 0.22, 0.22]], gain: 0.4, attack: 0.004, cutoff: 3800, room: 0.14 },
  // Small bell: inharmonic partials, an octave-ish higher, more room.
  crystal: { phrases: PHRASES, partials: [[1, 1, 1], [2.01, 0.3, 0.7], [3.03, 0.16, 0.45], [5.4, 0.07, 0.2]], gain: 0.32, attack: 0.003, pitch: 1.5, cutoff: 9000, room: 0.24 },
  classic: { phrases: CLASSIC, partials: [[1, 1, 1]], gain: 0.5, attack: 0.012 },
};

/** Room response shared by all sounds: 0.35 s of decaying noise. */
const rooms = new WeakMap<BaseAudioContext, AudioBuffer>();
function roomOf(context: BaseAudioContext): AudioBuffer {
  let buffer = rooms.get(context);
  if (!buffer) {
    const length = Math.floor(context.sampleRate * 0.35);
    buffer = context.createBuffer(2, length, context.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const data = buffer.getChannelData(ch);
      for (let i = 0; i < length; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / length) ** 4;
    }
    rooms.set(context, buffer);
  }
  return buffer;
}

/** Schedule a sound on any audio context; returns how long it lasts (seconds). */
export function renderSound(context: BaseAudioContext, type: SoundType, style: SoundStyle, volume: number, when: number): number {
  const tool = STYLES[style];
  // Loudness is perceived logarithmically: this makes the lower half usable.
  const level = 1.4 * volume ** 1.5 * tool.gain;

  const input: AudioNode = context.createGain();
  let out = input;
  if (tool.cutoff) {
    const filter = context.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = tool.cutoff;
    out = input.connect(filter);
  }
  out.connect(context.destination);
  if (tool.room) {
    const room = context.createConvolver();
    room.buffer = roomOf(context);
    const wet = context.createGain();
    wet.gain.value = tool.room;
    out.connect(room).connect(wet).connect(context.destination);
  }

  let end = 0;
  for (const note of tool.phrases[type]) {
    const start = when + (note.at ?? 0);
    for (const [ratio, amount, decay] of tool.partials) {
      const osc = context.createOscillator();
      const g = context.createGain();
      const f = note.f * ratio * (tool.pitch ?? 1);
      const dur = Math.max(note.dur * decay, tool.attack * 2);
      osc.type = note.wave ?? 'sine';
      osc.frequency.setValueAtTime(f, start);
      if (note.to) osc.frequency.exponentialRampToValueAtTime((f * note.to) / note.f, start + dur);
      // Fast attack, exponential decay — a soft, click-free envelope.
      g.gain.setValueAtTime(0.0001, start);
      g.gain.exponentialRampToValueAtTime(Math.max(level * (note.gain ?? 1) * amount, 0.0002), start + tool.attack);
      g.gain.exponentialRampToValueAtTime(0.0001, start + dur);
      osc.connect(g).connect(input);
      osc.start(start);
      osc.stop(start + dur + 0.02);
      end = Math.max(end, start + dur - when);
    }
  }
  return end + (tool.room ? 0.35 : 0);
}

let config: SoundConfig = { enabled: true, volume: 0.5, style: 'soft', clicks: true };

const CONFIG_KEY = 'soundConfig';

/** Sync the engine with the user's saved preferences. */
export function configureSound(patch: Partial<SoundConfig>) {
  config = { ...config, ...patch };
  config.volume = Math.min(Math.max(config.volume, 0), 1);
  try {
    localStorage.setItem(CONFIG_KEY, JSON.stringify(config));
  } catch {
    /* not remembered, still works */
  }
}

/** Until the login, when the preferences aren't known: as last used on this PC. */
export function restoreSound() {
  try {
    const { enabled, volume, style, clicks } = JSON.parse(localStorage.getItem(CONFIG_KEY) ?? '{}') as Partial<SoundConfig>;
    if (typeof enabled === 'boolean') config.enabled = enabled;
    if (typeof volume === 'number' && volume >= 0 && volume <= 1) config.volume = volume;
    if (SOUND_STYLES.some((s) => s.key === style)) config.style = style!;
    if (typeof clicks === 'boolean') config.clicks = clicks;
  } catch {
    /* the defaults */
  }
}

let ctx: AudioContext | null = null;
let unlocked = false;

/**
 * Create and warm up the audio graph on the first user gesture. A new
 * AudioContext takes a moment to spin up, so the very first tone would otherwise
 * come out quieter than the rest: a silent blip gets it running beforehand.
 */
export function unlockAudio() {
  if (unlocked) return;
  try {
    ctx = new AudioContext();
    void ctx.resume();
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    g.gain.value = 0.00005; // effectively silent
    osc.connect(g).connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.03);
    roomOf(ctx);
    unlocked = true;
  } catch {
    /* no audio available: every sound stays a no-op */
  }
}

/**
 * Generic feedback, from the least to the most telling: redundant when a sound
 * that says as much, or more, has just played. The others always play.
 */
const GENERIC: Partial<Record<SoundType, number>> = { click: 0, open: 1, close: 1, success: 2 };
const SPECIFIC = 3;
const rank = (type: SoundType) => GENERIC[type] ?? SPECIFIC;
let last: { type: SoundType; at: number } | null = null;

/** Play a named UI sound (respects the user's preferences). */
export function playSound(type: SoundType) {
  if (!unlocked || !config.enabled || config.volume <= 0 || (rank(type) <= 1 && !config.clicks)) return;
  // One action often reports twice (its own sound + the toast): play it once.
  const now = Date.now();
  if (last && now - last.at < 250 && (last.type === type || (rank(type) < SPECIFIC && rank(type) <= rank(last.type)))) return;
  last = { type, at: now };
  previewSound(type);
}

/** Play a sound with the current style and volume, whatever else is playing. */
export function previewSound(type: SoundType) {
  // Not unlocked: the sound would be queued and burst out at the first click.
  if (!ctx || !unlocked) return;
  if (ctx.state === 'suspended') void ctx.resume();
  // Small lead so the attack isn't clipped right at context start.
  renderSound(ctx, type, config.style, config.volume, ctx.currentTime + 0.02);
}
