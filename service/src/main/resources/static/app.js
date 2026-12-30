import { addPiece, keepTake, listPieces, loadProgress, loadSource, removePiece, reportLink, saveSession } from "./data.js";
import { importMidi, loadEngine } from "./engine.js";
import { choices, describeHands, fromText, toText } from "./hands.js";
import { barRange, count, describe, fillHistory } from "./review.js";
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

let pieces, piece, source, hands, engine, render, session, progress;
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

/** The piece as a MIDI file for these hands, checked to be playable. */
async function prepare(from, choice) {
  const { midi } = from.choose(choice);
  const { steps } = await loadEngine(midi);
  if (steps.length < 2) throw new Error("The part you play needs at least two notes, one after the other.");
  return midi;
}

const handsKey = (id) => `accompanist-hands-${id}`;

/** Opens a piece with the given hands, or those last used for it. */
async function openPiece(id, newHands = fromText(localStorage.getItem(handsKey(id)) ?? "0")) {
  lock(true);
  $("error").textContent = "";
  setStatus("Loading");
  try {
    const newSource = await importMidi(await loadSource(id));
    const key = toText(newHands);
    const take = await keepTake(id, key, await prepare(newSource, newHands));
    const loaded = await loadProgress(id, key);
    const samePiece = piece?.id === id;
    engine = await loadEngine(take);
    [source, hands] = [newSource, newHands];
    localStorage.setItem(handsKey(id), key);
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
    const lastBar = barOf(engine.steps.length - 1);
    for (const input of [$("first-bar"), $("last-bar")]) input.max = lastBar;
    if (!samePiece) { // Changing hands keeps the bars, to practise them with each.
      $("whole").checked = true;
      [$("first-bar").value, $("last-bar").value] = [1, Math.min(4, lastBar)];
    }
    $("practice-heading").textContent = source.parts.length > 1
      ? `Your practice: ${describeHands(source.parts, hands)}` : "Your practice";
    showProgress(loaded);
    setStatus("Ready when you are");
  } catch (error) {
    setStatus("Could not open this piece");
    $("error").textContent = error.message;
  } finally {
    if (piece) {
      $("piece").value = piece.id;
      showHands();
    }
    lock(false);
  }
}

const OTHER = "other";

function showHands() {
  $("hands").replaceChildren(
    ...choices(source.parts, hands).map(({ value, label }) => new Option(label, value)),
    new Option("Something else…", OTHER));
  $("hands").value = toText(hands);
}

$("hands").addEventListener("change", (event) => {
  const { value } = event.target;
  if (value !== OTHER) return openPiece(piece.id, fromText(value));
  event.target.value = toText(hands); // In case the dialog is cancelled.
  askForHands({ source, piece }, hands);
});

/** Stops the piece changing during a performance, or anything starting during a load. */
function lock(locked, playing = false) {
  for (const id of ["piece", "hands", "add", "remove", "demo", "share", "whole", "some", "first-bar", "last-bar"]) $(id).disabled = locked;
  $("play").disabled = (locked && !playing) || !piece;
}

$("piece").addEventListener("change", (event) => openPiece(event.target.value));

$("remove").addEventListener("click", async () => {
  if (!confirm(`Remove "${piece.title}" and its practice history?`)) return;
  try {
    await removePiece(piece.id);
    localStorage.removeItem(handsKey(piece.id));
    await refreshPieces();
    await openPiece(pieces[0].id);
  } catch (error) {
    $("error").textContent = `The piece could not be removed. ${error.message}`;
  }
});

// What the dialog is about: a source, the choice made from it, and either the
// file being added or the piece whose hands are being changed.
let incoming;

