//! Reading and writing scores as standard MIDI files.

use crate::score::{Note, Score, Step};
use midly::{Format, Header, MetaMessage, MidiMessage, Smf, Timing, Track, TrackEvent, TrackEventKind};
use std::collections::BTreeMap;
use std::error::Error;

const TICKS: u16 = 480;

/// Notes starting within this many beats of each other form one chord.
const CHORD: f64 = 0.06;
/// A lower note belongs to the accompaniment if it starts while a higher one
/// still has this many beats to go. Slight legato overlaps are shorter.
const HELD: f64 = 0.25;
const DRUM_CHANNEL: u8 = 9;

/// One instrument or hand: the notes on one channel of one track.
pub struct Part {
    pub name: String,
    pub notes: Vec<Note>,
}

struct File {
    parts: Vec<Part>,
    beats_per_bar: f64,
    seconds_per_beat: f64,
}

/// Lists the parts a player could take. Drums are left out.
pub fn parts(bytes: &[u8]) -> Result<Vec<Part>, Box<dyn Error>> {
    Ok(read(bytes)?.parts)
}

/// How much of the chosen parts the player takes on.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Take {
    EveryNote,
    /// Only the highest line, leaving the rest to the computer.
    TopLine,
}

/// Loads a MIDI file. The player takes the given parts, for example both hands,
/// and the accompaniment is everything else.
pub fn load(bytes: &[u8], parts: &[usize], take: Take) -> Result<Score, Box<dyn Error>> {
    let file = read(bytes)?;
    if let Some(part) = parts.iter().find(|&&p| p >= file.parts.len()) {
        return Err(format!("there is no part {part}: {} parts have notes", file.parts.len()).into());
    }
    let mut chosen = Vec::new();
    let mut accompaniment = Vec::new();
    for (i, part) in file.parts.into_iter().enumerate() {
        let side = if parts.contains(&i) { &mut chosen } else { &mut accompaniment };
        side.extend(part.notes);
    }
    if chosen.is_empty() {
        return Err("choose at least one part to play".into());
    }
    chosen.sort_by(|a, b| a.beat.total_cmp(&b.beat).then(a.pitch.cmp(&b.pitch)));
    if take == Take::TopLine {
        let (top_line, rest) = split_top_line(&chosen);
        chosen = top_line;
        accompaniment.extend(rest);
    }
    accompaniment.sort_by(|a, b| a.beat.total_cmp(&b.beat));
    Ok(Score {
        steps: steps(&chosen),
        accompaniment,
        beats_per_bar: file.beats_per_bar,
        seconds_per_beat: file.seconds_per_beat,
    })
}

/// Splits off the notes that start together with the first one.
fn split_chord(notes: &[Note]) -> (&[Note], &[Note]) {
    let first = notes.first().map_or(0.0, |n| n.beat);
    notes.split_at(notes.partition_point(|n| n.beat < first + CHORD))
}

/// Groups notes in beat order into steps, each starting on one exact beat.
fn steps(notes: &[Note]) -> Vec<Step> {
    let mut steps = Vec::new();
    let mut remaining = notes;
    while let Some(first) = remaining.first() {
        let (chord, later) = split_chord(remaining);
        remaining = later;
        let mut notes: Vec<Note> = chord.iter().map(|n| Note { beat: first.beat, ..*n }).collect();
        // Two hands can share a key; the longer note stands for both.
        notes.sort_by(|a, b| a.pitch.cmp(&b.pitch).then(b.beats.total_cmp(&a.beats)));
        notes.dedup_by_key(|n| n.pitch);
        steps.push(Step { beat: first.beat, notes });
    }
    steps
}

/// Separates the highest line from the notes beneath it. Expects beat order.
fn split_top_line(notes: &[Note]) -> (Vec<Note>, Vec<Note>) {
    let mut top_line: Vec<Note> = Vec::new();
    let mut rest = Vec::new();
    let mut remaining = notes;
    while let Some(first) = remaining.first() {
        let (chord, later) = split_chord(remaining);
        remaining = later;
        let top = (0..chord.len()).max_by_key(|&i| chord[i].pitch).unwrap_or(0);
        let under_held_note = top_line.last().is_some_and(|held| {
            held.pitch > chord[top].pitch && held.beat + held.beats - first.beat > HELD
        });
        for (i, &note) in chord.iter().enumerate() {
            if i == top && !under_held_note {
                top_line.push(Note { beat: first.beat, ..note });
            } else {
                rest.push(note);
            }
        }
    }
    (top_line, rest)
}

