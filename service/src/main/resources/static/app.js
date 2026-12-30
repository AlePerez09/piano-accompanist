import { addPiece, keepTake, listPieces, loadProgress, loadSource, removePiece, renamePiece, reportLink, saveSession } from "./data.js";
import { importMidi, loadEngine } from "./engine.js";
import { choices, describeHands, fromText, toText } from "./hands.js";
import { barRange, count, describe, describeBar, heat, sessionRow } from "./review.js";
import { createRoll } from "./roll.js";
import { DEFAULTS, change, settings } from "./settings.js";
import { outputDelay, playComputer, playPlayer, setVolumes, startSound } from "./sound.js";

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
const NAME_KEY = "accompanist-player";
let startBar = 1; // Where to begin, unless repeating some bars.
let firstKey = 55; // The pitch played by the A key.

async function main() {
  showSettings();
  showView();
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
    $("rename").hidden = $("remove").hidden = piece.builtIn;
    showName();
    $("demo").hidden = engine.simulate(0, 0).length === 0; // The piece is too short.
    firstKey = bestOctave();
    buildKeys();
    const lastBar = barOf(engine.steps.length - 1);
    $("bar").max = $("place").max = $("bar-count").textContent = lastBar;
    startBar = samePiece ? Math.min(startBar, lastBar) : 1;
    for (const input of [$("first-bar"), $("last-bar")]) input.max = lastBar;
    if (!samePiece) { // Changing hands keeps the bars, to practise them with each.
      $("some").checked = false;
      [$("first-bar").value, $("last-bar").value] = [1, Math.min(4, lastBar)];
    }
    $("history-heading").textContent = source.parts.length > 1 ? describeHands(source.parts, hands) : "Your sessions";
    showProgress(loaded);
    hint(startingStep());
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
/** More choices than this go in a menu, as in orchestral pieces. */
const MOST_BUTTONS = 4;
const handsMenu = $("hands-menu").querySelector("select");

function showHands() {
  const offered = [...choices(source.parts, hands), { value: OTHER, label: "Other…" }];
  const current = toText(hands);
  const buttons = offered.length <= MOST_BUTTONS;
  $("hands").hidden = !buttons;
  $("hands-menu").hidden = buttons;
  $("hands").replaceChildren(...offered.map(({ value, label }) => {
    const button = Object.assign(document.createElement("button"), { value, textContent: label });
    if (value !== OTHER) button.ariaPressed = value === current;
    button.addEventListener("click", () => chooseHands(value));
    return button;
  }));
  handsMenu.replaceChildren(...offered.map(({ value, label }) => new Option(label, value)));
  handsMenu.value = current;
}

function chooseHands(value) {
  if (value !== OTHER) return openPiece(piece.id, fromText(value));
  askForHands({ source, piece }, hands);
}
handsMenu.addEventListener("change", () => {
  const { value } = handsMenu;
  handsMenu.value = toText(hands); // In case the dialog is cancelled.
  chooseHands(value);
});

/** Stops the piece changing during a performance, or anything starting during a load. */
function lock(locked, playing = false) {
  for (const id of ["piece", "add", "rename", "remove", "demo", "share", "some", "first-bar", "last-bar"]) $(id).disabled = locked;
  for (const control of [handsMenu, ...$("hands").children, ...$("bar-grid").children]) control.disabled = locked;
  $("play").disabled = (locked && !playing) || !piece;
  // Skipping works while playing, but would defeat repeating some bars.
  $("bar").disabled = $("place").disabled = locked && !(playing && !session.bars);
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

/** Shows the piece's name, or the form that changes it. */
function showName(renaming = false) {
  $("name-view").hidden = renaming;
  $("rename-form").hidden = !renaming;
}

$("rename").addEventListener("click", () => {
  $("rename-label").textContent = `New name for ${piece.title}`;
  $("new-name").value = piece.title;
  showName(true);
  $("new-name").select();
});
$("rename-cancel").addEventListener("click", () => {
  showName();
  $("rename").focus();
});
$("rename-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  $("error").textContent = "";
  const { id } = piece;
  try {
    await renamePiece(id, $("new-name").value);
    await refreshPieces();
    piece = pieces.find((p) => p.id === id);
    $("piece").value = id;
    $("title").textContent = document.title = piece.title;
    showName();
    $("rename").focus();
  } catch (error) {
    $("error").textContent = `The piece could not be renamed. ${error.message}`;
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

// Clicking outside a dialog closes it. Dragging out of one, as when selecting text, does not.
for (const dialog of document.querySelectorAll("dialog")) {
  const isOutside = ({ target, clientX: x, clientY: y }) => {
    const { left, right, top, bottom } = dialog.getBoundingClientRect();
    return target === dialog && (x < left || x > right || y < top || y > bottom);
  };
  let pressedOutside = false;
  dialog.addEventListener("pointerdown", (event) => { pressedOutside = isOutside(event); });
  dialog.addEventListener("click", (event) => {
    if (pressedOutside && isOutside(event)) dialog.close();
  });
}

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
  if (!$("some").checked) return undefined;
  const bars = [$("first-bar"), $("last-bar")].map((input) => Math.round(Number(input.value)) || 1);
  return bars.sort((a, b) => a - b);
}

/** The first step to play, or -1 if there are no notes in the chosen bars. */
function startingStep() {
  const [first, last] = chosenBars() ?? [startBar, Infinity];
  return engine.steps.findIndex((_, i) => barOf(i) >= first && barOf(i) <= last);
}

/** Moves to a bar, to play from there: before playing, during it, or in a demo. */
function goTo(bar) {
  if (!engine) return;
  startBar = Math.min(Number($("place").max), Math.max(1, Math.round(bar) || 1));
  if (!performing()) {
    $("some").checked = false; // Choosing a place means no longer repeating those bars.
    showChosenBars();
    hint(startingStep());
    setStatus(`Ready to play from bar ${startBar}`);
    return;
  }
  session.first = startingStep();
  session.position = -1;
  session.heard = new Set();
  engine.skipTo(startBar);
  hint(session.first);
  if (session.demo) session.script = demoFrom(session.first, seconds() - session.started);
  else setStatus(`Moved to bar ${startBar}. Play when you are ready.`);
}

/** The rest of the demo from a step, moved in time to begin just after `now`. */
function demoFrom(step, now) {
  const rest = session.demo.slice(Math.max(0, session.demo.findIndex((press) => press.step >= step)));
  const wait = now + 0.5 - rest[0].time;
  return rest.map(({ time, pitch }) => ({ time: time + wait, pitch }));
}

/** @param demo key presses to simulate, or undefined when a person is playing */
function begin(demo) {
  showName(); // Leaves the renaming form, if it was open.
  $("error").textContent = "";
  const first = startingStep();
  const bars = demo ? undefined : chosenBars();
  if (first < 0 || !engine.start(bars)) {
    $("error").textContent = "You have no notes to play in those bars. Choose some others.";
    return;
  }
  if (!bars && first > 0) engine.skipTo(barOf(first));
  startSound();
  keepScreenOn();
  session = {
    bars, first, // Where practice starts, as a step.
    demo, script: undefined, // All the key presses to simulate, and those still to come.
    started: seconds(),
    presses: [], marks: new Map(), slips: [], heard: new Set(),
    position: -1, onset: 0, secondsPerBeat: 0.5,
    timer: setInterval(tick, 10),
  };
  if (demo) session.script = demoFrom(first, 0);
  hint(first);
  $("play").textContent = demo ? "Stop" : "Finish and save";
  lock(true, true);
  $("tempo").textContent = "";
  // On a small screen the button can be below the score it starts.
  const { top, bottom } = $("roll").getBoundingClientRect();
  if (top < 0 || bottom > innerHeight) $("stage").scrollIntoView();
  setStatus(demo ? "Simulated player starting" : settings.hints ? "Listening. Start with the highlighted key." : "Listening. Start when you are ready.");
}

async function finish() {
  const { presses, script, timer } = session;
  clearInterval(timer);
  screenLock?.release();
  session.over = true;
  $("play").textContent = "Start playing";
  if (script || presses.length === 0) {
    lock(false);
    hint(startingStep());
    setStatus("Ready when you are");
    return;
  }
  setStatus("Saving");
  lock(true);
  try {
    showProgress(await saveSession(piece.id, toText(hands), presses));
    hint(startingStep());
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
  if (!settings.awake) return;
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
    setStatus(position !== s.first ? `Found you in bar ${barOf(position)}`
      : s.bars ? `Playing ${barRange(...s.bars)}` : `Playing from bar ${barOf(position)}`);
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
    const playing = performing();
    const bars = playing ? session.bars : chosenBars();
    const beat = playing ? beatAt(seconds() - session.started)
      : engine.steps[startingStep()]?.beat ?? (bars[0] - 1) * engine.beatsPerBar;
    render({ beat, bars, marks: session?.marks ?? new Map(), slips: session?.slips ?? [] });
    showPlace(playing && session.position >= 0 ? barOf(session.position) : bars ? bars[0] : startBar);
  }
  requestAnimationFrame(frame);
}

function showPlace(bar) {
  if ($("place").valueAsNumber !== bar) $("place").value = bar;
  // Not while someone is typing in it.
  if (document.activeElement !== $("bar") && $("bar").valueAsNumber !== bar) $("bar").value = bar;
}

$("place").addEventListener("input", (event) => goTo(event.target.valueAsNumber));
$("bar").addEventListener("change", (event) => {
  event.target.blur(); // So the letter keys play notes again.
  goTo(event.target.valueAsNumber);
});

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
    $("keys").scrollTo({ left: key.offsetLeft - clientWidth / 2 });
  }
}

function flash(pitch) {
  const key = $("keys").querySelector(`[data-pitch="${pitch}"]`);
  key?.classList.add("down");
  setTimeout(() => key?.classList.remove("down"), 180);
}

addEventListener("keydown", (event) => {
  if (!engine || event.repeat || event.ctrlKey || event.metaKey || event.altKey) return;
  if (event.target.matches("select, input:not([type=radio], [type=checkbox], [type=range])")
    || document.querySelector("dialog[open]") || $("practice-view").hidden) return;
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
  if (!navigator.requestMIDIAccess) {
    $("input").textContent = "This browser cannot connect to one. Chrome and Edge can.";
    return;
  }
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
  press(pitch, timeStamp, settings.echo);
  flash(pitch);
}

// --- Practice review ---

const LATEST = 3;

function showProgress(latest) {
  progress = latest;
  const { sessions, focus, bars } = progress;
  $("advice-heading").textContent = sessions.length === 0 ? "Your results"
    : focus.length === 0 ? "No weak spots" : `Work on bar ${focus[0].bar} next`;
  $("advice").textContent = describe(progress);
  $("grid-help").hidden = bars.length === 0;
  $("bar-grid").replaceChildren(...bars.map((played) => {
    const { bar } = played;
    const button = Object.assign(document.createElement("button"), { textContent: bar, className: heat(played) });
    button.title = button.ariaLabel = `Repeat bar ${bar}: ${describeBar(played) || "no mistakes"}`;
    button.addEventListener("click", () => {
      $("some").checked = true;
      $("first-bar").value = $("last-bar").value = bar;
      showChosenBars();
      $("stage").scrollIntoView();
      setStatus(`Ready to repeat bar ${bar}`);
    });
    return button;
  }));
  showChosenBars();
  $("history").hidden = sessions.length === 0;
  const rows = sessions.map(sessionRow);
  $("latest").replaceChildren(...rows.slice(0, LATEST));
  $("earlier").hidden = rows.length <= LATEST;
  $("earlier").querySelector("div").replaceChildren(...rows.slice(LATEST));
}

/** Outlines the bars chosen for practice. */
function showChosenBars() {
  const [first, last] = chosenBars() ?? [Infinity, 0];
  for (const button of $("bar-grid").children) {
    button.ariaPressed = Number(button.textContent) >= first && Number(button.textContent) <= last;
  }
}
$("some").addEventListener("change", () => {
  showChosenBars();
  hint(startingStep());
});

// Changing a bar number means wanting to practise those bars.
for (const id of ["first-bar", "last-bar"]) {
  $(id).addEventListener("input", () => {
    $("some").checked = true;
    showChosenBars();
  });
}

// --- Settings ---

/** Shows the Practice or Settings tab, as the address says, so the back button works. */
function showView() {
  const settingUp = location.hash === "#settings";
  if (settingUp && performing()) finish();
  $("practice-view").hidden = settingUp;
  $("settings-view").hidden = !settingUp;
  for (const link of document.querySelectorAll("nav a")) {
    if ((link.hash === "#settings") === settingUp) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  }
  scrollTo({ top: 0, behavior: "instant" });
}
addEventListener("hashchange", showView);

/** Makes every control show the current settings. Some settings have two controls. */
function showSettings() {
  for (const control of document.querySelectorAll("[data-setting]")) {
    const value = settings[control.dataset.setting];
    if (control.type === "checkbox") control.checked = value;
    else control.value = value;
    const output = control.parentElement.querySelector("output");
    if (output) output.textContent = `${value}%`;
  }
  for (const button of $("theme").children) button.ariaPressed = button.value === settings.theme;
  $("reset-hue").hidden = settings.hue === DEFAULTS.hue;
  $("player").value = localStorage.getItem(NAME_KEY) ?? "";
  // The phone's own bar at the top of the screen.
  document.querySelector("meta[name=theme-color]").content = getComputedStyle(document.querySelector(".band")).backgroundColor;
}

function set(name, value) {
  change(name, value);
  setVolumes();
  showSettings();
}

for (const control of document.querySelectorAll("[data-setting]")) {
  control.addEventListener("input", () =>
    set(control.dataset.setting, control.type === "checkbox" ? control.checked : Number(control.value)));
}
for (const button of $("theme").children) button.addEventListener("click", () => set("theme", button.value));
$("reset-hue").addEventListener("click", () => {
  set("hue", DEFAULTS.hue);
  $("hue").focus();
});
$("test-sound").addEventListener("click", () => {
  startSound();
  playPlayer(74, seconds());
  for (const pitch of [55, 59, 62]) playComputer(pitch, seconds(), 0.9);
});
$("player").addEventListener("input", () => localStorage.setItem(NAME_KEY, $("player").value.trim()));

// --- Sharing with a teacher ---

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
  $("player").value = name;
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
  begin(engine.simulate(settings.scenario, Math.floor(Math.random() * 2 ** 32))));

main().catch((error) => {
  setStatus("Could not start");
  $("error").textContent = error.message;
});
