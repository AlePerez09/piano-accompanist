use accompanist::evaluate::{percentile, run, Report};
use accompanist::score::Score;
use accompanist::simulator::{perform, SCENARIOS};
use accompanist::synth::{wav, Tone};
use accompanist::midi;
use std::error::Error;

const USAGE: &str = "\
Usage:
  accompanist evaluate [score.mid [part]]           measure 200 performances per scenario
  accompanist demo <out.wav> [scenario-number]      hear one (default 8, everything at once)
  accompanist export <out.mid>                      save the built-in score";

const RUNS: u64 = 200;

fn main() -> Result<(), Box<dyn Error>> {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let args: Vec<&str> = args.iter().map(String::as_str).collect();
    match args.as_slice() {
        ["evaluate"] => evaluate(&Score::ode_to_joy())?,
        ["evaluate", path] => evaluate(&midi::load(&std::fs::read(path)?, 0)?)?,
        ["evaluate", path, track] => evaluate(&midi::load(&std::fs::read(path)?, track.parse()?)?)?,
        ["demo", path] => demo(path, 8)?,
        ["demo", path, scenario] => demo(path, scenario.parse()?)?,
        ["export", path] => std::fs::write(path, midi::save(&Score::ode_to_joy())?)?,
        _ => return Err(USAGE.into()),
    }
    Ok(())
}

const TOO_SHORT: &str = "the melody must cover at least 8 bars";

fn evaluate(score: &Score) -> Result<(), Box<dyn Error>> {
    println!(
        "{:<21}{:>9}{:>12}{:>10}{:>9}{:>15}",
        "scenario", "tracked", "sync median", "sync p95", "silent", "fixed median"
    );
    let mut compute = Vec::new();
    for (name, style) in &SCENARIOS {
        let mut r = Report::default();
        for seed in 0..RUNS {
            run(score, &perform(score, style, seed).ok_or(TOO_SHORT)?, &mut r);
        }
        let shared = r.sync_errors.len() + r.unaccompanied;
        println!(
            "{:<21}{:>8.1}%{:>9.0} ms{:>7.0} ms{:>8.1}%{:>12.0} ms",
            name,
            100.0 * r.tracked as f64 / r.notes as f64,
            1e3 * percentile(&r.sync_errors, 0.5),
            1e3 * percentile(&r.sync_errors, 0.95),
            100.0 * r.unaccompanied as f64 / shared as f64,
            1e3 * percentile(&r.fixed_errors, 0.5),
        );
        compute.extend(r.compute_us);
    }
    println!(
        "\ncompute per key press: median {:.1} us, p99 {:.1} us ({} notes in score)",
        percentile(&compute, 0.5),
        percentile(&compute, 0.99),
        score.melody.len()
    );
    Ok(())
}

fn demo(path: &str, scenario: usize) -> Result<(), Box<dyn Error>> {
    let (name, style) = scenario
        .checked_sub(1)
        .and_then(|i| SCENARIOS.get(i))
        .ok_or("scenario must be from 1 to 8")?;
    let score = Score::ode_to_joy();
    let performance = perform(&score, style, 7).ok_or(TOO_SHORT)?;
    let cues = run(&score, &performance, &mut Report::default());
    let player = performance.iter().map(|p| Tone {
        time: p.time, seconds: p.seconds, pitch: p.pitch + 12, gain: 1.0, pan: 0.65, struck: true,
    });
    let computer = cues.iter().map(|c| Tone {
        time: c.time, seconds: c.seconds, pitch: c.note.pitch, gain: 0.4, pan: 0.3, struck: false,
    });
    std::fs::write(path, wav(&player.chain(computer).collect::<Vec<_>>()))?;
    println!("{name}: wrote {path}");
    Ok(())
}
