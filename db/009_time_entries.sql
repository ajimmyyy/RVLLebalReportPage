BEGIN;
ALTER TABLE tasks
    ADD COLUMN review_time_entries jsonb NOT NULL DEFAULT '[]'::jsonb
        CHECK (jsonb_typeof(review_time_entries) = 'array'),
    ADD COLUMN total_time_entries jsonb NOT NULL DEFAULT '[]'::jsonb
        CHECK (jsonb_typeof(total_time_entries) = 'array');
INSERT INTO schema_migrations(version) VALUES (9);
COMMIT;
