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

## What you can do

- **Play your own music.** Add a MIDI file and tick the parts you will play: one hand,
  or both. Play every note, or just the top line. The computer plays the rest.
- **Switch hands.** Change what you play at any time, for example the right hand, then
  the left, then both. Each choice keeps its own history.
- **Repeat some bars.** Choose them yourself, or tap a bar in your results. The stronger
  its color, the more mistakes you made there.
- **Skip around.** Drag the slider under the score, or type a bar number, before or while
  you play. The computer waits for you there, and skipped bars are not mistakes.
- **Share with a teacher.** The online version makes a link to a read-only report. The
  report is inside the link itself, so nothing is stored on a server.
- **Rename your pieces.** Their practice history stays with them.
- **Make it yours.** The Settings tab has separate volumes for the accompaniment and your
  notes, light and dark looks, a color slider, and a way to practice without hints.

Drums are left out, and only the first time signature is used for bar numbers.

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
  probability for every step of the score, where a step is a note or a chord. Each key
  press updates them all, in time proportional to the length of the score. It remembers
  which notes of a chord have been heard, so they can arrive in any order. It weighs pitch, timing, and how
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
15% mistakes             96.9%       10 ms     48 ms     4.3%         632 ms
skips a bar              95.3%       10 ms     35 ms     4.7%        1346 ms
repeats two bars         97.1%       10 ms     30 ms     2.7%         810 ms
everything at once       90.5%       10 ms     83 ms    10.9%        1312 ms

compute per key press: median 4.4 us, p99 7.9 us (62 steps in score, 200 runs)
```

On complete piano pieces (files not included here), playing every note with both hands:

| Piece | Steps | Steady | 15% mistakes | Everything at once |
|---|---|---|---|---|
| Debussy, Clair de lune | 794 | 100% | 98.3% | 98.8% |
| Debussy, Children's Corner no. 1 | 1034 | 100% | 98.5% | 98.2% |
| Joplin, The Entertainer | 975 | 100% | 96.3% | 96.7% |

Each key press took a median of 0.05 to 0.06 ms to process on a cloud machine. Long
pieces score higher than "Ode to Joy" because each skip or repeat costs only a few
notes. They use 20 to 25 performances per scenario instead of 200.

The simulator shares some assumptions with the follower, and the engine was tuned
on these scenarios, so expect lower numbers with real players.

## Next

1. Test with real pianists and a real MIDI piano
2. Microphone input

## Fonts

Bodoni Moda and Figtree, both under the SIL Open Font License. See
`service/src/main/resources/static/fonts/LICENSE.txt`.
