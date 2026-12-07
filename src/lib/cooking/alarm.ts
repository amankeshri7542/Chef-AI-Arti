// Kitchen alarm — a short WebAudio chime + a long vibration. No audio files.
//
// Browsers only let audio start after a user gesture, so call primeAudio()
// from the tap that starts a timer; the chime can then play later on its own.

type AudioCtor = typeof AudioContext;

let ctx: AudioContext | null = null;

function getCtx(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  if (ctx) return ctx;
  const Ctor: AudioCtor | undefined =
    window.AudioContext ?? (window as unknown as { webkitAudioContext?: AudioCtor }).webkitAudioContext;
  if (!Ctor) return null;
  try {
    ctx = new Ctor();
  } catch {
    ctx = null;
  }
  return ctx;
}

/** Unlock audio inside a user gesture (timer start / seeti tap). */
export function primeAudio(): void {
  const c = getCtx();
  if (c && c.state === 'suspended') void c.resume().catch(() => {});
}

/** Three warm rising beeps (~1s). Quietly does nothing if audio is blocked. */
export function playChime(): void {
  const c = getCtx();
  if (!c) return;
  try {
    if (c.state === 'suspended') void c.resume().catch(() => {});
    const start = c.currentTime + 0.05;
    const notes = [784, 988, 1175]; // G5, B5, D6 — bright enough to hear over a kadhai
    notes.forEach((freq, i) => {
      const t = start + i * 0.32;
      const osc = c.createOscillator();
      const gain = c.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, t);
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.exponentialRampToValueAtTime(0.35, t + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.28);
      osc.connect(gain);
      gain.connect(c.destination);
      osc.start(t);
      osc.stop(t + 0.3);
    });
  } catch {
    // ignore — vibration + banner still fire
  }
}

/** Long, unmistakable buzz for "time is up". */
export function vibrateAlarm(): void {
  if (typeof navigator === 'undefined' || typeof navigator.vibrate !== 'function') return;
  try {
    navigator.vibrate([400, 150, 400, 150, 600]);
  } catch {
    // ignore
  }
}
