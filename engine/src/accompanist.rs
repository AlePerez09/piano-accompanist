//! Turns score positions into accompaniment that stays with the player.

use crate::follower::{Follower, Movement, Update};
use crate::score::{Note, Score};

/// How quickly the tempo estimate moves towards the player's latest gap.
const TEMPO_GAIN: f64 = 0.4;
/// One gap can change the estimate by at most this factor (before the gain).
const MAX_STRETCH: f64 = 1.5;
/// A gap this many times longer than expected is a pause, not a tempo.
const PAUSE: f64 = 2.5;
/// Notes later than this (in beats) are dropped instead of played in a clump.
const TOO_LATE: f64 = 0.4;

/// An accompaniment note with the clock time at which it should sound.
#[derive(Clone, Copy, Debug)]
pub struct Cue {
    pub time: f64,
    pub seconds: f64,
    pub note: Note,
}

pub struct Accompanist {
    score: Score,
    follower: Follower,
    seconds_per_beat: f64,
    /// The step being played and when it began.
    anchor: Option<(usize, f64)>,
    cursor: usize,
    clock: f64,
    /// Whether the end leads back to the start, as when practising some bars.
    repeats: bool,
    /// Where the first step of `score` is in the whole piece.
    offset: usize,
    /// Whether the player begins somewhere other than the start of the piece.
    begins_elsewhere: bool,
}

impl Accompanist {
    pub fn new(mut score: Score) -> Self {
        score.accompaniment.sort_by(|a, b| a.beat.total_cmp(&b.beat));
        Accompanist {
            follower: Follower::new(&score),
            seconds_per_beat: score.seconds_per_beat,
            score,
            anchor: None,
            cursor: 0,
            clock: 0.0,
            repeats: false,
            offset: 0,
            begins_elsewhere: false,
        }
    }

    /// Practises bars `first` to `last`, counted from 1, as many times as the
    /// player likes. Returns None if those bars leave the player nothing to do.
    pub fn repeating(mut score: Score, first: usize, last: usize) -> Option<Self> {
        let from = first.saturating_sub(1) as f64 * score.beats_per_bar - 1e-6;
        let to = last as f64 * score.beats_per_bar - 1e-6;
        let start = score.steps.partition_point(|s| s.beat < from);
        score.steps.retain(|s| (from..to).contains(&s.beat));
        score.accompaniment.retain(|n| (from..to).contains(&n.beat));
        if score.steps.is_empty() {
            return None;
        }
        Some(Accompanist { repeats: true, offset: start, begins_elsewhere: true, ..Accompanist::new(score) })
    }

    /// Waits for the player to begin at `bar`, counted from 1, or at their first
    /// notes after it. Returns false if they have none.
    pub fn skip_to(&mut self, bar: usize) -> bool {
        let from = bar.saturating_sub(1) as f64 * self.score.beats_per_bar - 1e-6;
        let step = self.score.steps.partition_point(|s| s.beat < from);
        if step == self.score.steps.len() {
            return false;
        }
        self.follower.wait_for(step);
        self.anchor = None;
        self.begins_elsewhere = true;
        true
    }

    pub fn seconds_per_beat(&self) -> f64 {
        self.seconds_per_beat
    }

    /// Call when the player presses a key, after polling up to `time`.
    ///
    /// Positions count from the start of the piece, even when repeating bars.
    /// Starting those bars, the first time or again, is reported as a jump, and
    /// so is starting after `skip_to`.
    pub fn on_note(&mut self, pitch: u8, time: f64) -> Update {
        if self.repeats && self.follower.is_past_end(pitch) && self.score.steps[0].pitches() & (1 << pitch) != 0 {
            self.follower = Follower::new(&self.score);
            self.anchor = None;
        }
        let starting = self.begins_elsewhere && self.anchor.is_none();
        let mut update = self.follow(pitch, time);
        if starting && update.movement == Movement::Advanced {
            update.movement = Movement::Jumped;
        }
        update.position = update.position.map(|p| p + self.offset);
        update
    }

    fn follow(&mut self, pitch: u8, time: f64) -> Update {
        let update = self.follower.on_note(pitch, time, self.seconds_per_beat);
        let Some(position) = update.position else { return update };
        match (update.movement, self.anchor) {
            (Movement::Stayed | Movement::Completed, _) => return update,
            (Movement::Advanced, Some((from, since))) => {
                self.adapt_tempo(from, position, time - since)
            }
            _ => {
                let beat = self.score.steps[position].beat;
                self.cursor = self
                    .score
                    .accompaniment
                    .partition_point(|n| n.beat < beat - 1e-6);
            }
        }
        self.anchor = Some((position, time));
        update
    }

    fn adapt_tempo(&mut self, from: usize, to: usize, gap: f64) {
        let beats = self.score.steps[to].beat - self.score.steps[from].beat;
        let ratio = gap / (beats * self.seconds_per_beat);
        if ratio < PAUSE {
            let ratio = ratio.clamp(1.0 / MAX_STRETCH, MAX_STRETCH);
            self.seconds_per_beat *= 1.0 + TEMPO_GAIN * (ratio - 1.0);
        }
    }

    /// Appends every accompaniment note due by `now` to `out`.
    ///
    /// The accompaniment predicts up to the player's next note, then waits.
    pub fn poll(&mut self, now: f64, out: &mut Vec<Cue>) {
        if let Some((position, since)) = self.anchor {
            let here = self.score.steps[position].beat;
            let limit = self.score.steps.get(position + 1).map_or(f64::MAX, |n| n.beat);
            while let Some(&note) = self.score.accompaniment.get(self.cursor) {
                let due = since + (note.beat - here) * self.seconds_per_beat;
                if note.beat > limit + 1e-6 || due > now {
                    break;
                }
                self.cursor += 1;
                let time = due.max(self.clock);
                if time - due <= TOO_LATE * self.seconds_per_beat {
                    out.push(Cue { time, seconds: note.beats * self.seconds_per_beat, note });
                }
            }
        }
        self.clock = self.clock.max(now);
    }
}
