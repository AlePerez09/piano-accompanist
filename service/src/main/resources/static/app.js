import { addPiece, listPieces, loadMidi, loadProgress, removePiece, saveSession } from "./data.js";
import { importMidi, loadEngine } from "./engine.js";
import { createRoll } from "./roll.js";
import { outputDelay, playComputer, playPlayer, startSound } from "./sound.js";

const $ = (id) => document.getElementById(id);
const seconds = () => performance.now() / 1000;

/** Accompaniment is scheduled this far ahead so timer delays cannot be heard. */
const LOOK_AHEAD = 0.03;
/** Physical keys laid out like a piano, starting from a G. */
const KEYS = ["KeyA", "KeyW", "KeyS", "KeyE", "KeyD", "KeyF", "KeyT", "KeyG", "KeyY",
  "KeyH", "KeyJ", "KeyI", "KeyK", "KeyO", "KeyL", "KeyP", "Semicolon", "Quote"];
const LABELS = { Semicolon: ";", Quote: "'" };
const LOWEST_G = 7;
const HIGHEST_G = 103;

let pieces, piece, engine, render, session;
let firstKey = 55; // The pitch played by the A key.

async function main() {
  if (touch.matches) $("input").textContent = "Tap the keys to play, or connect a MIDI piano.";
  requestAnimationFrame(frame);
  offerMidi();
  await refreshPieces();
  await openPiece(pieces[0].id);
}

// --- Choosing a piece ---

async function refreshPieces() {
  pieces = await listPieces();
  $("piece").replaceChildren(...pieces.map((p) => new Option(p.title, p.id)));
}

async function openPiece(id) {
  lock(true);
  $("error").textContent = "";
  setStatus("Loading");
  try {
    const progress = await loadProgress(id);
    engine = await loadEngine(await loadMidi(id));
    piece = pieces.find((p) => p.id === id);
    session = undefined;
    render = createRoll($("roll"), engine);
    $("title").textContent = document.title = piece.title;
    $("tempo").textContent = "";
    $("remove").hidden = piece.builtIn;
    const canSimulate = engine.simulate(0, 0).length > 0;
    for (const part of [document.querySelector(".simulated"), $("demo")]) part.hidden = !canSimulate;
    firstKey = bestOctave();
    buildKeys();
    hint(0);
    showProgress(progress);
    setStatus("Ready when you are");
  } catch (error) {
    setStatus("Could not open this piece");
    $("error").textContent = error.message;
  } finally {
    if (piece) $("piece").value = piece.id;
    lock(false);
  }
}

/** Stops the piece changing during a performance, or anything starting during a load. */
function lock(locked, playing = false) {
  for (const id of ["piece", "add", "remove", "demo"]) $(id).disabled = locked;
  $("play").disabled = (locked && !playing) || !piece;
}

$("piece").addEventListener("change", (event) => openPiece(event.target.value));

$("remove").addEventListener("click", async () => {
  if (!confirm(`Remove "${piece.title}" and its practice history?`)) return;
  try {
    await removePiece(piece.id);
    await refreshPieces();
    await openPiece(pieces[0].id);
  } catch (error) {
    $("error").textContent = `The piece could not be removed. ${error.message}`;
  }
});

let incoming; // The MIDI file being added, and the part chosen from it.

$("add").addEventListener("click", () => $("file").click());
$("file").addEventListener("change", async (event) => {
  const [file] = event.target.files;
  event.target.value = ""; // So choosing the same file again still counts.
  if (!file) return;
  $("error").textContent = "";
  try {
    incoming = { source: await importMidi(await file.arrayBuffer()) };
  } catch (error) {
    // The engine explains expected problems; a crash means the file is damaged.
    const reason = error instanceof WebAssembly.RuntimeError ? "The file seems to be damaged." : error.message;
    $("error").textContent = `${file.name} could not be added. ${reason}`;
    return;
  }
  const { parts } = incoming.source;
  $("import-part").replaceChildren(...parts.map((p, i) =>
    new Option(`${p.name} (${p.notes} ${p.notes === 1 ? "note" : "notes"})`, i)));
  // The melody is usually the highest part, ignoring those that barely play.
  const busiest = Math.max(...parts.map((p) => p.notes));
  const likely = parts.filter((p) => p.notes >= busiest / 4);
  $("import-part").value = parts.indexOf(likely.reduce((a, b) => (b.averagePitch > a.averagePitch ? b : a)));
  $("import-title").value = file.name.replace(/\.midi?$/i, "").replace(/[_-]+/g, " ").trim().slice(0, 100);
  $("import").showModal();
  choosePart();
});

