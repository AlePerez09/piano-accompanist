// Wording and layout shared by the practice page and the teacher's report.
const percent = (value) => `${Math.round(value * 100)}%`;

export const count = (number, thing) => `${number} ${thing}${number === 1 ? "" : "s"}`;

/** What needs work in one bar, or an empty string. */
export function describeBar({ mistakes, drift }) {
  if (mistakes) return count(mistakes, "mistake");
  return drift > 0.15 ? `tempo drifts ${percent(drift)}` : "";
}

/** For example "bar 3" or "bars 3 to 5". */
export const barRange = (first, last) => (first === last ? `bar ${first}` : `bars ${first} to ${last}`);

export function describe({ sessions, focus }) {
  if (sessions.length === 0) return "Play the piece once and your results will appear here.";
  if (focus.length === 0) return "No weak spots in recent sessions.";
  return `Practice next: ${focus.map((b) => `bar ${b.bar} (${describeBar(b)})`).join(", ")}.`;
}

export function fillHistory(body, sessions) {
  body.replaceChildren(...sessions.map((s) => {
    const row = document.createElement("tr");
    const played = new Date(s.playedAt).toLocaleString([], { dateStyle: "medium", timeStyle: "short" });
    const bars = s.firstBar === s.lastBar ? `${s.firstBar}` : `${s.firstBar}–${s.lastBar}`;
    for (const value of [played, bars, percent(s.accuracy), s.wrong, s.missed, s.extra, percent(s.drift)]) {
      row.insertCell().textContent = value;
    }
    return row;
  }));
}
