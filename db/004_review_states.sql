BEGIN;
ALTER TABLE tasks DROP CONSTRAINT tasks_check_status_check;
ALTER TABLE tasks DISABLE TRIGGER USER;
UPDATE tasks SET
  check_status = CASE WHEN check_status='完成檢查' AND check_result IS NOT NULL THEN '完成檢查'
                      WHEN itri_pending THEN 'ITRI檢查' ELSE '未檢查' END,
  check_result = CASE WHEN check_status='完成檢查' THEN check_result END,
  version = version + 1;
ALTER TABLE tasks ENABLE TRIGGER USER;
ALTER TABLE tasks DROP COLUMN itri_pending,
  ADD CHECK (check_status IN ('未檢查','完成檢查','ITRI檢查')),
  ADD CHECK ((check_status='完成檢查') = (check_result IS NOT NULL));
INSERT INTO schema_migrations(version) VALUES (4);
COMMIT;
