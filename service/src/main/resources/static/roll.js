// Draws the score scrolling past a fixed line that marks the player's place.
const PIXELS_PER_BEAT = 64;

export function createRoll(canvas, { steps, accompaniment, beatsPerBar }) {
  const css = getComputedStyle(document.documentElement);
  const colour = (name) => css.getPropertyValue(`--${name}`).trim();
  const colours = Object.fromEntries(
    ["ink", "muted", "line", "right", "wrong", "computer", "chosen"].map((name) => [name, colour(name)]));
  const player = steps.flatMap((step) => step.notes);
  const pitches = [...player, ...accompaniment].map((n) => n.pitch);
  const low = Math.min(...pitches) - 2;
  const high = Math.max(...pitches) + 2;
  const end = Math.max(...steps.map((s) => s.beat + s.beats));
  const draw = canvas.getContext("2d");
  let view = steps[0].beat;

  /**
   * marks: note -> "right" | "wrong"; slips: [{beat, pitch}] for other wrong keys;
   * bars: [first, last] if only some are being practised.
   */
  return function render({ beat, marks, slips, bars }) {
    const scale = devicePixelRatio;
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    if (canvas.width !== Math.round(width * scale) || canvas.height !== Math.round(height * scale)) {
      canvas.width = Math.round(width * scale);
      canvas.height = Math.round(height * scale);
    }
    draw.setTransform(scale, 0, 0, scale, 0, 0);
    draw.clearRect(0, 0, width, height);

    view += (beat - view) * 0.25;
    const now = Math.min(260, width * 0.3);
    const x = (b) => now + (b - view) * PIXELS_PER_BEAT;
    const top = 26;
    const row = (height - top) / (high - low);
    const y = (pitch) => top + (high - pitch - 0.5) * row;
    const thickness = Math.min(10, Math.max(3, row * 0.9));
    const bar = (note, fill) => {
      const left = x(note.beat);
      const length = note.beats * PIXELS_PER_BEAT - 3;
      if (left > width || left + length < 0) return;
      draw.fillStyle = fill;
      draw.beginPath();
      draw.roundRect(left, y(note.pitch) - thickness / 2, Math.max(2, length), thickness, thickness * 0.3);
      draw.fill();
    };

    if (bars) {
      draw.fillStyle = colours.chosen;
      const from = x((bars[0] - 1) * beatsPerBar) - 2;
      draw.fillRect(from, 0, (bars[1] - bars[0] + 1) * beatsPerBar * PIXELS_PER_BEAT, height);
    }
    draw.font = "13px system-ui, sans-serif";
    for (let b = 0; b <= end; b += beatsPerBar) {
      draw.fillStyle = colours.line;
      draw.fillRect(x(b) - 2, 0, 1, height);
      draw.fillStyle = colours.muted;
      if (b < end) draw.fillText(b / beatsPerBar + 1, x(b) + 4, 17);
    }
    for (const note of accompaniment) bar(note, colours.computer);
    for (const note of player) bar(note, colours[marks.get(note)] ?? colours.ink);
    draw.strokeStyle = colours.wrong;
    draw.lineWidth = 2;
    for (const slip of slips) {
      const cx = x(slip.beat) + 5;
      const cy = Math.min(height - 8, Math.max(top + 4, y(slip.pitch)));
      draw.beginPath();
      draw.moveTo(cx - 5, cy - 5); draw.lineTo(cx + 5, cy + 5);
      draw.moveTo(cx + 5, cy - 5); draw.lineTo(cx - 5, cy + 5);
      draw.stroke();
    }
    draw.fillStyle = colours.ink;
    draw.fillRect(now - 1, 0, 2, height);
  };
}
