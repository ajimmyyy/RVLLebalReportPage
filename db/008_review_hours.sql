BEGIN;
ALTER TABLE tasks ADD COLUMN review_hours numeric
    CHECK (review_hours >= 0 AND review_hours < 'Infinity'::numeric);
INSERT INTO schema_migrations(version) VALUES (8);
COMMIT;
