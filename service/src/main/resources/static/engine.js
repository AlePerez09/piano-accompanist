// Typed access to the Rust engine. See engine-web/src/lib.rs.
const MOVEMENTS = ["STAYED", "ADVANCED", "JUMPED", "COMPLETED"];

/** Starts a separate copy of the engine holding the given MIDI file. */
async function open(midi) {
  const wasm = await (await fetch("engine.wasm")).arrayBuffer();
  const { exports: rust } = (await WebAssembly.instantiate(wasm)).instance;
  const at = rust.input(midi.byteLength);
  new Uint8Array(rust.memory.buffer, at, midi.byteLength).set(new Uint8Array(midi));

  const rows = (count, width) => {
    const flat = new Float64Array(rust.memory.buffer, rust.output(), count * width);
    return Array.from({ length: count }, (_, i) => Array.from(flat.subarray(i * width, (i + 1) * width)));
  };
  const bytes = (length) => new Uint8Array(rust.memory.buffer, rust.bytes(), length).slice();
  const text = (length) => new TextDecoder().decode(bytes(length));
  const failure = () => new Error(`Sorry, ${text(rust.error())}.`);
  return { rust, rows, bytes, text, failure };
}

/** Loads a piece whose first part is the player's, ready to perform. */
export async function loadEngine(midi) {
  const { rust, rows, failure } = await open(midi);
  rust.choose(0);
  if (!rust.load(0)) throw failure();

  /** The player's part. Each step is one note, or several played together. */
  const steps = [];
  for (const [beat, beats, pitch, step] of rows(rust.player(), 4)) {
    steps[step] ??= { beat, beats: 0, notes: [] };
    steps[step].beats = Math.max(steps[step].beats, beats);
    steps[step].notes.push({ beat, beats, pitch });
  }
  return {
    beatsPerBar: rust.beats_per_bar(),
    steps,
    accompaniment: rows(rust.accompaniment(), 3).map(([beat, beats, pitch]) => ({ beat, beats, pitch })),
    /** Plays the whole piece, or repeats bars [first, last]. False if there is nothing to play there. */
    start: (bars) => rust.start(...(bars ?? [0, 0])) === 1,
    /** Moves the performance to a bar, to begin there. */
    skipTo: (bar) => rust.skip_to(bar) === 1,
    press(pitch, time) {
      const [[position, movement, confidence, secondsPerBeat]] = rows(rust.press(pitch, time), 4);
      return { position, movement: MOVEMENTS[movement], confidence, secondsPerBeat };
    },
    poll: (now) => rows(rust.poll(now), 3).map(([time, seconds, pitch]) => ({ time, seconds, pitch })),
    /** The key presses of a simulated player, with the step meant by each. Empty if the piece is too short. */
    simulate: (scenario, seed) => rows(rust.simulate(scenario, seed), 3).map(([time, pitch, step]) => ({ time, pitch, step })),
  };
}

/** Opens any MIDI file so its parts can be listed and some chosen for the player. */
export async function importMidi(midi) {
  const { rust, rows, bytes, text, failure } = await open(midi);
  const parts = rows(rust.parts(), 2);
  if (parts.length === 0) throw failure();
  return {
    parts: parts.map(([notes, averagePitch], i) => ({ name: text(rust.part_name(i)), notes, averagePitch })),
    /** Prepares the piece for { parts, topLine }: every note of those parts, or only their top line. */
    choose({ parts: chosen, topLine }) {
      for (const part of chosen) rust.choose(part);
      if (!rust.load(topLine ? 1 : 0)) throw failure();
      const notes = rust.player();
      const others = rust.accompaniment();
      const length = rust.save();
      if (!length) throw failure();
      return { notes, others, midi: bytes(length) };
    },
  };
}
