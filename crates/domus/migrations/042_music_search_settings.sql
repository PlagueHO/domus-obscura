CREATE TABLE music_search_settings (
    version INTEGER PRIMARY KEY,
    enabled INTEGER NOT NULL CHECK (enabled IN (0, 1)),
    created_at INTEGER NOT NULL DEFAULT (unixepoch())
);
INSERT INTO music_search_settings(version, enabled) VALUES (1, 1);
CREATE TRIGGER immutable_music_search_settings BEFORE UPDATE ON music_search_settings
BEGIN
    SELECT RAISE(ABORT, 'saved music search settings are immutable');
END;
CREATE TRIGGER retained_music_search_settings BEFORE DELETE ON music_search_settings
BEGIN
    SELECT RAISE(ABORT, 'saved music search settings are retained');
END;
