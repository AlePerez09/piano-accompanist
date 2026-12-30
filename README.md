# Live piano accompanist

You play a melody; the computer plays the accompaniment and follows you when you
speed up, slow down, make mistakes, or skip and repeat bars.

**Status:** works in the browser with a computer keyboard, a touchscreen or a
simulated player. MIDI input has only been tested with a fake device, and nothing
has been tested with a real pianist yet.

There are two versions, built from the same code:

| | Online | On your computer |
|---|---|---|
| Good for | Phones, and sharing a link | Keeping your history in a database |
| Pieces and history | Stay in your browser | Stored by the Java service |
| Needs | Chrome on Android, Chrome or Edge on a computer | Java 17 or later |

## Publish the online version

1. On GitHub, open **Settings > Pages** and set **Source** to **GitHub Actions**.
2. Push to `main`, or run **Test and publish** from the **Actions** tab.

The site appears at `https://YOUR-USERNAME.github.io/YOUR-REPO/`.

## Run it on your computer

To build, you need Java 17 or later, Maven, and Rust with the WebAssembly target
(`rustup target add wasm32-unknown-unknown`).

```bash
./build.sh
java -jar service/target/accompanist.jar
```

Then open <http://localhost:8080>. Your pieces and practice history are saved in
`data/`, inside the folder you start it from.

**Add a MIDI file** loads your own music. You pick a part and play its top line; the
computer plays everything else, including the rest of that part's chords. Drums are
left out, and only the first time signature is used for bar numbers.

To measure the engine or hear it without the app:

```bash
cd engine
cargo run --release -- evaluate
cargo run --release -- demo ../out/demo.wav
```

## How it works

```
key press -> Rust engine (WebAssembly, in the browser) -> sound
                    |
                    +-- finished session --> Java coach --> bars to practise
```

The engine runs in the browser because every network trip would delay the
accompaniment. Reviewing a session can wait, so on your computer the Java coach runs
in a Spring Boot service. The online version has no server: [TeaVM](https://teavm.org)
compiles the same Java coach to JavaScript, so there is only one copy of its rules.

- **Follower** (`engine/src/follower.rs`): a hidden Markov model holds a
  probability for every score position and updates all of them on each key press,
  in time proportional to the length of the score. It weighs pitch, timing, and how
  people move through music: usually to the next note, sometimes to a nearby barline.
- **Accompanist** (`engine/src/accompanist.rs`): learns the player's tempo,
  predicts when the next beat will land, and waits if the player stops.
- **Coach** (`service/.../Coach.java`): finds wrong, missed and extra notes and
  uneven tempo, then suggests bars to practise.

## Results

200 simulated performances per scenario of a 16-bar "Ode to Joy". Sync is the gap
between the player and the accompaniment on shared beats, including an assumed
10 ms sound delay. *Silent* is the share of those beats with no accompaniment
within 300 ms; these are excluded from the sync figures. *Fixed* is a backing
track at the written tempo that ignores the player.

```
scenario               tracked sync median  sync p95   silent   fixed median
steady                  100.0%       10 ms     33 ms     0.0%         629 ms
expressive rubato       100.0%       10 ms     85 ms     0.0%         651 ms
speeding up 40%         100.0%       10 ms     26 ms     0.0%        1082 ms
stops for 2 seconds     100.0%       10 ms     32 ms     1.6%         713 ms
15% mistakes             97.3%       10 ms     48 ms     3.9%         632 ms
skips a bar              95.0%       10 ms     35 ms     4.9%        1346 ms
repeats two bars         97.1%       10 ms     31 ms     2.7%         810 ms
everything at once       90.6%       10 ms     82 ms    10.8%        1312 ms

compute per key press: median 3.2 us, p99 6.1 us (62 notes in score)
```

On real piano files (not included here), using the top line of the first part:

| Piece | Steady | 15% mistakes | Everything at once |
|---|---|---|---|
| Bach, Prelude in C minor, BWV 847 | 100% | 98.1% | 96.9% |
| Debussy, Clair de lune | 100% | 98.5% | 98.0% |
| Debussy, Children's Corner no. 1 | 100% | 98.9% | 97.8% |

These score higher than "Ode to Joy" because each skip or repeat costs a few notes,
and longer pieces spread that cost over more notes.

The simulator shares some assumptions with the follower, and the engine was tuned
on these scenarios, so expect lower numbers with real players.

## Next

1. Test with real pianists and a real MIDI piano
2. Following chords and two-handed parts, not just the top line
3. Microphone input
