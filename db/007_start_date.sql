BEGIN;
ALTER TABLE tasks
    DROP CONSTRAINT deadline_on_or_after_start,
    DROP CONSTRAINT tasks_check4;
ALTER TABLE tasks ALTER COLUMN started_at TYPE date
    USING (started_at AT TIME ZONE 'Asia/Taipei')::date;
ALTER TABLE tasks
    ADD CONSTRAINT deadline_on_or_after_start CHECK (deadline >= started_at),
    ADD CONSTRAINT completion_on_or_after_start CHECK (completed_at >= started_at);
INSERT INTO schema_migrations(version) VALUES (7);
COMMIT;
