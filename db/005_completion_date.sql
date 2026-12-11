BEGIN;
ALTER TABLE tasks DROP CONSTRAINT tasks_check4,
    DROP COLUMN annotation_hours;
ALTER TABLE tasks ALTER COLUMN completed_at TYPE date
    USING (completed_at AT TIME ZONE 'Asia/Taipei')::date;
ALTER TABLE tasks ADD CHECK (completed_at >= (started_at AT TIME ZONE 'Asia/Taipei')::date),
    ADD CHECK (status <> 'done' OR
        (total_hours IS NOT NULL AND check_status='完成檢查' AND check_result IS NOT NULL));
INSERT INTO schema_migrations(version) VALUES (5);
COMMIT;