function choosePart() {
  $("import-error").textContent = $("import-summary").textContent = "";
  incoming.chosen = undefined;
  try {
    const { parts } = incoming.source;
    const part = Number($("import-part").value);
    incoming.chosen = incoming.source.choose(part);
    const { notes } = incoming.chosen;
    const total = parts.reduce((sum, p) => sum + p.notes, 0);
    $("import-summary").textContent = `You play ${notes} notes and the computer plays the other ${total - notes}.`
      + (notes < parts[part].notes ? " Where this part has chords or a lower line, you play the top notes." : "");
  } catch (error) {
    $("import-error").textContent = error.message;
  }
  $("import-add").disabled = !incoming.chosen;
}
$("import-part").addEventListener("change", choosePart);
$("import-cancel").addEventListener("click", () => $("import").close());

$("import-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  $("import-add").disabled = true;
  $("import-error").textContent = "";
  try {
    const added = await addPiece($("import-title").value, incoming.chosen.midi);
    $("import").close();
    await refreshPieces();
    await openPiece(added.id);
  } catch (error) {
    $("import-error").textContent = error.message;
    $("import-add").disabled = false;
  }
});

// --- Performing ---

function begin(script) {
  $("error").textContent = "";
  startSound();
  keepScreenOn();
  engine.start();
  session = {
    script, // Key presses to simulate, or undefined when a person is playing.
    started: seconds(),
    presses: [], marks: new Map(), slips: [],
    position: -1, onset: 0, secondsPerBeat: 0.5,
    timer: setInterval(tick, 10),
  };
  hint(0);
  $("play").textContent = script ? "Stop" : "Finish and save";
  lock(true, true);
  $("tempo").textContent = "";
  // On a small screen the button can be below the score it starts.
  const { top, bottom } = $("roll").getBoundingClientRect();
  if (top < 0 || bottom > innerHeight) $("stage").scrollIntoView({ behavior: "smooth" });
  setStatus(script ? "Simulated player starting" : "Listening. Start with the highlighted key.");
}

async function finish() {
  const { presses, script, timer } = session;
  clearInterval(timer);
  screenLock?.release();
  session.over = true;
  $("play").textContent = "Start playing";
  if (script || presses.length === 0) {
    lock(false);
    setStatus("Ready when you are");
    return;
  }
  setStatus("Saving");
  lock(true);
  try {
    showProgress(await saveSession(piece.id, presses));
    setStatus("Saved. Your review is below.");
  } catch (error) {
    setStatus("Not saved");
    $("error").textContent = `This session could not be saved. ${error.message}`;
  }
  lock(false);
}

const performing = () => session && !session.over;

let screenLock;

/** Playing a MIDI piano does not touch the phone, which would otherwise go to sleep. */
async function keepScreenOn() {
  try {
    screenLock = await navigator.wakeLock?.request("screen");
    if (!performing()) screenLock?.release();
  } catch {
    // Not allowed, for example on low battery. Playing still works.
  }
}
// Browsers drop the lock whenever the page is hidden.
document.addEventListener("visibilitychange", () => {
  if (!document.hidden && performing()) keepScreenOn();
});

function tick() {
  const now = seconds() - session.started;
  const { script } = session;
  while (script?.length && script[0].time <= now) {
    const { pitch, time } = script.shift();
    handle(pitch, time, true);
    flash(pitch);
  }
  for (const cue of engine.poll(now + LOOK_AHEAD + outputDelay())) {
    playComputer(cue.pitch, session.started + cue.time, cue.seconds);
  }
  if (script?.length === 0 && now > session.onset + 3) finish();
}

/** A key pressed by the person, at a performance.now() time in milliseconds. */
function press(pitch, milliseconds, audible) {
  if (session?.script && !session.over) return;
  if (performing()) {
    handle(pitch, Math.max(0, milliseconds / 1000 - session.started), audible);
  } else if (audible) {
    startSound();
    playPlayer(pitch, seconds());
  }
}

