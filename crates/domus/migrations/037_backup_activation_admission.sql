-- The journal transition and admission checks share SQLite's writer lock.
ALTER TABLE primary_library_changes ADD COLUMN request_token TEXT
    CHECK(request_token IS NULL OR length(request_token) BETWEEN 1 AND 64);
CREATE UNIQUE INDEX backup_change_request ON primary_library_changes(request_token)
    WHERE request_token IS NOT NULL;
CREATE TRIGGER immutable_backup_request_token BEFORE UPDATE OF request_token ON primary_library_changes
BEGIN SELECT RAISE(ABORT,'backup request token is immutable'); END;

CREATE VIEW backup_activation_gate AS
SELECT id FROM primary_library_changes
WHERE state='activating' AND json_type(body,'$.backup_set')='object';

CREATE TRIGGER backup_gate_job_insert BEFORE INSERT ON jobs
WHEN NEW.state NOT IN ('complete','cancelled') AND EXISTS(SELECT 1 FROM backup_activation_gate)
BEGIN SELECT RAISE(ABORT,'Backup changes are applying. New work is temporarily unavailable.'); END;
CREATE TRIGGER backup_gate_job_update BEFORE UPDATE OF state ON jobs
WHEN OLD.state IN ('complete','cancelled') AND NEW.state NOT IN ('complete','cancelled')
 AND EXISTS(SELECT 1 FROM backup_activation_gate)
BEGIN SELECT RAISE(ABORT,'Backup changes are applying. New work is temporarily unavailable.'); END;
CREATE TRIGGER backup_gate_worker_insert BEFORE INSERT ON worker_requests
WHEN NEW.state!='complete' AND EXISTS(SELECT 1 FROM backup_activation_gate)
BEGIN SELECT RAISE(ABORT,'Backup changes are applying. New work is temporarily unavailable.'); END;
CREATE TRIGGER backup_gate_worker_update BEFORE UPDATE OF state ON worker_requests
WHEN OLD.state='complete' AND NEW.state!='complete' AND EXISTS(SELECT 1 FROM backup_activation_gate)
BEGIN SELECT RAISE(ABORT,'Backup changes are applying. New work is temporarily unavailable.'); END;
CREATE TRIGGER backup_gate_scan_insert BEFORE INSERT ON scans
WHEN NEW.status='running' AND EXISTS(SELECT 1 FROM backup_activation_gate)
BEGIN SELECT RAISE(ABORT,'Backup changes are applying. New work is temporarily unavailable.'); END;
CREATE TRIGGER backup_gate_scan_update BEFORE UPDATE OF status ON scans
WHEN OLD.status!='running' AND NEW.status='running' AND EXISTS(SELECT 1 FROM backup_activation_gate)
BEGIN SELECT RAISE(ABORT,'Backup changes are applying. New work is temporarily unavailable.'); END;
CREATE TRIGGER backup_gate_recovery_insert BEFORE INSERT ON recovery_operations
WHEN NEW.state!='complete' AND EXISTS(SELECT 1 FROM backup_activation_gate)
BEGIN SELECT RAISE(ABORT,'Backup changes are applying. New work is temporarily unavailable.'); END;
CREATE TRIGGER backup_gate_cleanup_insert BEFORE INSERT ON scratch_cleanup_admissions
WHEN EXISTS(SELECT 1 FROM backup_activation_gate)
BEGIN SELECT RAISE(ABORT,'Backup changes are applying. New work is temporarily unavailable.'); END;
CREATE TRIGGER backup_gate_replacement_update BEFORE UPDATE OF state ON publication_replacement_journal
WHEN OLD.state IN ('published','restored','planned')
 AND NEW.state NOT IN ('published','restored','planned')
 AND EXISTS(SELECT 1 FROM backup_activation_gate)
BEGIN SELECT RAISE(ABORT,'Backup changes are applying. New work is temporarily unavailable.'); END;
CREATE TRIGGER backup_gate_replacement_insert BEFORE INSERT ON publication_replacement_journal
WHEN NEW.state NOT IN ('published','restored','planned')
 AND EXISTS(SELECT 1 FROM backup_activation_gate)
BEGIN SELECT RAISE(ABORT,'Backup changes are applying. New work is temporarily unavailable.'); END;
CREATE TRIGGER backup_gate_transfer_update BEFORE UPDATE OF state ON transfer_files
WHEN OLD.state NOT IN ('submitting','active') AND NEW.state IN ('submitting','active')
 AND EXISTS(SELECT 1 FROM backup_activation_gate)
BEGIN SELECT RAISE(ABORT,'Backup changes are applying. New work is temporarily unavailable.'); END;
CREATE TRIGGER backup_gate_transfer_insert BEFORE INSERT ON transfer_files
WHEN NEW.state IN ('submitting','active') AND EXISTS(SELECT 1 FROM backup_activation_gate)
BEGIN SELECT RAISE(ABORT,'Backup changes are applying. New work is temporarily unavailable.'); END;
