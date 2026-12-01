type GameSoundType = 'eliminate' | 'undo' | 'win' | 'miss';

let sharedAudioContext: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const AudioCtx = window.AudioContext ?? (window as unknown as {webkitAudioContext?: typeof AudioContext}).webkitAudioContext;
  if (!AudioCtx) return null;
  if (!sharedAudioContext) {
    sharedAudioContext = new AudioCtx();
  }
  if (sharedAudioContext.state === 'suspended') {
    sharedAudioContext.resume().catch(() => undefined);
  }
  return sharedAudioContext;
}

function playTone(ctx: AudioContext, frequency: number, durationSec: number, startOffset: number, type: OscillatorType, volume = 0.06) {
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  const now = ctx.currentTime + startOffset;

  osc.type = type;
  osc.frequency.setValueAtTime(frequency, now);

  gain.gain.setValueAtTime(0.001, now);
  gain.gain.exponentialRampToValueAtTime(volume, now + 0.015);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + durationSec);

  osc.connect(gain);
  gain.connect(ctx.destination);

  osc.start(now);
  osc.stop(now + durationSec + 0.02);
}

export function playGameSound(sound: GameSoundType): void {
  try {
    const ctx = getAudioContext();
    if (!ctx) return;

    if (sound === 'eliminate') {
      playTone(ctx, 420, 0.08, 0, 'triangle', 0.05);
      playTone(ctx, 310, 0.1, 0.06, 'triangle', 0.045);
    } else if (sound === 'undo') {
      playTone(ctx, 390, 0.08, 0, 'sine', 0.045);
      playTone(ctx, 520, 0.1, 0.05, 'sine', 0.05);
    } else if (sound === 'win') {
      playTone(ctx, 523.25, 0.11, 0, 'sine', 0.06);
      playTone(ctx, 659.25, 0.11, 0.09, 'sine', 0.06);
      playTone(ctx, 783.99, 0.22, 0.18, 'sine', 0.07);
    } else if (sound === 'miss') {
      playTone(ctx, 329.63, 0.11, 0, 'triangle', 0.05);
      playTone(ctx, 261.63, 0.18, 0.1, 'triangle', 0.05);
    }
  } catch {
    // Audio feedback is optional and never blocks gameplay.
  }
}
