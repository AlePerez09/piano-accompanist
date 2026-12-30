/// A note positioned in beats from the start of the piece.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Note {
    pub beat: f64,
    pub beats: f64,
    pub pitch: u8,
}

/// A single-line melody for the player, plus the notes the computer plays.
#[derive(Clone, Debug, PartialEq)]
pub struct Score {
    pub melody: Vec<Note>,
    pub accompaniment: Vec<Note>,
    pub beats_per_bar: f64,
    /// Written tempo, used until the player establishes their own.
    pub seconds_per_beat: f64,
}

impl Score {
    pub fn starts_bar(&self, note: usize) -> bool {
        let r = self.melody[note].beat.rem_euclid(self.beats_per_bar);
        r < 1e-3 || self.beats_per_bar - r < 1e-3
    }

    /// Beethoven's "Ode to Joy" theme (public domain) with a simple left hand.
    pub fn ode_to_joy() -> Score {
        const OPENING: [(u8, f64); 12] = [
            (64, 1.), (64, 1.), (65, 1.), (67, 1.), (67, 1.), (65, 1.),
            (64, 1.), (62, 1.), (60, 1.), (60, 1.), (62, 1.), (64, 1.),
        ];
        const HALF_CLOSE: [(u8, f64); 3] = [(64, 1.5), (62, 0.5), (62, 2.)];
        const FULL_CLOSE: [(u8, f64); 3] = [(62, 1.5), (60, 0.5), (60, 2.)];
        const MIDDLE: [(u8, f64); 17] = [
            (62, 1.), (62, 1.), (64, 1.), (60, 1.),
            (62, 1.), (64, 0.5), (65, 0.5), (64, 1.), (60, 1.),
            (62, 1.), (64, 0.5), (65, 0.5), (64, 1.), (62, 1.),
            (60, 1.), (62, 1.), (55, 2.),
        ];
        let mut melody = Vec::new();
        let mut beat = 0.0;
        for &(pitch, beats) in OPENING
            .iter().chain(&HALF_CLOSE)
            .chain(&OPENING).chain(&FULL_CLOSE)
            .chain(&MIDDLE)
            .chain(&OPENING).chain(&FULL_CLOSE)
        {
            melody.push(Note { beat, beats, pitch });
            beat += beats;
        }

        // Two chords per bar: a bass note, then the chord above it.
        const CHORDS: &[u8] = b"CCCGCCCG CCCGCCGC GCGCGCCG CCCGCCGC";
        let mut accompaniment = Vec::new();
        for (i, c) in CHORDS.iter().filter(|c| **c != b' ').enumerate() {
            let (bass, chord) = match c {
                b'G' => (43, [50, 53, 55]),
                _ => (48, [52, 55, 60]),
            };
            let beat = i as f64 * 2.0;
            accompaniment.push(Note { beat, beats: 1.9, pitch: bass });
            for pitch in chord {
                accompaniment.push(Note { beat: beat + 1.0, beats: 0.8, pitch });
            }
        }
        Score { melody, accompaniment, beats_per_bar: 4.0, seconds_per_beat: 0.5 }
    }
}
