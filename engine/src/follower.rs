//! Online score following with a hidden Markov model.
//!
//! The hidden state is "which step of the score is being played", where a step is
//! a note or chord. Each key press updates a probability for every step in
//! O(steps), so the follower can recover after a wrong note, a skipped bar or a
//! restart without special cases.
//!
//! The notes of a chord arrive one by one, so each state also remembers which of
//! its notes have been heard. The next key either adds to the chord or leaves it.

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

/// Chance that a player who has not finished a chord will add to it.
const P_FINISH_CHORD: f64 = 0.85;
/// Chance of leaving out each note of a chord.
const P_OMIT: f64 = 0.15;
/// Notes of a chord usually land within about this many seconds.
const CHORD_SPREAD: f64 = 0.15;

/// Spread of ln(actual gap / expected gap) for ordinary expressive timing.
const TIMING_SD: f64 = 0.25;
/// Density for gaps that carry no information, such as those before a jump.
const UNINFORMATIVE: f64 = 0.3;

/// Steps less likely than this are not worth following onwards. Jumps can still
/// reach them, and matter far more at this level.
const NEGLIGIBLE: f64 = 1e-9;

/// Leaving the current passage needs more evidence than stepping through it.
const JUMP_CONFIDENCE: f64 = 0.6;

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Movement {
    /// Moved on by one or two steps.
    Advanced,
    /// Added another note to the current chord.
    Completed,
    /// Continued from somewhere else in the score.
    Jumped,
    /// Extra note, or not enough evidence to move.
    Stayed,
}

#[derive(Clone, Copy, Debug)]
pub struct Update {
    /// Index of the step being played, or None before the first.
    pub position: Option<usize>,
    pub confidence: f64,
    pub movement: Movement,
}

pub struct Follower {
    beats: Vec<f64>,
    pitches: Vec<u128>,
    jump_weight: Vec<f64>,
    /// How much the chance of a jump fades between step i-1 and step i.
    fade: Vec<f64>,
    /// Scratch space: probability of jumping to each step.
    jump: Vec<f64>,
    // State 0 means "about to begin"; state k means step k-1 is being played.
    probability: Vec<f64>,
    // When each state's step began, so extra notes do not distort gaps.
    onset: Vec<f64>,
    // Which of each state's notes have been played.
    heard: Vec<u128>,
    // Double buffers keep `on_note` free of allocation.
    next_probability: Vec<f64>,
    next_onset: Vec<f64>,
    next_heard: Vec<u128>,
    state: usize,
    /// The step that state 0 is about to begin with.
    entry: usize,
}

impl Follower {
    pub fn new(score: &Score) -> Self {
        let n = score.steps.len();
        let raw: Vec<f64> = (0..n)
            .map(|i| if score.starts_bar(i) { BARLINE_WEIGHT } else { 1.0 })
            .collect();
        let total: f64 = raw.iter().sum();
        let mut probability = vec![0.0; n + 1];
        probability[0] = 1.0;
        Follower {
            beats: score.steps.iter().map(|s| s.beat).collect(),
            pitches: score.steps.iter().map(|s| s.pitches()).collect(),
            jump_weight: raw.iter().map(|w| w / total).collect(),
            fade: (0..n)
                .map(|i| {
                    let gap = score.steps[i].beat - score.steps[i.saturating_sub(1)].beat;
                    (-gap / (JUMP_REACH_BARS * score.beats_per_bar)).exp()
                })
                .collect(),
            jump: vec![0.0; n],
            probability,
            onset: vec![0.0; n + 1],
            next_probability: vec![0.0; n + 1],
            next_onset: vec![0.0; n + 1],
            heard: vec![0; n + 1],
            next_heard: vec![0; n + 1],
            state: 0,
            entry: 0,
        }
    }

    /// Forgets the current place, and expects the player to begin at `step`.
    pub fn wait_for(&mut self, step: usize) {
        self.probability.fill(0.0);
        self.probability[0] = 1.0;
        self.heard.fill(0);
        self.state = 0;
        self.entry = step;
    }

