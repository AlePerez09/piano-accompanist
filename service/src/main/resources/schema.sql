CREATE TABLE IF NOT EXISTS session (
    id        BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    piece     VARCHAR(100) NOT NULL,
    played_at TIMESTAMP WITH TIME ZONE NOT NULL,
    -- Raw key presses, so improvements to the coach also apply to old sessions.
    presses   CLOB NOT NULL
);
CREATE INDEX IF NOT EXISTS session_by_piece ON session (piece, played_at);

CREATE TABLE IF NOT EXISTS piece (
    id       VARCHAR(100) PRIMARY KEY,
    title    VARCHAR(100) NOT NULL,
    midi     BLOB NOT NULL,
    added_at TIMESTAMP WITH TIME ZONE NOT NULL
);
