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
    /// The last matched melody note and when it was played.
    anchor: Option<(usize, f64)>,
    cursor: usize,
    clock: f64,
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
        }
    }

    pub fn seconds_per_beat(&self) -> f64 {
        self.seconds_per_beat
    }

    /// Call when the player presses a key, after polling up to `time`.
    pub fn on_note(&mut self, pitch: u8, time: f64) -> Update {
        let update = self.follower.on_note(pitch, time, self.seconds_per_beat);
        let Some(position) = update.position else { return update };
        match (update.movement, self.anchor) {
            (Movement::Stayed, _) => return update,
            (Movement::Advanced, Some((from, since))) => {
                self.adapt_tempo(from, position, time - since)
            }
            _ => {
                let beat = self.score.melody[position].beat;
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
        let beats = self.score.melody[to].beat - self.score.melody[from].beat;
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
            let here = self.score.melody[position].beat;
            let limit = self.score.melody.get(position + 1).map_or(f64::MAX, |n| n.beat);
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
