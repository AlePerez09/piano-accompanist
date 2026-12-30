// Pieces and practice history, kept in this browser. Nothing is sent anywhere.
// Has the same functions as the version that talks to the Java service.
import { reviewSessions } from "./coach.js";
import { loadEngine } from "./engine.js";
import { pack } from "./report-data.js";

const INCLUDED = { id: "ode-to-joy", title: "Ode to Joy, Beethoven", builtIn: true };
const HISTORY = 20;
const MOVEMENTS = ["STAYED", "ADVANCED", "JUMPED", "COMPLETED"];

export async function listPieces() {
  const added = await run("pieces", "readonly", (store) => store.getAll());
  added.sort((a, b) => a.title.localeCompare(b.title));
  return [INCLUDED, ...added.map(({ id, title }) => ({ id, title, builtIn: false }))];
}

export async function loadMidi(id) {
  if (id === INCLUDED.id) return (await fetch("ode-to-joy.mid")).arrayBuffer();
  const piece = await run("pieces", "readonly", (store) => store.get(id));
  if (!piece) throw new Error("This piece is no longer on this device.");
  return piece.midi;
}

export async function loadProgress(id) {
  const saved = await run("sessions", "readonly", (store) => store.index("piece").getAll(id));
  const recent = saved.reverse().slice(0, HISTORY); // Keys count up, so this is latest first.
  const { steps, beatsPerBar } = await loadEngine(await loadMidi(id));
  const notes = steps.flatMap((step) => step.notes);
  const { reviews, focus, bars } = JSON.parse(reviewSessions(
    notes.map((n) => n.beat), notes.map((n) => n.pitch), beatsPerBar,
    recent.flatMap((s) => s.presses.flatMap((p) => [p.time, p.pitch, p.position, MOVEMENTS.indexOf(p.movement)])),
    recent.map((s) => s.presses.length)));
  return { sessions: recent.map((s, i) => ({ playedAt: s.playedAt, ...reviews[i] })), focus, bars };
}

/** Returns the updated progress. */
export async function saveSession(id, presses) {
  navigator.storage?.persist?.(); // Asks the browser not to clear this when space is short.
  await run("sessions", "readwrite", (store) =>
    store.add({ piece: id, playedAt: new Date().toISOString(), presses }));
  return loadProgress(id);
}

export async function addPiece(title, midi) {
  title = title.trim();
  if (!title) throw new Error("The piece needs a title.");
  const { steps } = await loadEngine(midi);
  if (steps.length < 2) throw new Error("The part you play needs at least two notes, one after the other.");
  const piece = { id: crypto.randomUUID(), title, midi: midi.slice().buffer };
  await run("pieces", "readwrite", (store) => store.add(piece));
  return { id: piece.id, title, builtIn: false };
}

export async function removePiece(id) {
  const transaction = (await database()).transaction(["pieces", "sessions"], "readwrite");
  transaction.objectStore("pieces").delete(id);
  const cursor = transaction.objectStore("sessions").index("piece").openCursor(id);
  cursor.onsuccess = () => {
    cursor.result?.delete();
    cursor.result?.continue();
  };
  await finished(transaction);
}

let opened;

function database() {
  opened ??= new Promise((resolve, reject) => {
    const request = indexedDB.open("accompanist", 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore("pieces", { keyPath: "id" });
      request.result.createObjectStore("sessions", { autoIncrement: true }).createIndex("piece", "piece");
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(new Error("This browser is not allowing storage, which private browsing can cause."));
  });
  return opened;
}

async function run(storeName, mode, action) {
  const transaction = (await database()).transaction(storeName, mode);
  const request = action(transaction.objectStore(storeName));
  await finished(transaction);
  return request.result;
}

function finished(transaction) {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = resolve;
    transaction.onerror = transaction.onabort = () =>
      reject(new Error("This device could not store it. It may be out of space."));
  });
}

/** A link that holds the whole report. The part after # is never sent to the website. */
export async function reportLink(report) {
  return new URL(`report.html#${await pack(report)}`, location.href).href;
}
