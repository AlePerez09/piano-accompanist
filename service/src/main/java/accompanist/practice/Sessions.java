package accompanist.practice;

import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.List;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;
import tools.jackson.core.type.TypeReference;
import tools.jackson.databind.json.JsonMapper;

@Repository
public class Sessions {
    public record Session(long id, Instant playedAt, List<Press> presses) {}

    private final JdbcClient db;
    private final JsonMapper json;

    Sessions(JdbcClient db, JsonMapper json) {
        this.db = db;
        this.json = json;
    }

    public void save(String piece, String hands, Instant playedAt, List<Press> presses) {
        db.sql("INSERT INTO session (piece, hands, played_at, presses) VALUES (?, ?, ?, ?)")
                .params(piece, hands, playedAt.atOffset(ZoneOffset.UTC), json.writeValueAsString(presses))
                .update();
    }

    /** Sessions of this piece with these hands, most recent first. */
    public List<Session> recent(String piece, String hands, int limit) {
        return db.sql("""
                        SELECT id, played_at, presses FROM session WHERE piece = ? AND hands = ?
                        ORDER BY played_at DESC, id DESC LIMIT ?""")
                .params(piece, hands, limit)
                .query((row, n) -> new Session(
                        row.getLong("id"),
                        row.getObject("played_at", OffsetDateTime.class).toInstant(),
                        json.readValue(row.getString("presses"), new TypeReference<List<Press>>() {})))
                .list();
    }
}