function handle(pitch, time, audible) {
  if (audible) playPlayer(pitch, session.started + time);
  const s = session;
  time = Math.max(time, s.presses.at(-1)?.time ?? 0);
  const { position, movement, secondsPerBeat } = engine.press(pitch, time);
  s.presses.push({ time, pitch, position, movement });
  s.secondsPerBeat = secondsPerBeat;

  if (movement === "STAYED") {
    s.slips.push({ beat: beatAt(time), pitch });
    if (position >= 0) setStatus("Checking your place");
    return;
  }
  if (movement === "JUMPED") {
    const beat = engine.melody[position].beat;
    setStatus(`Found you in bar ${Math.floor(beat / engine.beatsPerBar) + 1}`);
    for (const note of [...s.marks.keys()]) if (note >= position) s.marks.delete(note);
    s.slips = s.slips.filter((slip) => slip.beat < beat);
    s.foundAt = time;
  } else if (!(time < s.foundAt + 1.5)) {
    setStatus("Following you");
  }
  s.marks.set(position, engine.melody[position].pitch === pitch ? "right" : "wrong");
  s.position = position;
  hint(position + 1);
  s.onset = time;
  $("tempo").textContent = `${Math.round(60 / secondsPerBeat)} beats per minute`;
}

/** Where the music has got to: moving with the beat, but waiting at the next note. */
function beatAt(time) {
  const { position, onset, secondsPerBeat } = session;
  if (position < 0) return engine.melody[0].beat;
  const note = engine.melody[position];
  const next = engine.melody[position + 1]?.beat ?? note.beat + note.beats;
  return Math.min(next, note.beat + (time - onset) / secondsPerBeat);
}

function frame() {
  const beat = session ? beatAt(performing() ? seconds() - session.started : Infinity) : engine?.melody[0].beat;
  render?.({ beat, marks: session?.marks ?? new Map(), slips: session?.slips ?? [] });
  requestAnimationFrame(frame);
}

function setStatus(text) {
  if ($("status").textContent !== text) $("status").textContent = text;
}

// --- Input ---

const touch = matchMedia("(pointer: coarse)");
const isBlack = (pitch) => [1, 3, 6, 8, 10].includes(pitch % 12);

/** The G to start the letter keys from so that they reach the most melody notes. */
function bestOctave() {
  const reach = (g) => engine.melody.filter((n) => n.pitch >= g && n.pitch < g + KEYS.length).length;
  let best = 55;
  for (let g = LOWEST_G; g <= HIGHEST_G; g += 12) if (reach(g) > reach(best)) best = g;
  return best;
}

function buildKeys() {
  // Everything in the melody and under the letter keys, ending on white keys.
  const pitches = engine.melody.map((n) => n.pitch);
  let lowest = Math.max(0, Math.min(firstKey, ...pitches) - 2);
  let highest = Math.min(127, Math.max(firstKey + KEYS.length - 1, ...pitches) + 2);
  while (isBlack(lowest)) lowest--;
  while (isBlack(highest)) highest++;
  const range = Array.from({ length: highest - lowest + 1 }, (_, i) => lowest + i);
  const whiteKeys = range.filter((p) => !isBlack(p)).length;
  const width = 100 / whiteKeys;
  const board = document.createElement("div");
  board.style.width = `max(100%, ${whiteKeys * (touch.matches ? 44 : 22)}px)`;
  const next = $("keys").querySelector(".next")?.dataset.pitch;
  $("keys").replaceChildren(board);
  let whites = 0;
  for (const pitch of range) {
    const key = document.createElement("button");
    const black = isBlack(pitch);
    key.className = black ? "black" : "white";
    key.dataset.pitch = pitch;
    key.tabIndex = -1; // The letter keys already do this job.
    key.textContent = label(KEYS[pitch - firstKey]);
    key.style.width = `${black ? width * 0.62 : width}%`;
    key.style.left = `${black ? (whites - 0.31) * width : whites * width}%`;
    if (!black) whites++;
    if (key.dataset.pitch === next) key.classList.add("next");
    board.append(key);
  }
  const reachable = pitches.every((p) => p >= firstKey && p < firstKey + KEYS.length);
  $("octave").textContent = reachable ? "" : "This piece is wider than the letter keys. Press Z or X to move them an octave down or up.";
}

const label = (code) => (code ? LABELS[code] ?? code.slice(3) : "");

$("keys").addEventListener("pointerdown", (event) => {
  const { pitch } = event.target.dataset;
  if (!pitch) return;
  event.preventDefault();
  press(Number(pitch), event.timeStamp, true);
  flash(pitch);
});

