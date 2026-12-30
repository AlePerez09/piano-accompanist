package accompanist.practice;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.core.io.ClassPathResource;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;
import org.springframework.transaction.annotation.Transactional;

/** The piece that comes with the app, and those the player has added. */
@Repository
public class Pieces {
    /** @param builtIn whether the piece comes with the app and so cannot be removed */
    public record Piece(String id, String title, boolean builtIn) {}

    private static final Piece INCLUDED = new Piece("ode-to-joy", "Ode to Joy, Beethoven", true);

    private final JdbcClient db;
    private final byte[] includedMidi;

    Pieces(JdbcClient db) throws IOException {
        this.db = db;
        this.includedMidi = new ClassPathResource("pieces/ode-to-joy.mid").getContentAsByteArray();
    }

    /** The included piece, then added ones by title. */
    public List<Piece> all() {
        var pieces = new ArrayList<Piece>();
        pieces.add(INCLUDED);
        pieces.addAll(db.sql("SELECT id, title FROM piece ORDER BY LOWER(title), added_at")
                .query((row, n) -> new Piece(row.getString("id"), row.getString("title"), false))
                .list());
        return pieces;
    }

    /** The whole piece, before any hands were chosen. */
    public Optional<byte[]> source(String id) {
        if (id.equals(INCLUDED.id())) {
            return Optional.of(includedMidi);
        }
        return db.sql("SELECT midi FROM piece WHERE id = ?")
                .param(id)
                .query((row, n) -> row.getBytes("midi"))
                .optional();
    }

    /** The piece prepared for these hands, with the player's notes as its first part. */
    public Optional<byte[]> take(String id, String hands) {
        return db.sql("SELECT midi FROM take WHERE piece = ? AND hands = ?")
                .params(id, hands)
                .query((row, n) -> row.getBytes("midi"))
                .optional();
    }

    /** Stores a take unless there already is one, and returns the one that is stored. */
    public byte[] keepTake(String id, String hands, byte[] midi) {
        return take(id, hands).orElseGet(() -> {
            try {
                db.sql("INSERT INTO take (piece, hands, midi) VALUES (?, ?, ?)").params(id, hands, midi).update();
                return midi;
            } catch (DuplicateKeyException e) {
                return take(id, hands).orElseThrow(); // Another tab stored it a moment ago.
            }
        });
    }

    public Optional<PlayerPart> part(String id, String hands) {
        return take(id, hands).map(midi -> {
            try {
                return PlayerPart.read(new ByteArrayInputStream(midi));
            } catch (IOException e) {
                throw new IllegalStateException("Piece " + id + " was stored but cannot be read", e);
            }
        });
    }

    public Piece add(String title, byte[] midi) {
        var piece = new Piece(UUID.randomUUID().toString(), title, false);
        db.sql("INSERT INTO piece (id, title, midi, added_at) VALUES (?, ?, ?, ?)")
                .params(piece.id(), title, midi, OffsetDateTime.now())
                .update();
        return piece;
    }

    /** Renames an added piece. Returns false if there is no such piece. */
    public boolean rename(String id, String title) {
        return db.sql("UPDATE piece SET title = ? WHERE id = ?").params(title, id).update() > 0;
    }

    /** Removes an added piece and its practice history. Returns false if there is no such piece. */
    @Transactional
    public boolean remove(String id) {
        if (db.sql("DELETE FROM piece WHERE id = ?").param(id).update() == 0) {
            return false;
        }
        db.sql("DELETE FROM take WHERE piece = ?").param(id).update();
        db.sql("DELETE FROM session WHERE piece = ?").param(id).update();
        return true;
    }
}
