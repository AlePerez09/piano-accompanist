// Which parts of a piece the player takes, and what to call them.

/** As text, such as "0,1" for the first two parts or "0-top" for the top line of the first. */
export const toText = ({ parts, topLine }) => parts.join(",") + (topLine ? "-top" : "");

export function fromText(text) {
  const [parts, top] = text.split("-");
  return { parts: parts.split(",").map(Number), topLine: top === "top" };
}

const RIGHT = /\b(right|upper|treble|rh|r\.h)\b/i;
const LEFT = /\b(left|lower|bass|lh|l\.h)\b/i;

/** The hand each part is for, if the piece is clearly one right hand and one left. */
function handNames(parts) {
  if (parts.length !== 2) return undefined;
  const [a, b] = parts.map(({ name }) => [RIGHT.test(name) && !LEFT.test(name), LEFT.test(name) && !RIGHT.test(name)]);
  if (a[0] && b[1]) return ["Right hand", "Left hand"];
  if (a[1] && b[0]) return ["Left hand", "Right hand"];
  return undefined;
}

export function describeHands(parts, { parts: chosen, topLine }) {
  const hands = handNames(parts);
  const names = chosen.map((i) => hands?.[i] ?? parts[i].name);
  let label = names.length > 3 ? `${names.length} parts` : names.join(" + ");
  if (chosen.length === 2 && parts.length === 2) label = hands ? "Both hands" : "Both parts";
  return topLine ? `${label}, top line` : label;
}

/** Choices to offer at once: each part, both if there are two, and the current choice. */
export function choices(parts, current) {
  const offered = parts.map((_, i) => ({ parts: [i], topLine: false }));
  if (parts.length === 2) offered.push({ parts: [0, 1], topLine: false });
  if (!offered.some((c) => toText(c) === toText(current))) offered.push(current);
  return offered.map((c) => ({ value: toText(c), label: describeHands(parts, c) }));
}
