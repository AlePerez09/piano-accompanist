//! WebAssembly interface to the engine.
//!
//! Functions that produce lists write rows of f64 values to one shared buffer
//! and return the number of rows. JavaScript reads them at `output()` before
//! its next call. Text and files use a second buffer, at `bytes()`.

use accompanist::accompanist::Accompanist;
use accompanist::follower::Movement;
use accompanist::midi::{self, Take};
use accompanist::score::Score;
use accompanist::simulator::{perform, SCENARIOS};
use std::cell::RefCell;

#[derive(Default)]
struct App {
    input: Vec<u8>,
    output: Vec<f64>,
    bytes: Vec<u8>,
    names: Vec<String>,
    chosen: Vec<usize>,
    error: String,
    score: Option<Score>,
    accompanist: Option<Accompanist>,
}

thread_local!(static APP: RefCell<App> = RefCell::default());

fn with<T>(f: impl FnOnce(&mut App) -> T) -> T {
    APP.with(|app| f(&mut app.borrow_mut()))
}

/// Reserves room for a MIDI file and returns where to copy it.
#[no_mangle]
pub extern "C" fn input(length: usize) -> *mut u8 {
    with(|app| {
        app.input = vec![0; length];
        app.input.as_mut_ptr()
    })
}

#[no_mangle]
pub extern "C" fn output() -> *const f64 {
    with(|app| app.output.as_ptr())
}

#[no_mangle]
pub extern "C" fn bytes() -> *const u8 {
    with(|app| app.bytes.as_ptr())
}

/// Lists the parts of the MIDI file in the input buffer. Rows of note count and
/// average pitch, or none on failure, when `error` explains why.
#[no_mangle]
pub extern "C" fn parts() -> usize {
    with(|app| match midi::parts(&app.input) {
        Ok(parts) => {
            app.output = parts
                .iter()
                .flat_map(|p| {
                    let total: f64 = p.notes.iter().map(|n| f64::from(n.pitch)).sum();
                    [p.notes.len() as f64, total / p.notes.len() as f64]
                })
                .collect();
            app.names = parts.into_iter().map(|p| p.name).collect();
            app.output.len() / 2
        }
        Err(error) => {
            app.error = error.to_string();
            0
        }
    })
}

/// Writes a part's name as text and returns its length in bytes.
#[no_mangle]
pub extern "C" fn part_name(part: usize) -> usize {
    with(|app| {
        app.bytes = app.names.get(part).cloned().unwrap_or_default().into_bytes();
        app.bytes.len()
    })
}

/// Writes the reason for the last failure as text and returns its length.
#[no_mangle]
pub extern "C" fn error() -> usize {
    with(|app| {
        app.bytes = app.error.clone().into_bytes();
        app.bytes.len()
    })
}

/// Writes the loaded score as a MIDI file with the player's notes first, so nothing
/// else has to work out which notes are theirs. Returns its length, or 0 on failure.
#[no_mangle]
pub extern "C" fn save() -> usize {
    with(|app| {
        let Some(score) = &app.score else { return 0 };
        match midi::save(score) {
            Ok(file) => app.bytes = file,
            Err(error) => {
                app.error = error.to_string();
                app.bytes.clear();
            }
        }
        app.bytes.len()
    })
}

/// Adds a part to those the player will take when `load` is next called.
#[no_mangle]
pub extern "C" fn choose(part: usize) {
    with(|app| app.chosen.push(part));
}

/// Loads the MIDI file in the input buffer, with the player taking every note of
/// the chosen parts, or only their top line. Returns 1 on success.
#[no_mangle]
pub extern "C" fn load(top_line: i32) -> i32 {
    with(|app| {
        let chosen = std::mem::take(&mut app.chosen);
        let take = if top_line != 0 { Take::TopLine } else { Take::EveryNote };
        app.accompanist = None;
        app.score = match midi::load(&app.input, &chosen, take) {
            Ok(score) => Some(score),
            Err(error) => {
                app.error = error.to_string();
                None
            }
        };
        app.score.is_some().into()
    })
}

