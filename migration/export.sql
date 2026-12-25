-- psql -XqAt -v ON_ERROR_STOP=1 -f migration/export.sql > snapshot.rvl
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL TIME ZONE 'Asia/Taipei';
SELECT json_build_object(
  'people',COALESCE((SELECT json_agg(to_jsonb(p)-'updated_by' ||
    jsonb_build_object('id',p.id::text,'version',p.version::text) ORDER BY p.id) FROM annotators p),'[]'),
  'tasks',COALESCE((SELECT json_agg(to_jsonb(t)-'updated_by'-'annotation_hours' ||
    jsonb_build_object('id',t.id::text,'version',t.version::text,'annotator_id',t.annotator_id::text,
    'paid_rate',t.paid_rate::text,'returned_on',h.returned_on) ORDER BY t.id)
    FROM tasks t LEFT JOIN LATERAL (
      SELECT CASE WHEN old_value->>'status'='review' THEN (changed_at AT TIME ZONE 'Asia/Taipei')::date END returned_on
      FROM change_history WHERE entity='tasks' AND record_id=t.id AND new_value->>'status'='active'
        AND old_value->>'status' IS DISTINCT FROM 'active' ORDER BY id DESC LIMIT 1
    ) h ON true),'[]'));
COMMIT;
