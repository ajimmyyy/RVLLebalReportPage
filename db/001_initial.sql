BEGIN;
CREATE TABLE administrators (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    google_sub text NOT NULL UNIQUE CHECK (google_sub <> ''),
    display_name text NOT NULL,
    email text NOT NULL
);

CREATE TABLE annotators (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    name text NOT NULL CHECK (btrim(name) <> ''),
    student_number text NOT NULL UNIQUE CHECK (btrim(student_number) <> ''),
    email text NOT NULL,
    enabled boolean NOT NULL DEFAULT true,
    version bigint NOT NULL,
    created_at timestamptz NOT NULL,
    updated_at timestamptz NOT NULL,
    updated_by bigint NOT NULL REFERENCES administrators
);

CREATE TABLE tasks (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    batch text NOT NULL CHECK (batch = btrim(batch) AND batch <> ''),
    rank text NOT NULL CHECK (rank ~ '^[0-9]{3}$'),
    UNIQUE (batch, rank),
    quantity integer NOT NULL CHECK (quantity >= 0),
    annotator_id bigint REFERENCES annotators,
    status text NOT NULL DEFAULT 'backlog' CHECK (status IN ('backlog','active','review','done')),
    started_at timestamptz,
    deadline timestamptz,
    completed_at timestamptz,
    check_status text NOT NULL DEFAULT '未檢查' CHECK (check_status IN ('未檢查','完成檢查')),
    check_result text CHECK (check_result IN ('通過','輕','中','重')),
    itri_pending boolean NOT NULL DEFAULT false,
    annotation_hours numeric CHECK (annotation_hours >= 0 AND annotation_hours < 'Infinity'::numeric),
    total_hours numeric CHECK (total_hours >= 0 AND total_hours < 'Infinity'::numeric),
    version bigint NOT NULL,
    created_at timestamptz NOT NULL,
    updated_at timestamptz NOT NULL,
    updated_by bigint NOT NULL REFERENCES administrators,
    CHECK ((status = 'backlog') = (annotator_id IS NULL)),
    CHECK (status = 'backlog' OR (started_at IS NOT NULL AND deadline IS NOT NULL)),
    CHECK (deadline >= started_at),
    CHECK ((status = 'done') = (completed_at IS NOT NULL)),
    CHECK (completed_at >= started_at),
    CHECK (status <> 'done' OR (annotation_hours IS NOT NULL AND total_hours IS NOT NULL
          AND check_status = '完成檢查' AND check_result IS NOT NULL))
);
CREATE INDEX tasks_assignee_status ON tasks (annotator_id, status);

CREATE TABLE change_history (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    entity text NOT NULL,
    record_id bigint NOT NULL,
    actor_id bigint NOT NULL REFERENCES administrators,
    changed_at timestamptz NOT NULL,
    old_value jsonb,
    new_value jsonb NOT NULL,
    reason text
);
CREATE INDEX history_record ON change_history (entity, record_id, id);

CREATE FUNCTION stamp_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    NEW.updated_by := NULLIF(current_setting('rvl.actor_id', true), '')::bigint;
    NEW.updated_at := clock_timestamp();
    IF TG_OP = 'INSERT' THEN
        NEW.created_at := NEW.updated_at;
        NEW.version := 1;
    ELSE
        NEW.created_at := OLD.created_at;
        NEW.version := OLD.version + 1;
    END IF;
    RETURN NEW;
END;
$$;
CREATE FUNCTION log_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    INSERT INTO change_history(entity, record_id, actor_id, changed_at, old_value, new_value, reason)
    VALUES (TG_TABLE_NAME, NEW.id, NEW.updated_by, NEW.updated_at, to_jsonb(OLD), to_jsonb(NEW),
            NULLIF(current_setting('rvl.reason', true), ''));
    RETURN NULL;
END;
$$;
CREATE TRIGGER stamp_task BEFORE INSERT OR UPDATE ON tasks FOR EACH ROW EXECUTE FUNCTION stamp_change();
CREATE TRIGGER stamp_annotator BEFORE INSERT OR UPDATE ON annotators FOR EACH ROW EXECUTE FUNCTION stamp_change();
CREATE TRIGGER log_task AFTER INSERT OR UPDATE ON tasks FOR EACH ROW EXECUTE FUNCTION log_change();
CREATE TRIGGER log_annotator AFTER INSERT OR UPDATE ON annotators FOR EACH ROW EXECUTE FUNCTION log_change();
CREATE TABLE schema_migrations (version integer PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now());
INSERT INTO schema_migrations(version) VALUES (1);
COMMIT;
