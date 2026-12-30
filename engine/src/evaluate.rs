//! Runs a performance through the engine and compares it with the truth.

use crate::accompanist::{Accompanist, Cue};
use crate::score::Score;
use crate::simulator::Played;
use std::collections::{HashMap, HashSet};
use std::time::Instant;

/// Assumed delay between deciding to play a sound and hearing it.
const OUTPUT_DELAY: f64 = 0.010;
/// Further apart than this, a cue does not count as accompanying a note.
const MATCH_WINDOW: f64 = 0.3;

#[derive(Default)]
pub struct Report {
    pub notes: usize,
    pub tracked: usize,
    /// Seconds between player and accompaniment on beats they share.
    pub sync_errors: Vec<f64>,
    pub unaccompanied: usize,
    /// The same measure for a backing track that ignores the player.
    pub fixed_errors: Vec<f64>,
    /// Compute time per key press, in microseconds.
    pub compute_us: Vec<f64>,
}

pub fn run(score: &Score, performance: &[Played], report: &mut Report) -> Vec<Cue> {
    let mut accompanist = Accompanist::new(score.clone());
    let mut cues = Vec::new();
    for note in performance {
        accompanist.poll(note.time, &mut cues);
        let started = Instant::now();
        let update = accompanist.on_note(note.pitch, note.time);
        accompanist.poll(note.time, &mut cues);
        report.compute_us.push(started.elapsed().as_secs_f64() * 1e6);
        if note.truth.is_some() {
            report.notes += 1;
            report.tracked += usize::from(update.position == note.truth);
        }
    }
    accompanist.poll(f64::MAX, &mut cues);

    let mut cue_times: HashMap<u64, Vec<f64>> = HashMap::new();
    for cue in &cues {
        cue_times.entry(cue.note.beat.to_bits()).or_default().push(cue.time);
    }
    let shared: HashSet<u64> = score.accompaniment.iter().map(|a| a.beat.to_bits()).collect();
    let mut start = None;
    let mut previous = None;
    for note in performance {
        let Some(index) = note.truth else { continue };
        // A chord counts once, from its first note.
        if previous.replace(index) == Some(index) {
            continue;
        }
        let beat = score.steps[index].beat;
        let (start_time, start_beat) = *start.get_or_insert((note.time, beat));
        if !shared.contains(&beat.to_bits()) {
            continue;
        }
        let fixed = start_time + (beat - start_beat) * score.seconds_per_beat;
        report.fixed_errors.push((fixed - note.time).abs());
        let nearest = cue_times
            .get(&beat.to_bits())
            .into_iter()
            .flatten()
            .map(|time| (time + OUTPUT_DELAY - note.time).abs())
            .min_by(f64::total_cmp);
        match nearest {
            Some(error) if error <= MATCH_WINDOW => report.sync_errors.push(error),
            _ => report.unaccompanied += 1,
        }
    }
    cues
}

pub fn percentile(values: &[f64], p: f64) -> f64 {
    if values.is_empty() {
        return f64::NAN;
    }
    let mut sorted = values.to_vec();
    sorted.sort_by(f64::total_cmp);
    sorted[((sorted.len() - 1) as f64 * p).round() as usize]
}
