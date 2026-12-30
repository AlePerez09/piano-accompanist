package accompanist.practice;

import java.io.IOException;
import java.io.InputStream;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.stream.IntStream;
import javax.sound.midi.InvalidMidiDataException;
import javax.sound.midi.MetaMessage;
import javax.sound.midi.MidiSystem;
import javax.sound.midi.ShortMessage;
import javax.sound.midi.Track;

/** The part the player performs: the first MIDI track that contains notes. */
public record Melody(List<Note> notes, double beatsPerBar) {
    private static final int TIME_SIGNATURE = 0x58;

    public record Note(double beat, int pitch) {}

    /** The bar a note is in, counting from 1. */
    public int bar(int note) {
        return (int) Math.floor(notes.get(note).beat() / beatsPerBar + 1e-6) + 1;
    }

    /** Whether there are notes to follow, and never two at once. */
    public boolean isPlayable() {
        return notes.size() >= 2 && IntStream.range(1, notes.size())
                .allMatch(i -> notes.get(i).beat() > notes.get(i - 1).beat());
    }

    public static Melody read(InputStream midi) throws IOException {
        try {
            var sequence = MidiSystem.getSequence(midi);
            double ticksPerBeat = sequence.getResolution();
            double beatsPerBar = 4;
            List<Note> melody = List.of();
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
                if (melody.isEmpty()) {
                    melody = notes;
                }
            }
            return new Melody(
                    melody.stream().sorted(Comparator.comparingDouble(Note::beat)).toList(), beatsPerBar);
        } catch (InvalidMidiDataException | RuntimeException e) {
            // The JDK parser throws unchecked exceptions for some damaged files.
            throw new IOException("Not a readable MIDI file", e);
        }
    }
}
