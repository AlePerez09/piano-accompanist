use accompanist::accompanist::Accompanist;
use accompanist::follower::{Follower, Movement};
use accompanist::score::{Note, Score, Step};

const SPB: f64 = 0.5;

/// Plays the given melody notes at a steady tempo; returns the final position.
fn follow(order: impl IntoIterator<Item = usize>) -> Option<usize> {
    let score = Score::ode_to_joy();
    let mut follower = Follower::new(&score);
    let (mut time, mut position) = (0.0, None);
    for i in order {
        let note = score.steps[i].notes[0];
        position = follower.on_note(note.pitch, time, SPB).position;
        time += note.beats * SPB;
    }
    position
}

#[test]
fn built_in_score_is_sixteen_full_bars() {
    let score = Score::ode_to_joy();
    let last = score.steps.last().unwrap();
    assert_eq!(last.beat + last.beats(), 64.0);
    assert_eq!(score.accompaniment.last().unwrap().beat, 63.0);
}

#[test]
fn follows_a_clean_performance_note_by_note() {
    for end in 0..Score::ode_to_joy().steps.len() {
        assert_eq!(follow(0..=end), Some(end));
    }
}

#[test]
fn recovers_after_skipping_a_bar() {
    assert_eq!(follow((0..8).chain(12..20)), Some(19));
}

#[test]
fn recovers_after_going_back_two_bars() {
    // Notes 30.. are the middle section, which appears only once.
    assert_eq!(follow((0..39).chain(30..37)), Some(36));
}

#[test]
fn wrong_note_keeps_its_place() {
    let score = Score::ode_to_joy();
    let mut follower = Follower::new(&score);
    for i in 0..10 {
        let slip = u8::from(i == 5);
        let update = follower.on_note(score.steps[i].notes[0].pitch + slip, i as f64 * SPB, SPB);
        assert_eq!(update.position, Some(i));
    }
}

#[test]
fn extra_note_does_not_move_the_position() {
    let score = Score::ode_to_joy();
    let mut follower = Follower::new(&score);
    for i in 0..5 {
        follower.on_note(score.steps[i].notes[0].pitch, i as f64 * SPB, SPB);
    }
    let update = follower.on_note(70, 4.3 * SPB, SPB);
    assert_eq!((update.position, update.movement), (Some(4), Movement::Stayed));
    assert_eq!(follower.on_note(score.steps[5].notes[0].pitch, 5.0 * SPB, SPB).position, Some(5));
}

#[test]
fn accompaniment_waits_when_the_player_stops() {
    let score = Score::ode_to_joy();
    let mut accompanist = Accompanist::new(score.clone());
    let mut cues = Vec::new();
    for i in 0..4 {
        accompanist.poll(i as f64 * SPB, &mut cues);
        accompanist.on_note(score.steps[i].notes[0].pitch, i as f64 * SPB);
    }
    accompanist.poll(60.0, &mut cues);
    assert_eq!(cues.last().unwrap().note.beat, score.steps[4].beat);
}

#[test]
fn accompaniment_learns_the_players_tempo() {
    let score = Score::ode_to_joy();
    let mut accompanist = Accompanist::new(score.clone());
    for (i, step) in score.steps.iter().enumerate().take(12) {
        accompanist.on_note(step.notes[0].pitch, i as f64 * 0.7);
    }
    assert!((accompanist.seconds_per_beat() - 0.7).abs() < 0.01);
}

#[test]
fn prefers_the_nearest_of_several_identical_phrases() {
    // Notes 0..12, 15..27 and 47..59 are the same phrase. Restarting the second
    // one from its third bar must not be mistaken for either of the others.
    assert_eq!(follow((0..24).chain(15..22)), Some(21));
}

/// Two hands: a three-note chord on each beat, with a different bass every time.
fn chords() -> Score {
    let steps = (0..32)
        .map(|i| {
            let beat = f64::from(i);
            let root = [60, 65, 67, 62][i as usize % 4];
            let bass = 36 + (i as u8 * 5) % 12;
            let notes = [bass, root, root + 4].map(|pitch| Note { beat, beats: 1.0, pitch });
            Step { beat, notes: notes.to_vec() }
        })
        .collect();
    Score { steps, accompaniment: vec![], beats_per_bar: 4.0, seconds_per_beat: SPB }
}

/// Plays keys at the given times; returns the movement and position after each.
fn play(score: &Score, keys: &[(f64, u8)]) -> Vec<(Movement, Option<usize>)> {
    let mut follower = Follower::new(score);
    keys.iter()
        .map(|&(time, pitch)| {
            let update = follower.on_note(pitch, time, SPB);
            (update.movement, update.position)
        })
        .collect()
}

#[test]
fn chord_notes_are_one_step_in_any_order() {
    let score = chords();
    let moves = play(&score, &[(0.0, 64), (0.02, 36), (0.03, 60), (0.5, 41), (0.51, 69), (0.52, 65)]);
    use Movement::{Advanced, Completed};
    let expected = [(Advanced, 0), (Completed, 0), (Completed, 0), (Advanced, 1), (Completed, 1), (Completed, 1)];
    assert_eq!(moves, expected.map(|(m, p)| (m, Some(p))));
}

