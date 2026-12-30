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

/** The whole piece, before any hands were chosen. */
export async function loadSource(id) {
  if (id === INCLUDED.id) return (await fetch("ode-to-joy.mid")).arrayBuffer();
  const piece = await run("pieces", "readonly", (store) => store.get(id));
  if (!piece) throw new Error("This piece is no longer on this device.");
  return piece.midi;
}

/**
 * Stores the piece as prepared for these hands, unless that was done before.
 * Returns the stored one: play that, so that positions match earlier sessions.
 */
export async function keepTake(id, hands, midi) {
  const stored = await run("takes", "readonly", (store) => store.get([id, hands]));
  if (stored) return stored.midi;
  const take = { piece: id, hands, midi: midi.slice().buffer };
  await run("takes", "readwrite", (store) => store.put(take));
  return take.midi;
}

export async function loadProgress(id, hands) {
  const saved = await run("sessions", "readonly", (store) => store.index("piece").getAll(id));
  // Sessions from before hands could be switched used the first part.
  const recent = saved.filter((s) => (s.hands ?? "0") === hands).reverse().slice(0, HISTORY); // Keys count up, so this is latest first.
  const take = await run("takes", "readonly", (store) => store.get([id, hands]));
  const { steps, beatsPerBar } = await loadEngine(take.midi);
  const notes = steps.flatMap((step) => step.notes);
  const { reviews, focus, bars } = JSON.parse(reviewSessions(
    notes.map((n) => n.beat), notes.map((n) => n.pitch), beatsPerBar,
    recent.flatMap((s) => s.presses.flatMap((p) => [p.time, p.pitch, p.position, MOVEMENTS.indexOf(p.movement)])),
    recent.map((s) => s.presses.length)));
  return { sessions: recent.map((s, i) => ({ playedAt: s.playedAt, ...reviews[i] })), focus, bars };
}

/** Returns the updated progress. */
export async function saveSession(id, hands, presses) {
  navigator.storage?.persist?.(); // Asks the browser not to clear this when space is short.
  await run("sessions", "readwrite", (store) =>
    store.add({ piece: id, hands, playedAt: new Date().toISOString(), presses }));
  return loadProgress(id, hands);
}

function checked(title) {
  title = title.trim();
  if (!title) throw new Error("The piece needs a title.");
  return title;
}

export async function addPiece(title, source) {
  title = checked(title);
  const piece = { id: crypto.randomUUID(), title, midi: source };
  await run("pieces", "readwrite", (store) => store.add(piece));
  return { id: piece.id, title, builtIn: false };
}

export async function renamePiece(id, title) {
  title = checked(title);
  const transaction = (await database()).transaction("pieces", "readwrite");
  const store = transaction.objectStore("pieces");
  const request = store.get(id);
  request.onsuccess = () => request.result && store.put({ ...request.result, title });
  await finished(transaction);
}

export async function removePiece(id) {
  const transaction = (await database()).transaction(["pieces", "takes", "sessions"], "readwrite");
  transaction.objectStore("pieces").delete(id);
  transaction.objectStore("takes").delete(IDBKeyRange.bound([id], [id, []])); // Every choice of hands.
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
    const request = indexedDB.open("accompanist", 2);
    request.onupgradeneeded = ({ oldVersion }) => {
      if (oldVersion < 1) {
        request.result.createObjectStore("pieces", { keyPath: "id" });
        request.result.createObjectStore("sessions", { autoIncrement: true }).createIndex("piece", "piece");
      }
      request.result.createObjectStore("takes", { keyPath: ["piece", "hands"] });
    };
    request.onblocked = () => {
      opened = undefined; // So reloading is not the only way to try again.
      reject(new Error("Close any other tabs that have this app open, then reload this page."));
    };
    request.onsuccess = () => {
      // Lets a newer version of the app in another tab update the storage.
      request.result.onversionchange = () => request.result.close();
      resolve(request.result);
    };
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
