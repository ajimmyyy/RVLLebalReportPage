BEGIN;
ALTER TABLE tasks
    ADD COLUMN paid_at timestamptz,
    ADD COLUMN paid_rate numeric(10,2),
    ADD CONSTRAINT valid_payment CHECK (
        (paid_at IS NULL AND paid_rate IS NULL) OR
        (paid_at IS NOT NULL AND paid_rate IS NOT NULL AND paid_rate > 0
         AND paid_rate < 'Infinity'::numeric AND status = 'done' AND total_hours > 0)
    );
INSERT INTO schema_migrations(version) VALUES (10);
COMMIT;
