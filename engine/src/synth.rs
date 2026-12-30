//! A minimal synthesizer, so results can be heard without a sound library.

const RATE: u32 = 44_100;

pub struct Tone {
    pub time: f64,
    pub seconds: f64,
    pub pitch: u8,
    pub gain: f64,
    /// Stereo position from 0 (left) to 1 (right).
    pub pan: f64,
    /// Bright, decaying piano-like tone, or a soft sustained one.
    pub struck: bool,
}

/// Renders tones to a 16-bit stereo WAV file.
pub fn wav(tones: &[Tone]) -> Vec<u8> {
    const RELEASE: f64 = 0.15;
    let rate = f64::from(RATE);
    let end = tones.iter().map(|t| t.time + t.seconds + RELEASE).fold(0.0, f64::max) + 0.5;
    let mut mix = vec![[0.0f64; 2]; (end * rate) as usize];
    for tone in tones {
        let hz = 440.0 * 2f64.powf((f64::from(tone.pitch) - 69.0) / 12.0);
        let first = (tone.time * rate) as usize;
        let length = ((tone.seconds + RELEASE) * rate) as usize;
        let (attack, partials): (f64, &[f64]) = if tone.struck {
            (0.004, &[1.0, 0.5, 0.3, 0.15, 0.08])
        } else {
            (0.03, &[1.0, 0.25, 0.1])
        };
        for (i, frame) in mix.iter_mut().skip(first).take(length).enumerate() {
            let t = i as f64 / rate;
            let mut value = 0.0;
            for (k, amplitude) in partials.iter().enumerate() {
                let harmonic = (k + 1) as f64;
                let decay = if tone.struck { (-t * (1.5 + harmonic)).exp() } else { 1.0 };
                value += amplitude * decay * (std::f64::consts::TAU * hz * harmonic * t).sin();
            }
            let release = (1.0 - (t - tone.seconds) / RELEASE).clamp(0.0, 1.0);
            value *= tone.gain * (t / attack).min(1.0) * release;
            frame[0] += value * (1.0 - tone.pan).sqrt();
            frame[1] += value * tone.pan.sqrt();
        }
    }
    let peak = mix.iter().flatten().fold(1e-9f64, |m, v| m.max(v.abs()));

    let size = (mix.len() * 4) as u32;
    let mut out = Vec::with_capacity(size as usize + 44);
    out.extend(b"RIFF");
    out.extend((36 + size).to_le_bytes());
    out.extend(b"WAVEfmt ");
    out.extend(16u32.to_le_bytes());
    out.extend(1u16.to_le_bytes()); // PCM
    out.extend(2u16.to_le_bytes()); // channels
    out.extend(RATE.to_le_bytes());
    out.extend((RATE * 4).to_le_bytes());
    out.extend(4u16.to_le_bytes());
    out.extend(16u16.to_le_bytes());
    out.extend(b"data");
    out.extend(size.to_le_bytes());
    for v in mix.iter().flatten() {
        out.extend(((v / peak * 29_000.0) as i16).to_le_bytes());
    }
    out
}
