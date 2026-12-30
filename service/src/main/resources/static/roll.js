// Draws the score scrolling past a fixed line that marks the player's place.
const PIXELS_PER_BEAT = 64;
// The stage behind the score is always dark. Right notes take the canvas's CSS color.
const COMING = "#fff";
const WRONG = "#ffb454";
const COMPUTER = "rgb(255 255 255 / .36)";
const LINES = "rgb(255 255 255 / .17)";
const NUMBERS = "rgb(255 255 255 / .8)";
const CHOSEN = "rgb(255 255 255 / .1)";

export function createRoll(canvas, { steps, accompaniment, beatsPerBar }) {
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
    const thickness = Math.min(10, Math.max(4, row * 0.9));
    const right = getComputedStyle(canvas).color;
    const bar = (note, fill, hollow) => {
      const left = x(note.beat);
      const length = note.beats * PIXELS_PER_BEAT - 3;
      if (left > width || left + length < 0) return;
      const inset = hollow ? 1 : 0; // Half the outline.
      draw.beginPath();
      draw.roundRect(left + inset, y(note.pitch) - thickness / 2 + inset,
        Math.max(2, length - 2 * inset), thickness - 2 * inset, thickness / 2);
      draw.fillStyle = draw.strokeStyle = fill;
      draw.lineWidth = 2;
      hollow ? draw.stroke() : draw.fill();
    };

    if (bars) {
      draw.fillStyle = CHOSEN;
      const from = x((bars[0] - 1) * beatsPerBar) - 2;
      draw.fillRect(from, 0, (bars[1] - bars[0] + 1) * beatsPerBar * PIXELS_PER_BEAT, height);
    }
    draw.font = "14px Figtree, system-ui, sans-serif";
    for (let b = 0; b <= end; b += beatsPerBar) {
      draw.fillStyle = LINES;
      draw.fillRect(x(b) - 2, 0, 1, height);
      draw.fillStyle = NUMBERS;
      if (b < end) draw.fillText(b / beatsPerBar + 1, x(b) + 4, 17);
    }
    for (const note of accompaniment) bar(note, COMPUTER);
    for (const note of player) {
      const mark = marks.get(note);
      // Hollow as well as another colour, for anyone who cannot tell the two apart.
      bar(note, mark === "right" ? right : mark === "wrong" ? WRONG : COMING, mark === "wrong");
    }
    draw.strokeStyle = WRONG;
    draw.lineWidth = 2;
    for (const slip of slips) {
      const cx = x(slip.beat) + 5;
      const cy = Math.min(height - 8, Math.max(top + 4, y(slip.pitch)));
      draw.beginPath();
      draw.moveTo(cx - 5, cy - 5); draw.lineTo(cx + 5, cy + 5);
      draw.moveTo(cx + 5, cy - 5); draw.lineTo(cx - 5, cy + 5);
      draw.stroke();
    }
    draw.fillStyle = COMING;
    draw.fillRect(now - 1, 0, 3, height);
  };
}
