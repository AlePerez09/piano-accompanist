//! Online score following with a hidden Markov model.
//!
//! The hidden state is "which score note was played last". Each key press
//! updates a probability for every position in O(notes), so the follower can
//! recover after a wrong note, a skipped bar or a restart without special cases.

use crate::score::Score;

// How players move through a score, per key press.
const P_NEXT: f64 = 0.93;
const P_SKIP_ONE: f64 = 0.03;
const P_EXTRA: f64 = 0.03;
const P_JUMP: f64 = 0.01;
/// People resume at barlines far more often than mid-bar.
const BARLINE_WEIGHT: f64 = 8.0;
/// Most jumps are short, so their probability fades over this many bars. This
/// is what separates identical phrases in different parts of a piece.
const JUMP_REACH_BARS: f64 = 2.0;
/// Share of jumps that ignore distance, such as going back to the start.
const P_JUMP_ANYWHERE: f64 = 0.1;

const P_RIGHT_PITCH: f64 = 0.95;
/// A wrong pitch is assumed equally likely to be any of about an octave of keys.
const P_EACH_WRONG_PITCH: f64 = 0.05 / 12.0;
const P_EXTRA_PITCH: f64 = 1.0 / 24.0;

/// Spread of ln(actual gap / expected gap) for ordinary expressive timing.
const TIMING_SD: f64 = 0.25;
/// Density for gaps that carry no information, such as those before a jump.
const UNINFORMATIVE: f64 = 0.3;

/// Leaving the current passage needs more evidence than stepping through it.
const JUMP_CONFIDENCE: f64 = 0.6;

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Movement {
    /// Moved on by one or two notes.
    Advanced,
    /// Continued from somewhere else in the score.
    Jumped,
    /// Extra note, or not enough evidence to move.
    Stayed,
}

#[derive(Clone, Copy, Debug)]
pub struct Update {
    /// Index of the last melody note played, or None before the first.
    pub position: Option<usize>,
    pub confidence: f64,
    pub movement: Movement,
}

pub struct Follower {
    beats: Vec<f64>,
    pitches: Vec<u8>,
    jump_weight: Vec<f64>,
    /// How much the chance of a jump fades between note i-1 and note i.
    fade: Vec<f64>,
    /// Scratch space: probability of jumping to each note.
    jump: Vec<f64>,
    // State 0 means "not started"; state k means melody note k-1 was last.
    probability: Vec<f64>,
    // When each state's note was played, so extra notes do not distort gaps.
    onset: Vec<f64>,
    // Double buffers keep `on_note` free of allocation.
    next_probability: Vec<f64>,
    next_onset: Vec<f64>,
    state: usize,
}

impl Follower {
    pub fn new(score: &Score) -> Self {
        let n = score.melody.len();
        let raw: Vec<f64> = (0..n)
            .map(|i| if score.starts_bar(i) { BARLINE_WEIGHT } else { 1.0 })
            .collect();
        let total: f64 = raw.iter().sum();
        let mut probability = vec![0.0; n + 1];
        probability[0] = 1.0;
        Follower {
            beats: score.melody.iter().map(|m| m.beat).collect(),
            pitches: score.melody.iter().map(|m| m.pitch).collect(),
            jump_weight: raw.iter().map(|w| w / total).collect(),
            fade: (0..n)
                .map(|i| {
                    let gap = score.melody[i].beat - score.melody[i.saturating_sub(1)].beat;
                    (-gap / (JUMP_REACH_BARS * score.beats_per_bar)).exp()
                })
                .collect(),
            jump: vec![0.0; n],
            probability,
            onset: vec![0.0; n + 1],
            next_probability: vec![0.0; n + 1],
            next_onset: vec![0.0; n + 1],
            state: 0,
        }
    }

    /// Processes one key press at `time` seconds, given the current tempo.
    pub fn on_note(&mut self, pitch: u8, time: f64, seconds_per_beat: f64) -> Update {
        self.spread_jumps();
        let mut total = 0.0;
        for s in 0..self.probability.len() {
            let extra = self.probability[s] * P_EXTRA * P_EXTRA_PITCH * UNINFORMATIVE;
            let mut arrived = 0.0;
            if s > 0 {
                let note = s - 1;
                arrived += P_JUMP * self.jump[note] * UNINFORMATIVE;
                arrived += self.step(s, 1, P_NEXT, time, seconds_per_beat);
                if s > 1 {
                    arrived += self.step(s, 2, P_SKIP_ONE, time, seconds_per_beat);
                }
                arrived *= if pitch == self.pitches[note] {
                    P_RIGHT_PITCH
                } else {
                    P_EACH_WRONG_PITCH
                };
            }
            self.next_probability[s] = extra + arrived;
            self.next_onset[s] = if arrived > extra { time } else { self.onset[s] };
            total += extra + arrived;
        }
        for p in &mut self.next_probability {
            *p /= total;
        }
        std::mem::swap(&mut self.probability, &mut self.next_probability);
        std::mem::swap(&mut self.onset, &mut self.next_onset);
        self.commit()
    }

    /// Spreads each position's probability over the notes around it. Two passes,
    /// one per direction, replace comparing every pair of notes.
    fn spread_jumps(&mut self) {
        let n = self.jump.len();
        let mut near = self.probability[0]; // Not started: nearest the opening.
        for i in 0..n {
            near = near * self.fade[i] + self.probability[i + 1];
            self.jump[i] = near;
        }
        near = 0.0;
        for i in (0..n).rev() {
            self.jump[i] += near;
            near = (near + self.probability[i + 1]) * self.fade[i];
        }
        let mut total = 0.0;
        for (jump, weight) in self.jump.iter_mut().zip(&self.jump_weight) {
            *jump *= weight;
            total += *jump;
        }
        for (jump, weight) in self.jump.iter_mut().zip(&self.jump_weight) {
            *jump = (1.0 - P_JUMP_ANYWHERE) * *jump / total + P_JUMP_ANYWHERE * weight;
        }
    }

    fn step(&self, to: usize, distance: usize, prior: f64, time: f64, spb: f64) -> f64 {
        let from = to - distance;
        let timing = if from == 0 {
            UNINFORMATIVE
        } else {
            let expected = (self.beats[to - 1] - self.beats[from - 1]) * spb;
            timing_density(time - self.onset[from], expected)
        };
        self.probability[from] * prior * timing
    }

    fn commit(&mut self) -> Update {
        let (best, confidence) = self
            .probability
            .iter()
            .copied()
            .enumerate()
            .max_by(|a, b| a.1.total_cmp(&b.1))
            .expect("there is always a not-started state");
        let near = best > self.state && best <= self.state + 2;
        let movement = if best == self.state {
            Movement::Stayed
        } else if near {
            Movement::Advanced
        } else if confidence >= JUMP_CONFIDENCE {
            Movement::Jumped
        } else {
            Movement::Stayed
        };
        if movement != Movement::Stayed {
            self.state = best;
        }
        Update { position: self.state.checked_sub(1), confidence, movement }
    }
}

fn timing_density(actual: f64, expected: f64) -> f64 {
    let z = (actual.max(1e-3) / expected.max(1e-3)).ln() / TIMING_SD;
    let bell = (-0.5 * z * z).exp() / (TIMING_SD * std::f64::consts::TAU.sqrt());
    0.9 * bell + 0.1 * UNINFORMATIVE
}
