// Simple synthesized instruments. Times are in performance.now() seconds.
let audio, out, player, computer;

/** Browsers only allow sound after a click, so call this from one. */
export function startSound() {
  if (!audio) {
    audio = new AudioContext({ latencyHint: "interactive" });
    out = audio.createDynamicsCompressor();
    out.connect(audio.destination);
    const wave = (partials) =>
      audio.createPeriodicWave(new Float32Array(partials.length + 1), new Float32Array([0, ...partials]));
    player = { wave: wave([1, 0.5, 0.3, 0.15, 0.08]), gain: 0.32, pan: 0.25 };
    computer = { wave: wave([1, 0.25, 0.1]), gain: 0.1, pan: -0.25 };
  }
  audio.resume();
}

/** Seconds between playing a sound and hearing it, as the browser reports. */
export function outputDelay() {
  // Capped because a wild guess would be worse than none.
  return Math.min(0.25, audio?.outputLatency || audio?.baseLatency || 0);
}

export function playPlayer(pitch, time) {
  play(player, pitch, time, 0.9);
}

export function playComputer(pitch, time, seconds) {
  // The accompaniment is known in advance, so it can start early to land on time.
  play(computer, pitch, time - outputDelay(), seconds);
}

function play(voice, pitch, time, seconds) {
  const start = Math.max(audio.currentTime, audio.currentTime + time - performance.now() / 1000);
  const tone = new OscillatorNode(audio, { periodicWave: voice.wave, frequency: 440 * 2 ** ((pitch - 69) / 12) });
  const level = new GainNode(audio, { gain: 0 });
  const pan = new StereoPannerNode(audio, { pan: voice.pan });
  level.gain.setValueAtTime(0, start);
  level.gain.linearRampToValueAtTime(voice.gain, start + 0.006);
  level.gain.exponentialRampToValueAtTime(voice.gain * 0.3, start + Math.max(0.05, seconds));
  level.gain.linearRampToValueAtTime(0, start + Math.max(0.05, seconds) + 0.15);
  tone.connect(level).connect(pan).connect(out);
  tone.start(start);
  tone.stop(start + seconds + 0.3);
}