fn read(bytes: &[u8]) -> Result<File, Box<dyn Error>> {
    let smf = Smf::parse(bytes).map_err(|_| "this is not a readable MIDI file")?;
    let Timing::Metrical(ticks) = smf.header.timing else {
        return Err("MIDI files timed in film frames are not supported".into());
    };
    let ticks = f64::from(ticks.as_int().max(1));
    // Rounded to what `save` can write, so a saved score loads back unchanged.
    let to_beat = |tick: u64| (tick as f64 / ticks * f64::from(TICKS)).round() / f64::from(TICKS);
    let mut tempo = None;
    let mut meter = None;
    let mut parts = Vec::new();
    for (number, track) in smf.tracks.iter().enumerate() {
        let mut now = 0u64;
        let mut name = String::new();
        let mut held: Vec<(u8, u8, u64)> = Vec::new();
        let mut channels: BTreeMap<u8, Vec<Note>> = BTreeMap::new();
        for event in track {
            now += u64::from(event.delta.as_int());
            match event.kind {
                TrackEventKind::Meta(MetaMessage::TrackName(text)) if name.is_empty() => {
                    name = String::from_utf8_lossy(text).trim().to_string();
                }
                TrackEventKind::Meta(MetaMessage::Tempo(us)) if us.as_int() > 0 => {
                    tempo.get_or_insert(f64::from(us.as_int()) / 1e6);
                }
                TrackEventKind::Meta(MetaMessage::TimeSignature(top, bottom, _, _)) if top > 0 => {
                    meter.get_or_insert(f64::from(top) * 4.0 / 2f64.powi(bottom.into()));
                }
                TrackEventKind::Midi { channel, message } if channel.as_int() != DRUM_CHANNEL => {
                    let (key, on) = match message {
                        MidiMessage::NoteOn { key, vel } => (key.as_int(), vel.as_int() > 0),
                        MidiMessage::NoteOff { key, .. } => (key.as_int(), false),
                        _ => continue,
                    };
                    let channel = channel.as_int();
                    if on {
                        held.push((channel, key, now));
                    } else if let Some(i) = held.iter().position(|h| (h.0, h.1) == (channel, key)) {
                        let (_, _, start) = held.remove(i);
                        channels.entry(channel).or_default().push(Note {
                            beat: to_beat(start),
                            beats: to_beat(now) - to_beat(start),
                            pitch: key,
                        });
                    }
                }
                _ => {}
            }
        }
        if name.is_empty() {
            name = format!("Track {}", number + 1);
        }
        let several = channels.len() > 1;
        for (channel, mut notes) in channels {
            notes.sort_by(|a, b| a.beat.total_cmp(&b.beat).then(a.pitch.cmp(&b.pitch)));
            let name = if several { format!("{name}, channel {}", channel + 1) } else { name.clone() };
            parts.push(Part { name, notes });
        }
    }
    if parts.is_empty() {
        return Err("this MIDI file has no notes to play".into());
    }
    Ok(File {
        parts,
        beats_per_bar: meter.unwrap_or(4.0),
        seconds_per_beat: tempo.unwrap_or(0.5),
    })
}

/// Writes a score as a MIDI file with the player's notes as its first part.
pub fn save(score: &Score) -> Result<Vec<u8>, Box<dyn Error>> {
    // MIDI writes a bar as a whole number of notes: 3.5 beats is 7/8.
    let (top, bottom) = (2..=6)
        .map(|power| (score.beats_per_bar * 2f64.powi(power - 2), power as u8))
        .find(|(top, _)| top.fract() < 1e-9)
        .ok_or("this time signature is not supported")?;
    let meta = |m| TrackEvent { delta: 0.into(), kind: TrackEventKind::Meta(m) };
    let mut smf = Smf::new(Header::new(Format::Parallel, Timing::Metrical(TICKS.into())));
    smf.tracks.push(vec![
        meta(MetaMessage::Tempo(((score.seconds_per_beat * 1e6).round() as u32).into())),
        meta(MetaMessage::TimeSignature(top as u8, bottom, 24, 8)),
        meta(MetaMessage::EndOfTrack),
    ]);
    let player: Vec<Note> = score.steps.iter().flat_map(|s| s.notes.iter().copied()).collect();
    smf.tracks.push(track("Melody", &player, 0));
    smf.tracks.push(track("Accompaniment", &score.accompaniment, 1));
    let mut bytes = Vec::new();
    smf.write_std(&mut bytes)?;
    Ok(bytes)
}

fn track(name: &'static str, notes: &[Note], channel: u8) -> Track<'static> {
    let tick = |beat: f64| (beat * f64::from(TICKS)).round() as u32;
    let mut events: Vec<(u32, bool, u8)> = notes
        .iter()
        .flat_map(|n| {
            let start = tick(n.beat);
            // Even the shortest note must end after it starts.
            [(start, true, n.pitch), (tick(n.beat + n.beats).max(start + 1), false, n.pitch)]
        })
        .collect();
    events.sort(); // At equal times, note-off (false) comes before note-on.
    let mut last = 0;
    let mut out = vec![TrackEvent { delta: 0.into(), kind: TrackEventKind::Meta(MetaMessage::TrackName(name.as_bytes())) }];
    out.extend(events.into_iter().map(|(at, on, pitch)| {
            let (key, vel) = (pitch.into(), 80.into());
            let message = if on { MidiMessage::NoteOn { key, vel } } else { MidiMessage::NoteOff { key, vel } };
            let delta = (at - std::mem::replace(&mut last, at)).into();
            TrackEvent { delta, kind: TrackEventKind::Midi { channel: channel.into(), message } }
        }));
    out.push(TrackEvent { delta: 0.into(), kind: TrackEventKind::Meta(MetaMessage::EndOfTrack) });
    out
}
