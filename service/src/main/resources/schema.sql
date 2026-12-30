CREATE TABLE IF NOT EXISTS session (
    id        BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    piece     VARCHAR(100) NOT NULL,
    played_at TIMESTAMP WITH TIME ZONE NOT NULL,
    -- Raw key presses, so improvements to the coach also apply to old sessions.
    presses   CLOB NOT NULL
);
-- Which hands were played, such as '0,1' for the first two parts or '0-top' for the
-- top line of the first. Before hands could be switched, always the first part.
ALTER TABLE session ADD COLUMN IF NOT EXISTS hands VARCHAR(500) DEFAULT '0' NOT NULL;
CREATE INDEX IF NOT EXISTS session_by_piece ON session (piece, played_at);

CREATE TABLE IF NOT EXISTS piece (
    id       VARCHAR(100) PRIMARY KEY,
    title    VARCHAR(100) NOT NULL,
    midi     BLOB NOT NULL,
    added_at TIMESTAMP WITH TIME ZONE NOT NULL
);

-- A piece prepared by the engine for one choice of hands. Kept so that saved
-- positions stay right even if a later engine would prepare the piece differently.
CREATE TABLE IF NOT EXISTS take (
    piece VARCHAR(100) NOT NULL,
    hands VARCHAR(500) NOT NULL,
    midi  BLOB NOT NULL,
    PRIMARY KEY (piece, hands)
);
