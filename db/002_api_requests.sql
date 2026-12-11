BEGIN;
CREATE TABLE api_requests (
    actor_id bigint REFERENCES administrators NOT NULL,
    request_key text NOT NULL,
    fingerprint text NOT NULL,
    response jsonb,
    PRIMARY KEY(actor_id, request_key)
);
INSERT INTO schema_migrations(version) VALUES (2);
COMMIT;