    /// Processes one key press at `time` seconds, given the current tempo.
    pub fn on_note(&mut self, pitch: u8, time: f64, seconds_per_beat: f64) -> Update {
        self.spread_jumps();
        let key = 1u128 << pitch;
        let adds_to_chord = self.remaining(self.state) & key != 0;
        let mut total = 0.0;
        for s in 0..self.probability.len() {
            let extra = self.probability[s] * P_EXTRA * P_EXTRA_PITCH * UNINFORMATIVE;
            let mut completed = 0.0;
            let mut arrived = 0.0;
            let mut struck = 0;
            if s > 0 {
                let remaining = self.remaining(s);
                if remaining & key != 0 {
                    completed = self.probability[s] * P_FINISH_CHORD
                        / f64::from(remaining.count_ones())
                        * chord_density(time - self.onset[s]);
                }
                let chord = self.pitches[s - 1];
                arrived += P_JUMP * self.jump[s - 1] * UNINFORMATIVE;
                arrived += self.begin(s);
                if s > 1 {
                    arrived += self.step(s, 1, P_NEXT, time, seconds_per_beat);
                }
                if s > 2 {
                    arrived += self.step(s, 2, P_SKIP_ONE, time, seconds_per_beat);
                }
                struck = chord & key;
                arrived *= if struck != 0 {
                    P_RIGHT_PITCH / f64::from(chord.count_ones())
                } else {
                    P_EACH_WRONG_PITCH
                };
            }
            let probability = extra + completed + arrived;
            // Each state keeps the history of its likeliest route.
            (self.next_onset[s], self.next_heard[s]) = if arrived > extra + completed {
                (time, struck)
            } else if completed > extra {
                (self.onset[s], self.heard[s] | key)
            } else {
                (self.onset[s], self.heard[s])
            };
            self.next_probability[s] = probability;
            total += probability;
        }
        for p in &mut self.next_probability {
            *p /= total;
        }
        std::mem::swap(&mut self.probability, &mut self.next_probability);
        std::mem::swap(&mut self.onset, &mut self.next_onset);
        std::mem::swap(&mut self.heard, &mut self.next_heard);
        self.commit(adds_to_chord)
    }

    /// Whether the last step has been reached and `pitch` would not add to it.
    pub fn is_past_end(&self, pitch: u8) -> bool {
        self.state == self.pitches.len() && self.remaining(self.state) & (1 << pitch) == 0
    }

    /// The notes of a state's chord that have not been played yet.
    fn remaining(&self, state: usize) -> u128 {
        match state {
            0 => 0,
            s => self.pitches[s - 1] & !self.heard[s],
        }
    }

    /// Spreads each position's probability over the notes around it. Two passes,
    /// one per direction, replace comparing every pair of notes.
    fn spread_jumps(&mut self) {
        let n = self.jump.len();
        // A player about to begin is nearest the step to begin with.
        let here = |i: usize| self.probability[i + 1] + if i == self.entry { self.probability[0] } else { 0.0 };
        let mut near = 0.0;
        for i in 0..n {
            near = near * self.fade[i] + here(i);
            self.jump[i] = near;
        }
        near = 0.0;
        for i in (0..n).rev() {
            self.jump[i] += near;
            near = (near + here(i)) * self.fade[i];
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

    /// The chance of beginning in state `to`.
    fn begin(&self, to: usize) -> f64 {
        let prior = match to.checked_sub(self.entry + 1) {
            Some(0) => P_NEXT,
            Some(1) => P_SKIP_ONE,
            _ => return 0.0,
        };
        self.probability[0] * prior * UNINFORMATIVE
    }

    fn step(&self, to: usize, distance: usize, prior: f64, time: f64, spb: f64) -> f64 {
        let from = to - distance;
        if self.probability[from] < NEGLIGIBLE {
            return 0.0;
        }
        let expected = (self.beats[to - 1] - self.beats[from - 1]) * spb;
        let timing = timing_density(time - self.onset[from], expected);
        let omitted = P_OMIT.powi(self.remaining(from).count_ones() as i32);
        self.probability[from] * omitted * prior * timing
    }

    fn commit(&mut self, adds_to_chord: bool) -> Update {
        let (best, confidence) = self
            .probability
            .iter()
            .copied()
            .enumerate()
            .max_by(|a, b| a.1.total_cmp(&b.1))
            .expect("there is always a not-started state");
        let from = if self.state == 0 { self.entry } else { self.state };
        let near = best > from && best <= from + 2;
        let movement = if best == self.state {
            if adds_to_chord { Movement::Completed } else { Movement::Stayed }
        } else if near {
            Movement::Advanced
        } else if confidence >= JUMP_CONFIDENCE {
            Movement::Jumped
        } else {
            Movement::Stayed
        };
        if matches!(movement, Movement::Advanced | Movement::Jumped) {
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

/// How well a gap since the start of a chord suits another note of it, on the
/// same scale as `timing_density`.
fn chord_density(gap: f64) -> f64 {
    let z = gap / CHORD_SPREAD;
    1.5 * (-z * z).exp() + 0.1 * UNINFORMATIVE
}