$("add").addEventListener("click", () => $("file").click());
$("file").addEventListener("change", async (event) => {
  const [file] = event.target.files;
  event.target.value = ""; // So choosing the same file again still counts.
  if (!file) return;
  $("error").textContent = "";
  let added;
  try {
    const midi = await file.arrayBuffer();
    added = { source: await importMidi(midi), midi };
  } catch (error) {
    // The engine explains expected problems; a crash means the file is damaged.
    const reason = error instanceof WebAssembly.RuntimeError ? "The file seems to be damaged." : error.message;
    $("error").textContent = `${file.name} could not be added. ${reason}`;
    return;
  }
  const { parts } = added.source;
  // The melody is usually the highest part, ignoring those that barely play.
  const busiest = Math.max(...parts.map((p) => p.notes));
  const likely = parts.filter((p) => p.notes >= busiest / 4)
    .reduce((a, b) => (b.averagePitch > a.averagePitch ? b : a));
  $("import-title").value = file.name.replace(/\.midi?$/i, "").replace(/[_-]+/g, " ").trim().slice(0, 100);
  askForHands(added, { parts: [parts.indexOf(likely)], topLine: false });
});

function askForHands(about, { parts, topLine }) {
  incoming = about;
  const adding = !about.piece;
  $("import-heading").textContent = adding ? "Add a piece" : `Choose what you play in ${about.piece.title}`;
  $("import-add").textContent = adding ? "Add piece" : "Use these";
  $("import-title").parentElement.hidden = $("import-title").disabled = !adding;
  $("import-parts").replaceChildren(...about.source.parts.map((p, i) => {
    const label = document.createElement("label");
    const box = Object.assign(document.createElement("input"), { type: "checkbox", value: i, checked: parts.includes(i) });
    label.append(box, ` ${p.name} (${count(p.notes, "note")})`);
    return label;
  }));
  $(topLine ? "import-top" : "import-all").checked = true;
  $("import").showModal();
  chooseParts();
}

function chooseParts() {
  $("import-error").textContent = $("import-summary").textContent = "";
  incoming.chosen = undefined;
  try {
    const chosen = {
      parts: [...$("import-parts").querySelectorAll(":checked")].map((box) => Number(box.value)),
      topLine: $("import-top").checked,
    };
    const { notes, others } = incoming.source.choose(chosen);
    incoming.chosen = chosen;
    $("import-summary").textContent = others
      ? `You play ${count(notes, "note")} and the computer plays ${others}.`
      : "You play everything. The computer follows and reviews your playing, but has nothing to add.";
  } catch (error) {
    $("import-error").textContent = error.message;
  }
  $("import-add").disabled = !incoming.chosen;
}
$("import-parts").addEventListener("change", chooseParts);
for (const id of ["import-all", "import-top"]) $(id).addEventListener("change", chooseParts);
$("import-cancel").addEventListener("click", () => $("import").close());

$("import-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  $("import-add").disabled = true;
  $("import-error").textContent = "";
  try {
    let { id } = incoming.piece ?? {};
    if (!id) {
      await prepare(incoming.source, incoming.chosen); // Fails if it could not be played.
      ({ id } = await addPiece($("import-title").value, incoming.midi));
      await refreshPieces();
    }
    $("import").close();
    await openPiece(id, incoming.chosen);
  } catch (error) {
    $("import-error").textContent = error.message;
    $("import-add").disabled = false;
  }
});

// --- Performing ---

const barOf = (step) => Math.floor(engine.steps[step].beat / engine.beatsPerBar + 1e-6) + 1;

/** The bars chosen for practice, or undefined for the whole piece. */
function chosenBars() {
  if ($("whole").checked) return undefined;
  const bars = [$("first-bar"), $("last-bar")].map((input) => Math.round(Number(input.value)) || 1);
  return bars.sort((a, b) => a - b);
}

