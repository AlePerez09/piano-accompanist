// Pieces and practice history, kept by the Java service.
// The online version replaces this file with online/data.js, which has the same functions.

export async function listPieces() {
  return (await request("api/pieces")).json();
}

export async function loadMidi(id) {
  return (await request(`api/pieces/${id}/score.mid`)).arrayBuffer();
}

export async function loadProgress(id) {
  return (await request(`api/pieces/${id}/progress`)).json();
}

/** Returns the updated progress. */
export async function saveSession(id, presses) {
  const response = await request(`api/pieces/${id}/sessions`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ presses }),
  });
  return response.json();
}

export async function addPiece(title, midi) {
  const response = await request(`api/pieces?title=${encodeURIComponent(title)}`, {
    method: "POST",
    headers: { "Content-Type": "audio/midi" },
    body: midi,
  });
  return response.json();
}

export async function removePiece(id) {
  await request(`api/pieces/${id}`, { method: "DELETE" });
}

async function request(url, options) {
  const response = await fetch(url, options);
  if (!response.ok) {
    const { message } = await response.json().catch(() => ({}));
    throw new Error(message ? `${message}.` : `The server answered ${response.status} for ${url}.`);
  }
  return response;
}

/** The teacher's link needs a page on the web, which only the online version has. */
export function reportLink() {
  return undefined;
}
