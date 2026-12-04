ALTER TABLE soulseek_account_changes ADD COLUMN request_token TEXT
    CHECK(request_token IS NULL OR length(request_token)=32);
ALTER TABLE soulseek_account_changes ADD COLUMN password_replaced INTEGER
    CHECK(password_replaced IN (0,1))
    CHECK((request_token IS NULL)=(password_replaced IS NULL));
CREATE UNIQUE INDEX soulseek_account_request ON soulseek_account_changes(request_token)
    WHERE request_token IS NOT NULL;
DROP INDEX one_soulseek_account_change;
CREATE UNIQUE INDEX one_soulseek_account_writer ON soulseek_account_changes((1))
    WHERE state IN ('preparing','activating');
CREATE INDEX saved_soulseek_account ON soulseek_account_changes(id DESC)
    WHERE state IN ('approved','active');
CREATE TRIGGER immutable_soulseek_account_request
BEFORE UPDATE OF request_token,password_replaced ON soulseek_account_changes
BEGIN SELECT RAISE(ABORT,'Soulseek account request is immutable'); END;