/** Highlights the key for the given melody note. */
function hint(note) {
  $("keys").querySelector(".next")?.classList.remove("next");
  const pitch = engine.melody[note]?.pitch;
  const key = $("keys").querySelector(`[data-pitch="${pitch}"]`);
  if (!key) return;
  key.classList.add("next");
  // Bring keys near the edge of a small screen into view.
  const { scrollLeft, clientWidth } = $("keys");
  const left = key.offsetLeft - scrollLeft;
  if (left < key.offsetWidth * 2 || left > clientWidth - key.offsetWidth * 3) {
    $("keys").scrollTo({ left: key.offsetLeft - clientWidth / 2, behavior: "smooth" });
  }
}

function flash(pitch) {
  const key = $("keys").querySelector(`[data-pitch="${pitch}"]`);
  key?.classList.add("down");
  setTimeout(() => key?.classList.remove("down"), 180);
}

addEventListener("keydown", (event) => {
  if (!engine || event.repeat || event.ctrlKey || event.metaKey || event.altKey) return;
  if (event.target.tagName === "SELECT" || $("import").open) return;
  const shift = { KeyZ: -12, KeyX: 12 }[event.code];
  if (shift) {
    const moved = firstKey + shift;
    if (moved < LOWEST_G || moved > HIGHEST_G) return;
    firstKey = moved;
    buildKeys();
    return;
  }
  const index = KEYS.indexOf(event.code);
  if (index < 0) return;
  event.preventDefault(); // Firefox opens its search bar on the quote key.
  press(firstKey + index, event.timeStamp, true);
  flash(firstKey + index);
});

/** Connects straight away if allowed before; otherwise offers a button that asks. */
async function offerMidi() {
  if (!navigator.requestMIDIAccess) return;
  const permission = await navigator.permissions?.query({ name: "midi" }).catch(() => undefined);
  if (permission?.state === "granted") await connectMidi();
  else $("connect").hidden = false;
}

async function connectMidi() {
  let access;
  try {
    access = await navigator.requestMIDIAccess();
  } catch {
    $("input").textContent = "The browser did not allow a MIDI connection. You can change this in its site settings.";
    return;
  }
  $("connect").hidden = true;
  const refresh = () => {
    const pianos = [...access.inputs.values()].filter((input) => input.state === "connected");
    for (const piano of pianos) piano.onmidimessage = onMidi;
    $("echo-option").hidden = pianos.length === 0;
    $("input").textContent = pianos.length
      ? `Connected to ${pianos.map((p) => p.name).join(", ")}.`
      : "No MIDI piano found yet. Plug it in and it will connect by itself.";
  };
  access.onstatechange = refresh;
  refresh();
}
$("connect").addEventListener("click", connectMidi);

function onMidi({ data: [status, pitch, velocity], timeStamp }) {
  if ((status & 0xf0) !== 0x90 || velocity === 0) return;
  press(pitch, timeStamp, $("echo").checked);
  flash(pitch);
}

// --- Practice review ---

function showProgress({ sessions, focus }) {
  const percent = (value) => `${Math.round(value * 100)}%`;
  if (sessions.length === 0) {
    $("advice").textContent = "Play the piece once and your results will appear here.";
  } else if (focus.length === 0) {
    $("advice").textContent = "No weak spots in your recent sessions.";
  } else {
    const reasons = focus.map((b) => `bar ${b.bar} (${b.mistakes
      ? `${b.mistakes} ${b.mistakes === 1 ? "mistake" : "mistakes"}`
      : `tempo drifts ${percent(b.drift)}`})`);
    $("advice").textContent = `Practise next: ${reasons.join(", ")}.`;
  }
  $("history").hidden = sessions.length === 0;
  $("history").tBodies[0].replaceChildren(...sessions.map((s) => {
    const row = document.createElement("tr");
    const played = new Date(s.playedAt).toLocaleString([], { dateStyle: "medium", timeStyle: "short" });
    for (const value of [played, percent(s.accuracy), s.wrong, s.missed, s.extra, percent(s.drift)]) {
      row.insertCell().textContent = value;
    }
    return row;
  }));
}

$("play").addEventListener("click", (event) => {
  event.currentTarget.blur(); // So playing notes cannot press the button again.
  performing() ? finish() : begin();
});
$("demo").addEventListener("click", () =>
  begin(engine.simulate(Number($("scenario").value), Math.floor(Math.random() * 2 ** 32))));

main().catch((error) => {
  setStatus("Could not start");
  $("error").textContent = error.message;
});
