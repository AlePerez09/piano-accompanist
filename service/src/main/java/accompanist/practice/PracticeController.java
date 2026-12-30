package accompanist.practice;

import accompanist.practice.Coach.Bar;
import accompanist.practice.Coach.Review;
import accompanist.practice.Pieces.Piece;
import accompanist.practice.Press.Movement;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

@RestController
@RequestMapping("/api/pieces")
public class PracticeController {
    private static final int HISTORY = 20;
    private static final int MAX_PRESSES = 20_000;
    private static final int MAX_TITLE = 100;
    private static final int MAX_MIDI_BYTES = 2_000_000;

    public record Recording(List<Press> presses) {}

    public record SessionSummary(long id, Instant playedAt, int right, int wrong, int missed, int extra,
                                 double accuracy, double drift) {}

    /** @param focus bars to practise next, most urgent first */
    public record Progress(List<SessionSummary> sessions, List<Bar> focus) {}

    private final Pieces pieces;
    private final Sessions sessions;

    PracticeController(Pieces pieces, Sessions sessions) {
        this.pieces = pieces;
        this.sessions = sessions;
    }

    @GetMapping
    List<Piece> list() {
        return pieces.all();
    }

    /** Expects a file prepared by the engine, with the melody as its first part. */
    @PostMapping(consumes = "audio/midi")
    @ResponseStatus(HttpStatus.CREATED)
    Piece add(@RequestParam String title, @RequestBody byte[] midi) {
        title = title.strip();
        if (title.isEmpty() || title.length() > MAX_TITLE) {
            throw invalid("A title needs between 1 and " + MAX_TITLE + " characters");
        }
        if (midi.length > MAX_MIDI_BYTES) {
            throw invalid("The file is larger than 2 MB");
        }
        try {
            if (!Melody.read(new ByteArrayInputStream(midi)).isPlayable()) {
                throw invalid("The melody must be at least two notes, played one at a time");
            }
        } catch (IOException e) {
            throw invalid("This is not a readable MIDI file");
        }
        return pieces.add(title, midi);
    }

    @DeleteMapping("/{id}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void remove(@PathVariable String id) {
        if (!pieces.remove(id)) {
            throw notFound(id);
        }
    }

    @GetMapping(value = "/{id}/score.mid", produces = "audio/midi")
    byte[] score(@PathVariable String id) {
        return pieces.midi(id).orElseThrow(() -> notFound(id));
    }

    @GetMapping("/{id}/progress")
    Progress progress(@PathVariable String id) {
        var melody = melody(id);
        var recent = sessions.recent(id, HISTORY);
        List<Review> reviews = recent.stream().map(s -> Coach.review(melody, s.presses())).toList();
        var summaries = new ArrayList<SessionSummary>();
        for (int i = 0; i < recent.size(); i++) {
            var r = reviews.get(i);
            summaries.add(new SessionSummary(recent.get(i).id(), recent.get(i).playedAt(),
                    r.right(), r.wrong(), r.missed(), r.extra(), r.accuracy(), r.drift()));
        }
        return new Progress(summaries, Coach.focus(reviews));
    }

    @PostMapping("/{id}/sessions")
    @ResponseStatus(HttpStatus.CREATED)
    Progress save(@PathVariable String id, @RequestBody Recording recording) {
        check(melody(id), recording.presses());
        sessions.save(id, Instant.now(), recording.presses());
        return progress(id);
    }

    private Melody melody(String id) {
        return pieces.melody(id).orElseThrow(() -> notFound(id));
    }

    private static ResponseStatusException notFound(String id) {
        return new ResponseStatusException(HttpStatus.NOT_FOUND, "There is no piece " + id);
    }

    private static void check(Melody melody, List<Press> presses) {
        if (presses == null || presses.isEmpty() || presses.size() > MAX_PRESSES) {
            throw invalid("A session needs between 1 and " + MAX_PRESSES + " key presses");
        }
        double last = 0;
        for (var press : presses) {
            if (press == null || press.movement() == null) {
                throw invalid("Every key press needs a movement");
            }
            if (!(press.time() >= last && Double.isFinite(press.time()))) {
                throw invalid("Key presses must be in time order");
            }
            int lowest = press.movement() == Movement.STAYED ? -1 : 0;
            if (press.position() < lowest || press.position() >= melody.notes().size()) {
                throw invalid("Position " + press.position() + " is outside the piece");
            }
            last = press.time();
        }
    }

    private static ResponseStatusException invalid(String reason) {
        return new ResponseStatusException(HttpStatus.BAD_REQUEST, reason);
    }
}
