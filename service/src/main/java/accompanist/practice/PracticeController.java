package accompanist.practice;

import accompanist.practice.Coach.Bar;
import accompanist.practice.Coach.Review;
import accompanist.practice.Pieces.Piece;
import accompanist.practice.Press.Movement;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Set;
import java.util.regex.Pattern;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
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
    /** A MIDI file starts with one of these. RIFF is a wrapper some old programs add. */
    private static final Set<String> MIDI_STARTS = Set.of("MThd", "RIFF");
    /** The numbers of the parts the player takes, and whether only their top line. */
    private static final Pattern HANDS = Pattern.compile("\\d{1,3}(,\\d{1,3})*(-top)?");
    private static final int MAX_HANDS = 500;

    public record Recording(List<Press> presses) {}

    public record SessionSummary(long id, Instant playedAt, int right, int wrong, int missed, int extra,
                                 double accuracy, double drift, int firstBar, int lastBar) {}

    /**
     * @param focus bars to practise next, most urgent first
     * @param bars  every bar played in recent sessions
     */
    public record Progress(List<SessionSummary> sessions, List<Bar> focus, List<Bar> bars) {}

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

    /** Expects any MIDI file. The engine, in the page, has already read it. */
    @PostMapping(consumes = "audio/midi")
    @ResponseStatus(HttpStatus.CREATED)
    Piece add(@RequestParam String title, @RequestBody byte[] midi) {
        title = checkTitle(title);
        checkSize(midi);
        if (midi.length < 4 || !MIDI_STARTS.contains(new String(midi, 0, 4, StandardCharsets.ISO_8859_1))) {
            throw invalid("This is not a MIDI file");
        }
        return pieces.add(title, midi);
    }

    /**
     * Stores the piece as the engine prepared it for these hands, with the player's notes as its
     * first part, unless that was done before. Returns the stored one, which is the one to play.
     */
    @PutMapping(value = "/{id}/takes/{hands}", consumes = "audio/midi", produces = "audio/midi")
    byte[] keepTake(@PathVariable String id, @PathVariable String hands, @RequestBody byte[] midi) {
        source(id);
        if (hands.length() > MAX_HANDS || !HANDS.matcher(hands).matches()) {
            throw invalid("The choice of hands is not valid");
        }
        checkSize(midi);
        try {
            if (PlayerPart.read(new ByteArrayInputStream(midi)).steps().size() < 2) {
                throw invalid("The part you play needs at least two notes, one after the other");
            }
        } catch (IOException e) {
            throw invalid("This is not a readable MIDI file");
        }
        return pieces.keepTake(id, hands, midi);
    }

    @PatchMapping("/{id}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void rename(@PathVariable String id, @RequestParam String title) {
        if (!pieces.rename(id, checkTitle(title))) {
            throw notFound(id);
        }
    }

    @DeleteMapping("/{id}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void remove(@PathVariable String id) {
        if (!pieces.remove(id)) {
            throw notFound(id);
        }
    }

    @GetMapping(value = "/{id}/source.mid", produces = "audio/midi")
    byte[] source(@PathVariable String id) {
        return pieces.source(id).orElseThrow(() -> notFound(id));
    }

    @GetMapping("/{id}/takes/{hands}/progress")
    Progress progress(@PathVariable String id, @PathVariable String hands) {
        var part = part(id, hands);
        var recent = sessions.recent(id, hands, HISTORY);
        List<Review> reviews = recent.stream().map(s -> Coach.review(part, s.presses())).toList();
        var summaries = new ArrayList<SessionSummary>();
        for (int i = 0; i < recent.size(); i++) {
            var r = reviews.get(i);
            summaries.add(new SessionSummary(recent.get(i).id(), recent.get(i).playedAt(),
                    r.right(), r.wrong(), r.missed(), r.extra(), r.accuracy(), r.drift(),
                    r.firstBar(), r.lastBar()));
        }
        return new Progress(summaries, Coach.focus(reviews), Coach.bars(reviews));
    }

    @PostMapping("/{id}/takes/{hands}/sessions")
    @ResponseStatus(HttpStatus.CREATED)
    Progress save(@PathVariable String id, @PathVariable String hands, @RequestBody Recording recording) {
        check(part(id, hands), recording.presses());
        sessions.save(id, hands, Instant.now(), recording.presses());
        return progress(id, hands);
    }

    private PlayerPart part(String id, String hands) {
        return pieces.part(id, hands).orElseThrow(() -> notFound(id));
    }

    private static String checkTitle(String title) {
        title = title.strip();
        if (title.isEmpty() || title.length() > MAX_TITLE) {
            throw invalid("A title needs between 1 and " + MAX_TITLE + " characters");
        }
        return title;
    }

    private static void checkSize(byte[] midi) {
        if (midi.length > MAX_MIDI_BYTES) {
            throw invalid("The file is larger than 2 MB");
        }
    }

    private static ResponseStatusException notFound(String id) {
        return new ResponseStatusException(HttpStatus.NOT_FOUND, "There is no piece " + id);
    }

    private static void check(PlayerPart part, List<Press> presses) {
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
            if (press.position() < lowest || press.position() >= part.steps().size()) {
                throw invalid("Position " + press.position() + " is outside the piece");
            }
            last = press.time();
        }
    }

    private static ResponseStatusException invalid(String reason) {
        return new ResponseStatusException(HttpStatus.BAD_REQUEST, reason);
    }
}