function begin(script) {
  $("error").textContent = "";
  const bars = script ? undefined : chosenBars();
  if (!engine.start(bars)) {
    $("error").textContent = "You have no notes to play in those bars. Choose some others.";
    return;
  }
  const first = bars ? engine.steps.findIndex((_, i) => barOf(i) >= bars[0]) : 0;
  startSound();
  keepScreenOn();
  session = {
    bars, first, // Where practice starts, as a step.
    script, // Key presses to simulate, or undefined when a person is playing.
    started: seconds(),
    presses: [], marks: new Map(), slips: [], heard: new Set(),
    position: -1, onset: 0, secondsPerBeat: 0.5,
    timer: setInterval(tick, 10),
  };
  hint(first);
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
    showProgress(await saveSession(piece.id, toText(hands), presses));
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

  const isInStep = position >= 0 && engine.steps[position].notes.some((n) => n.pitch === pitch);
  if (movement === "STAYED") {
    s.slips.push({ beat: beatAt(time), pitch });
    if (position >= 0) setStatus("Checking your place");
    return;
  }
  if (movement === "COMPLETED") {
    markHeard(position, pitch);
    return;
  }
  if (movement === "JUMPED") {
    const { beat } = engine.steps[position];
    setStatus(s.bars && position === s.first
      ? `Playing ${barRange(...s.bars)}`
      : `Found you in bar ${barOf(position)}`);
    for (const note of [...s.marks.keys()]) if (note.beat >= beat) s.marks.delete(note);
    s.slips = s.slips.filter((slip) => slip.beat < beat);
    s.foundAt = time;
  } else {
    // Notes left out of the steps just passed.
    for (const step of engine.steps.slice(Math.max(0, s.position), position)) {
      for (const note of step.notes) if (!s.marks.has(note)) s.marks.set(note, "wrong");
    }
    if (!(time < s.foundAt + 1.5)) setStatus("Following you");
  }
  s.heard = new Set();
  if (!isInStep) s.slips.push({ beat: engine.steps[position].beat, pitch });
  s.position = position;
  markHeard(position, pitch);
  s.onset = time;
  $("tempo").textContent = `${Math.round(60 / secondsPerBeat)} beats per minute`;
}

/** Marks a note of the current step as played, and hints at what comes next. */
function markHeard(position, pitch) {
  const { notes } = engine.steps[position];
  const note = notes.find((n) => n.pitch === pitch);
  if (note) {
    session.heard.add(pitch);
    session.marks.set(note, "right");
  }
  if (session.heard.size < notes.length && session.heard.size > 0) {
    hint(position, session.heard);
  } else {
    const next = position + 1;
    const again = session.bars && (next === engine.steps.length || barOf(next) > session.bars[1]);
    hint(again ? session.first : next);
  }
}

/** Where the music has got to: moving with the beat, but waiting at the next note. */
function beatAt(time) {
  const { position, onset, secondsPerBeat } = session;
  const step = engine.steps[position];
  if (!step) return engine.steps[session.first].beat;
  const next = engine.steps[position + 1]?.beat ?? step.beat + step.beats;
  return Math.min(next, step.beat + (time - onset) / secondsPerBeat);
}

function frame() {
  if (render) {
    const bars = performing() ? session.bars : chosenBars();
    const beat = performing() ? beatAt(seconds() - session.started)
      : bars ? (bars[0] - 1) * engine.beatsPerBar
      : session ? beatAt(Infinity) : engine.steps[0].beat;
    render({ beat, bars, marks: session?.marks ?? new Map(), slips: session?.slips ?? [] });
  }
  requestAnimationFrame(frame);
}

function setStatus(text) {
  if ($("status").textContent !== text) $("status").textContent = text;
}

// --- Input ---

const touch = matchMedia("(pointer: coarse)");
const isBlack = (pitch) => [1, 3, 6, 8, 10].includes(pitch % 12);

/** The G to start the letter keys from so that they reach the most notes. */
function bestOctave() {
  const pitches = engine.steps.flatMap((step) => step.notes);
  const reach = (g) => pitches.filter((n) => n.pitch >= g && n.pitch < g + KEYS.length).length;
  let best = 55;
  for (let g = LOWEST_G; g <= HIGHEST_G; g += 12) if (reach(g) > reach(best)) best = g;
  return best;
}

