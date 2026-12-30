// Typed access to the Rust engine. See engine-web/src/lib.rs.
const MOVEMENTS = ["STAYED", "ADVANCED", "JUMPED"];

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

/** Loads a piece whose first part is the melody, ready to perform. */
export async function loadEngine(midi) {
  const { rust, rows, failure } = await open(midi);
  const notes = (count) => rows(count, 3).map(([beat, beats, pitch]) => ({ beat, beats, pitch }));
  if (!rust.load(0)) throw failure();

  return {
    beatsPerBar: rust.beats_per_bar(),
    melody: notes(rust.melody()),
    accompaniment: notes(rust.accompaniment()),
    start: () => rust.start(),
    press(pitch, time) {
      const [[position, movement, confidence, secondsPerBeat]] = rows(rust.press(pitch, time), 4);
      return { position, movement: MOVEMENTS[movement], confidence, secondsPerBeat };
    },
    poll: (now) => rows(rust.poll(now), 3).map(([time, seconds, pitch]) => ({ time, seconds, pitch })),
    /** Empty if the piece is too short. */
    simulate: (scenario, seed) => rows(rust.simulate(scenario, seed), 2).map(([time, pitch]) => ({ time, pitch })),
  };
}

/** Opens any MIDI file so its parts can be listed and one chosen as the melody. */
export async function importMidi(midi) {
  const { rust, rows, bytes, text, failure } = await open(midi);
  const parts = rows(rust.parts(), 2);
  if (parts.length === 0) throw failure();
  return {
    parts: parts.map(([notes, averagePitch], i) => ({ name: text(rust.part_name(i)), notes, averagePitch })),
    /** The piece with this part's top line as the melody. */
    choose(part) {
      if (!rust.load(part)) throw failure();
      const notes = rust.melody();
      const length = rust.save();
      if (!length) throw failure();
      return { notes, midi: bytes(length) };
    },
  };
}
