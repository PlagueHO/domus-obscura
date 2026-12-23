ALTER TABLE primary_library_changes ADD COLUMN activation_confirmed_at INTEGER;

CREATE TRIGGER immutable_library_activation_confirmation
BEFORE UPDATE OF activation_confirmed_at ON primary_library_changes
WHEN OLD.activation_confirmed_at IS NOT NULL
 AND NEW.activation_confirmed_at IS NOT OLD.activation_confirmed_at
BEGIN SELECT RAISE(ABORT,'library activation confirmation is retained'); END;
