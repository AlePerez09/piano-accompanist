use accompanist::midi::{load, parts, save, Take::{EveryNote, TopLine}};
use accompanist::score::{Note, Score};
use accompanist::simulator::{perform, SCENARIOS};
use midly::num::{u15, u28, u4};
use midly::{Format, Header, MetaMessage, MidiMessage, Smf, Timing, TrackEvent, TrackEventKind};

/// (channel, start tick, end tick, pitch), at 100 ticks per beat.
type Event = (u8, u32, u32, u8);

fn file(tracks: &[&[Event]]) -> Vec<u8> {
    let mut smf = Smf::new(Header::new(Format::Parallel, Timing::Metrical(u15::new(100))));
    for (number, notes) in tracks.iter().enumerate() {
        let mut edges: Vec<(u32, bool, u8, u8)> = notes
            .iter()
            .flat_map(|&(c, start, end, p)| [(start, true, c, p), (end, false, c, p)])
            .collect();
        edges.sort();
        let mut now = 0;
        let mut track = Vec::new();
        if number == 0 {
            let name = TrackEventKind::Meta(MetaMessage::TrackName(b"Right hand"));
            track.push(TrackEvent { delta: u28::new(0), kind: name });
        }
        for (tick, on, channel, pitch) in edges {
            let (key, vel) = (pitch.into(), 80.into());
            let message = if on { MidiMessage::NoteOn { key, vel } } else { MidiMessage::NoteOff { key, vel } };
            let kind = TrackEventKind::Midi { channel: u4::new(channel), message };
            track.push(TrackEvent { delta: u28::new(tick - now), kind });
            now = tick;
        }
        track.push(TrackEvent { delta: u28::new(0), kind: TrackEventKind::Meta(MetaMessage::EndOfTrack) });
        smf.tracks.push(track);
    }
    let mut bytes = Vec::new();
    smf.write_std(&mut bytes).unwrap();
    bytes
}

fn pitches(notes: &[Note]) -> Vec<u8> {
    notes.iter().map(|n| n.pitch).collect()
}

/// The pitches of each step.
fn chords(score: &Score) -> Vec<Vec<u8>> {
    score.steps.iter().map(|s| pitches(&s.notes)).collect()
}

#[test]
fn saving_and_loading_preserves_the_score() {
    let score = Score::ode_to_joy();
    let loaded = load(&save(&score).unwrap(), &[0], EveryNote).unwrap();
    assert_eq!(loaded.steps, score.steps);
    assert_eq!(loaded.accompaniment.len(), score.accompaniment.len());
    assert_eq!((loaded.beats_per_bar, loaded.seconds_per_beat), (4.0, 0.5));
}

#[test]
fn time_signatures_survive_saving() {
    for beats_per_bar in [2.0, 3.0, 3.5, 4.5, 1.25, 5.0] {
        let score = Score { beats_per_bar, ..Score::ode_to_joy() };
        assert_eq!(load(&save(&score).unwrap(), &[0], EveryNote).unwrap().beats_per_bar, beats_per_bar);
    }
}

#[test]
fn player_gets_the_top_of_each_chord() {
    // The second chord is rolled: its top note comes slightly late.
    let bytes = file(&[&[(0, 0, 90, 60), (0, 0, 90, 64), (0, 100, 190, 62), (0, 104, 190, 65)]]);
    let score = load(&bytes, &[0], TopLine).unwrap();
    assert_eq!(chords(&score), [[64], [65]]);
    assert_eq!(score.steps[1].beat, 1.0);
    assert_eq!(pitches(&score.accompaniment), [60, 62]);
}

#[test]
fn left_hand_under_a_held_note_is_accompaniment() {
    let bytes = file(&[&[(0, 0, 200, 72), (0, 0, 90, 48), (0, 100, 190, 55), (0, 200, 300, 71)]]);
    let score = load(&bytes, &[0], TopLine).unwrap();
    assert_eq!(chords(&score), [[72], [71]]);
    assert_eq!(pitches(&score.accompaniment), [48, 55]);
}

#[test]
fn legato_overlap_does_not_lose_melody_notes() {
    let bytes = file(&[&[(0, 0, 110, 67), (0, 100, 210, 65), (0, 200, 300, 64)]]);
    assert_eq!(chords(&load(&bytes, &[0], TopLine).unwrap()), [[67], [65], [64]]);
}

#[test]
fn parts_are_split_by_channel_without_drums() {
    let bytes = file(&[&[(0, 0, 90, 72), (1, 0, 90, 48), (9, 0, 90, 36)], &[(2, 0, 90, 60)]]);
    let names: Vec<String> = parts(&bytes).unwrap().into_iter().map(|p| p.name).collect();
    assert_eq!(names, ["Right hand, channel 1", "Right hand, channel 2", "Track 2"]);
    let score = load(&bytes, &[2], TopLine).unwrap();
    assert_eq!(chords(&score), [[60]]);
    assert_eq!(pitches(&score.accompaniment), [72, 48]);
}

#[test]
fn very_short_notes_survive_saving() {
    let mut score = Score::ode_to_joy();
    score.steps[3].notes[0].beats = 0.0;
    let loaded = load(&save(&score).unwrap(), &[0], EveryNote).unwrap();
    assert_eq!(loaded.steps.len(), score.steps.len());
}

#[test]
fn unusable_files_are_explained() {
    assert!(parts(b"not midi").err().unwrap().to_string().contains("not a readable MIDI file"));
    assert!(parts(&file(&[&[(9, 0, 90, 36)]])).err().unwrap().to_string().contains("no notes"));
    assert!(load(&file(&[&[(0, 0, 90, 60)]]), &[5], TopLine).is_err());
}

#[test]
fn simulated_players_observe_rests_and_need_enough_bars() {
    // One quarter note per bar, then three beats of rest.
    let notes: Vec<Event> = (0..10).map(|i| (0, i * 400, i * 400 + 90, 60 + i as u8)).collect();
    let score = load(&file(&[&notes]), &[0], TopLine).unwrap();
    let played = perform(&score, &SCENARIOS[0].1, 1).unwrap();
    let expected = 9.0 * 4.0 * score.seconds_per_beat;
    let actual = played.last().unwrap().time - played[0].time;
    assert!((actual / expected - 1.0).abs() < 0.2, "{actual} against {expected}");

    let short = load(&file(&[&notes[..3]]), &[0], TopLine).unwrap();
    assert!(perform(&short, &SCENARIOS[0].1, 1).is_none());
}

#[test]
fn both_hands_become_shared_steps() {
    let right: &[Event] = &[(0, 0, 90, 60), (0, 0, 90, 64), (0, 100, 190, 65)];
    // The left hand comes slightly late, doubles a key, and has a note of its own.
    let left: &[Event] = &[(1, 3, 90, 48), (1, 3, 95, 60), (1, 50, 90, 52)];
    let other: &[Event] = &[(2, 0, 90, 30)];
    let score = load(&file(&[right, left, other]), &[0, 1], EveryNote).unwrap();
    assert_eq!(chords(&score), [vec![48, 60, 64], vec![52], vec![65]]);
    assert_eq!(pitches(&score.accompaniment), [30]);
    let again = load(&save(&score).unwrap(), &[0], EveryNote).unwrap();
    assert_eq!(again.steps, score.steps);
}
