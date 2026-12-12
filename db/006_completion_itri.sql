BEGIN;
ALTER TABLE tasks DROP CONSTRAINT tasks_check5,
  ADD CONSTRAINT done_requires_hours_and_check_status CHECK (
    status <> 'done' OR (total_hours IS NOT NULL AND check_status IN ('完成檢查','ITRI檢查'))
  );
INSERT INTO schema_migrations(version) VALUES (6);
COMMIT;
