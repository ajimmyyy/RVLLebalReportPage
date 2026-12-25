-- Read-only aggregate checks for PostgreSQL schema version 010.
BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY;
SELECT max(version) AS schema_version FROM schema_migrations;
SELECT count(*) AS people, count(*) FILTER (WHERE enabled) AS enabled_people,
       max(id) AS max_person_id FROM annotators;
SELECT status, count(*) AS tasks, sum(quantity) AS objects,
       sum(total_hours) AS hours, max(id) AS max_task_id,
       count(*) FILTER (WHERE paid_at IS NOT NULL) AS paid,
       sum(round(total_hours * 60)) FILTER (WHERE paid_at IS NOT NULL) AS paid_minutes
FROM tasks GROUP BY status ORDER BY status;
SELECT count(*) AS orphaned_tasks FROM tasks t LEFT JOIN annotators a ON a.id=t.annotator_id
WHERE t.annotator_id IS NOT NULL AND a.id IS NULL;
COMMIT;
