// Pieces and practice history, kept by the Java service.
// The online version replaces this file with online/data.js, which has the same functions.

export async function listPieces() {
  return (await request("api/pieces")).json();
}

/** The whole piece, before any hands were chosen. */
export async function loadSource(id) {
  return (await request(`api/pieces/${id}/source.mid`)).arrayBuffer();
}

/**
 * Stores the piece as prepared for these hands, unless that was done before.
 * Returns the stored one: play that, so that positions match earlier sessions.
 */
export async function keepTake(id, hands, midi) {
  const response = await request(`api/pieces/${id}/takes/${hands}`, {
    method: "PUT",
    headers: { "Content-Type": "audio/midi" },
    body: midi,
  });
  return response.arrayBuffer();
}

export async function loadProgress(id, hands) {
  return (await request(`api/pieces/${id}/takes/${hands}/progress`)).json();
}

/** Returns the updated progress. */
export async function saveSession(id, hands, presses) {
  const response = await request(`api/pieces/${id}/takes/${hands}/sessions`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ presses }),
  });
  return response.json();
}

export async function addPiece(title, source) {
  const response = await request(`api/pieces?title=${encodeURIComponent(title)}`, {
    method: "POST",
    headers: { "Content-Type": "audio/midi" },
    body: source,
  });
  return response.json();
}

export async function renamePiece(id, title) {
  await request(`api/pieces/${id}?title=${encodeURIComponent(title)}`, { method: "PATCH" });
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
