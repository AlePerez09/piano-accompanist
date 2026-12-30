//! Imperfect simulated pianists whose true score position is known.

use crate::score::Score;

#[derive(Clone, Copy, Debug)]
pub struct Played {
    pub time: f64,
    pub seconds: f64,
    pub pitch: u8,
    /// The step the player meant, or None for an accidental extra key.
    pub truth: Option<usize>,
}

#[derive(Clone, Copy, Debug, Default)]
pub struct Style {
    /// Size of slow, wave-like tempo changes (0.2 = 20% either way).
    pub rubato: f64,
    /// Tempo change from start to end (0.4 = finish 40% faster).
    pub acceleration: f64,
    /// Standard deviation of each note's timing, in seconds.
    pub jitter: f64,
    pub wrong: f64,
    pub extra: f64,
    pub missed: f64,
    /// Leave out one bar in the middle.
    pub skip_bar: bool,
    /// Go back and repeat two bars.
    pub repeat_bars: bool,
    /// Stop for two seconds.
    pub pause: bool,
}

pub const SCENARIOS: [(&str, Style); 8] = {
    const HUMAN: Style = Style {
        rubato: 0.05, acceleration: 0.0, jitter: 0.012, wrong: 0.0, extra: 0.0,
        missed: 0.0, skip_bar: false, repeat_bars: false, pause: false,
    };
    [
        ("steady", HUMAN),
        ("expressive rubato", Style { rubato: 0.2, ..HUMAN }),
        ("speeding up 40%", Style { acceleration: 0.4, ..HUMAN }),
        ("stops for 2 seconds", Style { pause: true, ..HUMAN }),
        ("15% mistakes", Style { wrong: 0.05, extra: 0.05, missed: 0.05, ..HUMAN }),
        ("skips a bar", Style { skip_bar: true, ..HUMAN }),
        ("repeats two bars", Style { repeat_bars: true, ..HUMAN }),
        ("everything at once", Style {
            rubato: 0.15, acceleration: 0.2, jitter: 0.02, wrong: 0.03, extra: 0.03,
            missed: 0.03, skip_bar: true, repeat_bars: true, pause: true,
        }),
    ]
};

/// Too short a piece leaves no room to skip and repeat bars.
const MIN_BARS: usize = 8;

/// Returns None if the player's part covers fewer than eight bars.
pub fn perform(score: &Score, style: &Style, seed: u64) -> Option<Vec<Played>> {
    let mut rng = Rng(seed);
    let n = score.steps.len();
    let bar = |i: usize| (score.steps[i].beat / score.beats_per_bar + 1e-6).floor() as i64;
    // The first step in each bar that has one.
    let bar_starts: Vec<usize> = (0..n).filter(|&i| i == 0 || bar(i) != bar(i - 1)).collect();
    let bars = bar_starts.len();
    if bars < MIN_BARS {
        return None;
    }

    // The order in which the player visits the score.
    let skip = style.skip_bar.then(|| 2 + rng.below(bars / 2 - 2));
    let repeat = style.repeat_bars.then(|| bars / 2 + 2 + rng.below(bars / 2 - 2));
    let mut order = Vec::new();
    for bar in 0..bars {
        if repeat == Some(bar) {
            order.extend(bar_starts[bar - 2]..bar_starts[bar]);
        }
        if skip != Some(bar) {
            order.extend(bar_starts[bar]..bar_starts.get(bar + 1).copied().unwrap_or(n));
        }
    }
    let pause_at = style.pause.then(|| order.len() / 3 + rng.below(order.len() / 3));

    let phase = rng.unit() * std::f64::consts::TAU;
    // The player's own tempo is not quite the written one.
    let base = score.seconds_per_beat * (0.9 + 0.2 * rng.unit());
    let mut clock = 0.5;
    let mut played: Vec<Played> = Vec::new();
    for (i, &index) in order.iter().enumerate() {
        if pause_at == Some(i) {
            clock += 2.0;
        }
        let step = &score.steps[index];
        let progress = i as f64 / order.len() as f64;
        let wave = 1.0 + style.rubato * (phase + progress * 4.0 * std::f64::consts::TAU).sin();
        // Up to the next step, so rests are counted too.
        let beats = score.steps.get(index + 1).map_or(step.beats(), |next| next.beat - step.beat);
        let gap = beats * base * wave / (1.0 + style.acceleration * progress);
        let earliest = played.last().map_or(0.0, |p| p.time + 0.02);
        let first = played.len();
        for note in &step.notes {
            if rng.unit() < style.missed {
                continue;
            }
            let pitch = if rng.unit() < style.wrong { rng.neighbour(note.pitch) } else { note.pitch };
            let time = (clock + rng.normal() * style.jitter).max(earliest);
            let seconds = gap * 0.9 * (note.beats / beats).min(1.0);
            played.push(Played { time, seconds, pitch, truth: Some(index) });
            if rng.unit() < style.extra {
                played.push(Played {
                    time: time + gap * (0.2 + 0.5 * rng.unit()),
                    seconds: 0.1,
                    pitch: rng.neighbour(note.pitch),
                    truth: None,
                });
            }
        }
        played[first..].sort_by(|a, b| a.time.total_cmp(&b.time));
        clock += gap;
    }
    Some(played)
}

/// SplitMix64: small, and reproducible across platforms.
struct Rng(u64);

impl Rng {
    fn unit(&mut self) -> f64 {
        self.0 = self.0.wrapping_add(0x9E37_79B9_7F4A_7C15);
        let mut z = self.0;
        z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
        ((z ^ (z >> 31)) >> 11) as f64 / (1u64 << 53) as f64
    }
    fn below(&mut self, n: usize) -> usize {
        (self.unit() * n as f64) as usize
    }
    fn normal(&mut self) -> f64 {
        (-2.0 * (1.0 - self.unit()).ln()).sqrt() * (std::f64::consts::TAU * self.unit()).cos()
    }
    fn neighbour(&mut self, pitch: u8) -> u8 {
        let step = [-2, -1, 1, 2][self.below(4)];
        pitch.saturating_add_signed(step).min(127)
    }
}
