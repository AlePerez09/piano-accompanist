use accompanist::accompanist::Accompanist;
use accompanist::follower::{Follower, Movement};
use accompanist::score::Score;

const SPB: f64 = 0.5;

/// Plays the given melody notes at a steady tempo; returns the final position.
fn follow(order: impl IntoIterator<Item = usize>) -> Option<usize> {
    let score = Score::ode_to_joy();
    let mut follower = Follower::new(&score);
    let (mut time, mut position) = (0.0, None);
    for i in order {
        let note = score.melody[i];
        position = follower.on_note(note.pitch, time, SPB).position;
        time += note.beats * SPB;
    }
    position
}

#[test]
fn built_in_score_is_sixteen_full_bars() {
    let score = Score::ode_to_joy();
    let last = score.melody.last().unwrap();
    assert_eq!(last.beat + last.beats, 64.0);
    assert_eq!(score.accompaniment.last().unwrap().beat, 63.0);
}

#[test]
fn follows_a_clean_performance_note_by_note() {
    for end in 0..Score::ode_to_joy().melody.len() {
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
        let update = follower.on_note(score.melody[i].pitch + slip, i as f64 * SPB, SPB);
        assert_eq!(update.position, Some(i));
    }
}

#[test]
fn extra_note_does_not_move_the_position() {
    let score = Score::ode_to_joy();
    let mut follower = Follower::new(&score);
    for i in 0..5 {
        follower.on_note(score.melody[i].pitch, i as f64 * SPB, SPB);
    }
    let update = follower.on_note(70, 4.3 * SPB, SPB);
    assert_eq!((update.position, update.movement), (Some(4), Movement::Stayed));
    assert_eq!(follower.on_note(score.melody[5].pitch, 5.0 * SPB, SPB).position, Some(5));
}

#[test]
fn accompaniment_waits_when_the_player_stops() {
    let score = Score::ode_to_joy();
    let mut accompanist = Accompanist::new(score.clone());
    let mut cues = Vec::new();
    for i in 0..4 {
        accompanist.poll(i as f64 * SPB, &mut cues);
        accompanist.on_note(score.melody[i].pitch, i as f64 * SPB);
    }
    accompanist.poll(60.0, &mut cues);
    assert_eq!(cues.last().unwrap().note.beat, score.melody[4].beat);
}

#[test]
fn accompaniment_learns_the_players_tempo() {
    let score = Score::ode_to_joy();
    let mut accompanist = Accompanist::new(score.clone());
    for (i, note) in score.melody.iter().enumerate().take(12) {
        accompanist.on_note(note.pitch, i as f64 * 0.7);
    }
    assert!((accompanist.seconds_per_beat() - 0.7).abs() < 0.01);
}

#[test]
fn prefers_the_nearest_of_several_identical_phrases() {
    // Notes 0..12, 15..27 and 47..59 are the same phrase. Restarting the second
    // one from its third bar must not be mistaken for either of the others.
    assert_eq!(follow((0..24).chain(15..22)), Some(21));
}
