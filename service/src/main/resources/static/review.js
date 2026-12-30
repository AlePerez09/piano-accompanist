// Wording and layout shared by the practice page and the teacher's report.
const percent = (value) => `${Math.round(value * 100)}%`;

/** How much of a bar was mistakes, as a CSS class. */
export function heat({ right, mistakes }) {
  const share = mistakes / Math.max(1, right + mistakes);
  return share === 0 ? "" : share < 0.15 ? "some" : share < 0.35 ? "many" : "most";
}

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

/** One session on the practice page. */
export function sessionRow({ playedAt, firstBar, lastBar, accuracy, wrong, missed, extra, drift }) {
  const kinds = [[wrong, "wrong"], [missed, "missed"], [extra, "extra"]]
    .filter(([number]) => number > 0).map((kind) => kind.join(" ")).join(", ");
  const row = element("div", "session");
  const about = element("div");
  about.append(
    element("b", "", when(new Date(playedAt))),
    element("div", "soft", `${sentence(barRange(firstBar, lastBar))}, ${kinds || "no mistakes"}`),
    element("div", "soft", `Tempo drift ${percent(drift)}`));
  row.append(element("strong", "", percent(accuracy)), about);
  return row;
}

function when(date) {
  const midnight = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const days = Math.round((midnight(new Date()) - midnight(date)) / 86_400_000);
  const day = days === 0 ? "Today" : days === 1 ? "Yesterday" : date.toLocaleDateString([], { dateStyle: "medium" });
  return `${day}, ${date.toLocaleTimeString([], { timeStyle: "short" })}`;
}

const sentence = (text) => text[0].toUpperCase() + text.slice(1);

function element(tag, className = "", text = "") {
  return Object.assign(document.createElement(tag), { className, textContent: text });
}