#[test]
fn slowly_spread_chord_is_still_one_step() {
    let moves = play(&chords(), &[(0.0, 36), (0.2, 60), (0.4, 64), (0.7, 41)]);
    assert_eq!(moves.iter().map(|m| m.1.unwrap()).collect::<Vec<_>>(), [0, 0, 0, 1]);
}

#[test]
fn missing_and_wrong_chord_notes_keep_the_place() {
    // Step 0 lacks its top note; step 1 has one wrong key; step 2 is complete.
    let keys = [(0.0, 36), (0.01, 60), (0.5, 41), (0.51, 66), (0.52, 69), (1.0, 46), (1.01, 67), (1.02, 71)];
    let moves = play(&chords(), &keys);
    assert_eq!(moves.iter().map(|m| m.1.unwrap()).collect::<Vec<_>>(), [0, 0, 1, 1, 1, 2, 2, 2]);
    assert_eq!(moves[3].0, Movement::Stayed);
}

#[test]
fn repeated_chord_advances_each_time() {
    let mut score = chords();
    for i in 0..4 {
        score.steps[i].notes = score.steps[0].notes.clone();
    }
    // The second time, the bass is missing.
    let keys = [(0.0, 36), (0.01, 60), (0.02, 64), (0.5, 60), (0.51, 64), (1.0, 36), (1.01, 60), (1.02, 64)];
    let steps: Vec<_> = play(&score, &keys).iter().map(|m| m.1.unwrap()).collect();
    assert_eq!(steps, [0, 0, 0, 1, 1, 2, 2, 2]);
}

#[test]
fn repeated_bars_start_again_as_often_as_wanted() {
    let score = Score::ode_to_joy();
    // Bar 3 is notes 8 to 11: C C D E.
    let mut accompanist = Accompanist::repeating(score.clone(), 3, 3).unwrap();
    let mut cues = Vec::new();
    for (i, step) in (8..12).cycle().take(12).enumerate() {
        let time = i as f64 * 0.6;
        accompanist.poll(time, &mut cues);
        let update = accompanist.on_note(score.steps[step].notes[0].pitch, time);
        assert_eq!(update.position, Some(step));
        let expected = if step == 8 { Movement::Jumped } else { Movement::Advanced };
        assert_eq!(update.movement, expected);
    }
    accompanist.poll(100.0, &mut cues);
    assert!(cues.iter().all(|c| (8.0..12.0).contains(&c.note.beat)));
    // The bass note on the first beat sounds each time round.
    assert_eq!(cues.iter().filter(|c| c.note.beat == 8.0).count(), 3);
    // The tempo carries over between repeats.
    assert!((accompanist.seconds_per_beat() - 0.6).abs() < 0.01);
}

#[test]
fn bars_without_notes_cannot_be_repeated() {
    assert!(Accompanist::repeating(Score::ode_to_joy(), 17, 20).is_none());
    assert!(Accompanist::repeating(Score::ode_to_joy(), 5, 4).is_none());
}

#[test]
fn skipping_begins_again_at_the_chosen_bar() {
    let score = Score::ode_to_joy();
    let mut accompanist = Accompanist::new(score.clone());
    let mut cues = Vec::new();
    let mut time = 0.0;
    let mut play = |accompanist: &mut Accompanist, step: usize| {
        time += 0.6;
        accompanist.poll(time, &mut cues);
        let before = cues.len();
        let update = accompanist.on_note(score.steps[step].notes[0].pitch, time);
        accompanist.poll(time + 0.01, &mut cues);
        (update, cues[before..].iter().map(|c| c.note.beat).collect::<Vec<_>>())
    };
    for step in 0..6 {
        play(&mut accompanist, step);
    }
    // Forwards, then backwards. Bars 1, 5 and 13 sound the same, so only being told
    // the bar can separate them.
    for bar in [13, 5, 1] {
        assert!(accompanist.skip_to(bar));
        let beat = (bar - 1) as f64 * 4.0;
        let first = score.steps.iter().position(|s| s.beat == beat).unwrap();
        for step in first..first + 6 {
            let (update, sounded) = play(&mut accompanist, step);
            assert_eq!(update.position, Some(step), "bar {bar}");
            let expected = if step == first { Movement::Jumped } else { Movement::Advanced };
            assert_eq!(update.movement, expected);
            if step == first {
                assert_eq!(sounded, [beat], "only the bass note on the first beat");
            }
        }
        assert!((accompanist.seconds_per_beat() - 0.6).abs() < 0.02, "the tempo carries over");
    }
}

#[test]
fn accompaniment_waits_after_skipping() {
    let score = Score::ode_to_joy();
    let mut accompanist = Accompanist::new(score.clone());
    accompanist.on_note(64, 0.0);
    assert!(accompanist.skip_to(9));
    let mut cues = Vec::new();
    accompanist.poll(30.0, &mut cues);
    assert!(cues.is_empty());
    assert!(!accompanist.skip_to(17), "the piece has 16 bars");
}
