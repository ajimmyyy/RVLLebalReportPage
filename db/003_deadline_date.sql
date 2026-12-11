BEGIN;
ALTER TABLE tasks DROP CONSTRAINT tasks_check2;
ALTER TABLE tasks ALTER COLUMN deadline TYPE date
    USING (deadline AT TIME ZONE 'Asia/Taipei')::date;
ALTER TABLE tasks ADD CONSTRAINT deadline_on_or_after_start
    CHECK (deadline >= (started_at AT TIME ZONE 'Asia/Taipei')::date);
INSERT INTO schema_migrations(version) VALUES (3);
COMMIT;
