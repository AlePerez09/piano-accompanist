// Packs a report into text short enough for a link, and unpacks it safely.
const FORMAT = "deflate-raw";
/** A real report is a few kilobytes. Anything far larger is not one. */
const MAX_LENGTH = 100_000;

export async function pack(report) {
  const packed = await convert(new TextEncoder().encode(JSON.stringify(report)), new CompressionStream(FORMAT));
  const binary = Array.from(packed, (byte) => String.fromCharCode(byte)).join("");
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

/** Throws if the text is not a complete report. Links can be cut short, or written by anyone. */
export async function unpack(text) {
  if (text.length > MAX_LENGTH) throw new Error("too long");
  const binary = atob(text.replaceAll("-", "+").replaceAll("_", "/"));
  const bytes = await convert(Uint8Array.from(binary, (c) => c.charCodeAt(0)), new DecompressionStream(FORMAT));
  const raw = JSON.parse(new TextDecoder().decode(bytes));
  const number = (value) => {
    if (!Number.isFinite(value)) throw new Error("not a number");
    return value;
  };
  const numbers = (item, names) => Object.fromEntries(names.map((name) => [name, number(item[name])]));
  const date = (value) => new Date(value).toISOString(); // Throws if invalid.
  const bars = (list) => list.slice(0, 2000).map((b) => numbers(b, ["bar", "right", "mistakes", "drift"]));
  return {
    name: String(raw.name).slice(0, 60),
    title: String(raw.title).slice(0, 100),
    made: date(raw.made),
    sessions: raw.sessions.slice(0, 20).map((s) => ({
      playedAt: date(s.playedAt),
      ...numbers(s, ["firstBar", "lastBar", "accuracy", "wrong", "missed", "extra", "drift"]),
    })),
    focus: bars(raw.focus),
    bars: bars(raw.bars),
  };
}

async function convert(bytes, stream) {
  return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer());
}