#[no_mangle]
pub extern "C" fn beats_per_bar() -> f64 {
    with(|app| app.score.as_ref().map_or(4.0, |s| s.beats_per_bar))
}

/// The player's notes. Rows of beat, length in beats, pitch, step.
#[no_mangle]
pub extern "C" fn player() -> usize {
    with(|app| {
        let Some(score) = &app.score else { return 0 };
        app.output = score
            .steps
            .iter()
            .enumerate()
            .flat_map(|(i, step)| step.notes.iter().map(move |n| [n.beat, n.beats, n.pitch.into(), i as f64]))
            .flatten()
            .collect();
        app.output.len() / 4
    })
}

/// The computer's notes. Rows of beat, length in beats, pitch.
#[no_mangle]
pub extern "C" fn accompaniment() -> usize {
    with(|app| {
        let Some(score) = &app.score else { return 0 };
        app.output = score.accompaniment.iter().flat_map(|n| [n.beat, n.beats, n.pitch.into()]).collect();
        score.accompaniment.len()
    })
}

/// Begins a new performance of the whole piece, or repeats bars `first` to `last`
/// if `first` is not 0. Returns 0 if the player has no notes there.
#[no_mangle]
pub extern "C" fn start(first: usize, last: usize) -> i32 {
    with(|app| {
        app.accompanist = app.score.clone().and_then(|score| match first {
            0 => Some(Accompanist::new(score)),
            _ => Accompanist::repeating(score, first, last),
        });
        app.accompanist.is_some().into()
    })
}

/// Moves the performance to a bar, to begin there. Returns 0 if the player has
/// no notes from there on.
#[no_mangle]
pub extern "C" fn skip_to(bar: usize) -> i32 {
    with(|app| app.accompanist.as_mut().is_some_and(|a| a.skip_to(bar)).into())
}

/// Handles a key press. One row: position (-1 before the first note),
/// movement (0 stayed, 1 advanced, 2 jumped, 3 completed), confidence, seconds per beat.
#[no_mangle]
pub extern "C" fn press(pitch: u8, time: f64) -> usize {
    with(|app| {
        let Some(accompanist) = &mut app.accompanist else { return 0 };
        let update = accompanist.on_note(pitch, time);
        let movement = match update.movement {
            Movement::Stayed => 0.0,
            Movement::Advanced => 1.0,
            Movement::Jumped => 2.0,
            Movement::Completed => 3.0,
        };
        app.output = vec![
            update.position.map_or(-1.0, |p| p as f64),
            movement,
            update.confidence,
            accompanist.seconds_per_beat(),
        ];
        1
    })
}

/// Accompaniment due by `now`. Rows of time, seconds, pitch.
#[no_mangle]
pub extern "C" fn poll(now: f64) -> usize {
    with(|app| {
        let Some(accompanist) = &mut app.accompanist else { return 0 };
        let mut cues = Vec::new();
        accompanist.poll(now, &mut cues);
        app.output = cues.iter().flat_map(|c| [c.time, c.seconds, c.note.pitch.into()]).collect();
        cues.len()
    })
}

/// A simulated performance. Rows of time, pitch, and the step meant or -1 for an
/// accidental key; none if the piece is too short.
#[no_mangle]
pub extern "C" fn simulate(scenario: usize, seed: u32) -> usize {
    with(|app| {
        let (Some(score), Some((_, style))) = (&app.score, SCENARIOS.get(scenario)) else {
            return 0;
        };
        let Some(played) = perform(score, style, seed.into()) else { return 0 };
        app.output = played.iter().flat_map(|p| [p.time, p.pitch.into(), p.truth.map_or(-1.0, |step| step as f64)]).collect();
        played.len()
    })
}