function buildKeys() {
  // Everything the player needs and under the letter keys, ending on white keys.
  const pitches = engine.steps.flatMap((step) => step.notes.map((n) => n.pitch));
  let lowest = Math.max(0, Math.min(firstKey, ...pitches) - 2);
  let highest = Math.min(127, Math.max(firstKey + KEYS.length - 1, ...pitches) + 2);
  while (isBlack(lowest)) lowest--;
  while (isBlack(highest)) highest++;
  const range = Array.from({ length: highest - lowest + 1 }, (_, i) => lowest + i);
  const whiteKeys = range.filter((p) => !isBlack(p)).length;
  const width = 100 / whiteKeys;
  const board = document.createElement("div");
  board.style.width = `max(100%, ${whiteKeys * (touch.matches ? 44 : 22)}px)`;
  const next = [...$("keys").querySelectorAll(".next")].map((key) => key.dataset.pitch);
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
    if (next.includes(key.dataset.pitch)) key.classList.add("next");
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

/** Highlights the keys for a step, apart from those already played. */
function hint(step, played = new Set()) {
  for (const key of $("keys").querySelectorAll(".next")) key.classList.remove("next");
  const pitches = (engine.steps[step]?.notes ?? []).map((n) => n.pitch).filter((p) => !played.has(p));
  const keys = pitches.map((pitch) => $("keys").querySelector(`[data-pitch="${pitch}"]`)).filter(Boolean);
  for (const key of keys) key.classList.add("next");
  const key = keys.at(-1); // The highest, which usually has the tune.
  if (!key) return;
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
  if (event.target.matches("select, input:not([type=radio], [type=checkbox])") || document.querySelector("dialog[open]")) return;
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

function showProgress(latest) {
  progress = latest;
  const { sessions, focus } = progress;
  $("advice").textContent = describe(progress);
  $("focus").replaceChildren(...focus.map(({ bar }) => {
    const button = document.createElement("button");
    button.textContent = `Repeat bar ${bar}`;
    button.addEventListener("click", () => {
      if (performing()) return;
      $("some").checked = true;
      $("first-bar").value = $("last-bar").value = bar;
      $("stage").scrollIntoView({ behavior: "smooth" });
      setStatus(`Ready to repeat bar ${bar}`);
    });
    return button;
  }));
  $("share").hidden = $("history").hidden = sessions.length === 0;
  fillHistory($("history").tBodies[0], sessions);
}

// Changing a bar number means wanting to practise those bars.
for (const id of ["first-bar", "last-bar"]) {
  $(id).addEventListener("input", () => { $("some").checked = true; });
}

// --- Sharing with a teacher ---

const NAME_KEY = "accompanist-player";
const SESSIONS_TO_SHARE = 10;
let shared;

$("share").addEventListener("click", async () => {
  $("share-name").value = localStorage.getItem(NAME_KEY) ?? "";
  $("share-status").textContent = "";
  $("share-send").hidden = !navigator.share;
  $("share-dialog").showModal();
  await prepareReport();
});
$("share-name").addEventListener("input", prepareReport);
$("share-close").addEventListener("click", () => $("share-dialog").close());

/** Built before the click, because browsers only allow sharing straight after one. */
async function prepareReport() {
  const name = $("share-name").value.trim();
  localStorage.setItem(NAME_KEY, name);
  const sessions = progress.sessions.slice(0, SESSIONS_TO_SHARE);
  const title = source.parts.length > 1 ? `${piece.title} (${describeHands(source.parts, hands)})` : piece.title;
  const report = { name, title, made: new Date().toISOString(), ...progress, sessions };
  const [{ accuracy, firstBar, lastBar }] = sessions;
  const text = `${name ? `${name}'s practice` : "Practice"}: ${title}. Latest session: `
    + `${Math.round(accuracy * 100)}% right in ${barRange(firstBar, lastBar)}. ${describe(progress)}`;
  const url = await reportLink(report);
  // Typing quickly can finish out of order; keep only the current name's report.
  if (name === $("share-name").value.trim()) shared = { title: `Practice report: ${title}`, text, ...(url && { url }) };
  $("share-about").textContent = url
    ? "This makes a link to a read-only report of your recent sessions. Anyone with the link can see it."
    : "This shares a short summary as text. The online version of this app can share a full report as a link.";
}

$("share-send").addEventListener("click", async () => {
  try {
    await navigator.share(shared);
    $("share-dialog").close();
  } catch (error) {
    if (error.name !== "AbortError") $("share-status").textContent = "Sharing did not work. Try copying instead.";
  }
});

$("share-copy").addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText([shared.text, shared.url].filter(Boolean).join("\n"));
    $("share-status").textContent = "Copied. Paste it into a message to your teacher.";
  } catch {
    $("share-status").textContent = "The browser did not allow copying.";
  }
});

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
