CREATE TABLE library_change_scans (
    change_id INTEGER NOT NULL REFERENCES primary_library_changes(id),
    location_id INTEGER NOT NULL REFERENCES locations(id),
    request_id INTEGER REFERENCES worker_requests(id),
    state TEXT NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','failed')),
    last_error TEXT,
    PRIMARY KEY (change_id, location_id)
);
CREATE INDEX library_scan_location ON library_change_scans(location_id,change_id DESC);

CREATE TRIGGER immutable_library_change_scan BEFORE UPDATE OF change_id,location_id ON library_change_scans
BEGIN SELECT RAISE(ABORT,'Library scan targets are immutable'); END;
CREATE TRIGGER immutable_library_scan_request BEFORE UPDATE OF request_id ON library_change_scans
WHEN OLD.request_id IS NOT NULL AND NEW.request_id IS NOT OLD.request_id
BEGIN SELECT RAISE(ABORT,'Library scan requests are immutable'); END;
