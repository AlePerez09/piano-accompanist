package accompanist.practice;

import java.io.IOException;
import java.io.InputStream;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.TreeMap;
import javax.sound.midi.InvalidMidiDataException;
import javax.sound.midi.MetaMessage;
import javax.sound.midi.MidiSystem;
import javax.sound.midi.ShortMessage;
import javax.sound.midi.Track;

/** What the player performs, as steps: single notes, or chords struck together. */
public record PlayerPart(List<Step> steps, double beatsPerBar) {
    private static final int TIME_SIGNATURE = 0x58;

    public record Note(double beat, int pitch) {}

    public record Step(double beat, Set<Integer> pitches) {}

    /** Groups notes that share a beat. The engine has already lined up each chord. */
    public static PlayerPart of(List<Note> notes, double beatsPerBar) {
        var byBeat = new TreeMap<Double, Set<Integer>>();
        for (var note : notes) {
            byBeat.computeIfAbsent(note.beat(), b -> new HashSet<>()).add(note.pitch());
        }
        var steps = byBeat.entrySet().stream().map(e -> new Step(e.getKey(), e.getValue())).toList();
        return new PlayerPart(steps, beatsPerBar);
    }

    /** The bar a step is in, counting from 1. */
    public int bar(int step) {
        return (int) Math.floor(steps.get(step).beat() / beatsPerBar + 1e-6) + 1;
    }

    /** Reads the first MIDI track that contains notes. */
    public static PlayerPart read(InputStream midi) throws IOException {
        try {
            var sequence = MidiSystem.getSequence(midi);
            double ticksPerBeat = sequence.getResolution();
            double beatsPerBar = 4;
            List<Note> part = List.of();
            for (Track track : sequence.getTracks()) {
                var notes = new ArrayList<Note>();
                for (int i = 0; i < track.size(); i++) {
                    var event = track.get(i);
                    if (event.getMessage() instanceof MetaMessage meta && meta.getType() == TIME_SIGNATURE) {
                        beatsPerBar = meta.getData()[0] * 4.0 / (1 << meta.getData()[1]);
                    } else if (event.getMessage() instanceof ShortMessage message
                            && message.getCommand() == ShortMessage.NOTE_ON
                            && message.getData2() > 0) {
                        notes.add(new Note(event.getTick() / ticksPerBeat, message.getData1()));
                    }
                }
                if (part.isEmpty()) {
                    part = notes;
                }
            }
            return of(part, beatsPerBar);
        } catch (InvalidMidiDataException | RuntimeException e) {
            // The JDK parser throws unchecked exceptions for some damaged files.
            throw new IOException("Not a readable MIDI file", e);
        }
    }
}
