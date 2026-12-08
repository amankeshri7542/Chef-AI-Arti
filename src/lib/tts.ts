// Web Speech helper with Hindi voice fallback.
// hi-IN is not installed on many budget Android phones — fall back to en-IN,
// then the device default (at least it reads something).

let voicesLoaded = false;

// Every speakText()/stopSpeaking() bumps this. A speak that was deferred while
// voices load checks it before talking, so a stop issued in that window (step
// change, closing Cook Mode, leaving the page) really silences it.
let generation = 0;

function pickVoice(): SpeechSynthesisVoice | null {
  const voices = window.speechSynthesis.getVoices();
  return (
    voices.find((v) => v.lang.toLowerCase().startsWith('hi')) ??
    voices.find((v) => v.lang.toLowerCase().replace('_', '-').startsWith('en-in')) ??
    null
  );
}

export function isTTSSupported(): boolean {
  return typeof window !== 'undefined' && 'speechSynthesis' in window;
}

export interface SpeakOptions {
  onend?: () => void;
  onerror?: () => void;
}

export function speakText(text: string, opts: SpeakOptions = {}): void {
  if (!isTTSSupported()) return;

  const myGeneration = ++generation;

  const speak = () => {
    if (myGeneration !== generation) return; // stopped or superseded meanwhile
    const utterance = new SpeechSynthesisUtterance(text);
    const voice = pickVoice();
    if (voice) {
      utterance.voice = voice;
      utterance.lang = voice.lang;
    } else {
      utterance.lang = 'hi-IN';
    }
    utterance.rate = 0.85; // slightly slower for older users
    utterance.pitch = 1.0;
    utterance.volume = 1.0;
    if (opts.onend) utterance.onend = opts.onend;
    if (opts.onerror) utterance.onerror = opts.onerror;

    window.speechSynthesis.cancel(); // stop any current speech
    window.speechSynthesis.speak(utterance);
  };

  // Voices load async on some browsers — wait for them on the first call
  if (!voicesLoaded && window.speechSynthesis.getVoices().length === 0) {
    window.speechSynthesis.onvoiceschanged = () => {
      voicesLoaded = true;
      window.speechSynthesis.onvoiceschanged = null;
      speak();
    };
    // Some Androids never fire onvoiceschanged — speak anyway after a beat
    setTimeout(() => {
      if (!voicesLoaded) {
        voicesLoaded = true;
        window.speechSynthesis.onvoiceschanged = null;
        speak();
      }
    }, 250);
    return;
  }

  voicesLoaded = true;
  speak();
}

export function stopSpeaking(): void {
  if (!isTTSSupported()) return;
  generation++; // cancels any speak still waiting for voices
  window.speechSynthesis.cancel();
}

export function isSpeaking(): boolean {
  if (!isTTSSupported()) return false;
  return window.speechSynthesis.speaking || window.speechSynthesis.pending;
}
