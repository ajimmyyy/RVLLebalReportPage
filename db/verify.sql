BEGIN;
DO $$
DECLARE
    actor bigint;
    worker bigint;
    task bigint;
    taipei_today date := (now() AT TIME ZONE 'Asia/Taipei')::date;
BEGIN
    INSERT INTO administrators(google_sub,display_name,email)
    VALUES ('db-test-' || txid_current(),'測試','test@example.invalid') RETURNING id INTO actor;
    PERFORM set_config('rvl.actor_id',actor::text,true);
    INSERT INTO annotators(name,student_number,email) VALUES ('測試','test-' || txid_current(),'test@example.invalid') RETURNING id INTO worker;
    INSERT INTO tasks(batch,rank,quantity) VALUES ('test-' || txid_current(),'001',42) RETURNING id INTO task;
    BEGIN
        UPDATE tasks SET status='active',annotator_id=worker,started_at=taipei_today WHERE id=task;
        RAISE EXCEPTION 'missing deadline accepted';
    EXCEPTION WHEN check_violation THEN NULL;
    END;
    UPDATE tasks SET status='active',annotator_id=worker,started_at=taipei_today,deadline=taipei_today+1 WHERE id=task AND version=1;
    UPDATE tasks SET quantity=0 WHERE id=task AND version=1;
    IF FOUND THEN RAISE EXCEPTION 'stale version updated'; END IF;
    UPDATE tasks SET status='review',check_status='ITRI檢查' WHERE id=task;
    UPDATE tasks SET check_status='完成檢查',check_result='通過',total_hours=3,
                     status='done',completed_at=taipei_today WHERE id=task;
    IF (SELECT count(*) FROM change_history WHERE entity='tasks' AND record_id=task AND actor_id=actor) <> 4
    THEN RAISE EXCEPTION 'incorrect audit trail'; END IF;
END;
$$;
ROLLBACK;
