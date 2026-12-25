CREATE TABLE identities(email TEXT PRIMARY KEY, subject TEXT UNIQUE NOT NULL);
--> statement-breakpoint
CREATE TABLE limits(bucket TEXT PRIMARY KEY, until_ms INTEGER NOT NULL, hits INTEGER NOT NULL);
--> statement-breakpoint
CREATE TABLE tickets(token TEXT PRIMARY KEY, subject TEXT NOT NULL, fingerprint TEXT NOT NULL, until_ms INTEGER NOT NULL);
--> statement-breakpoint
CREATE TABLE audit(at_ms INTEGER NOT NULL, actor TEXT NOT NULL, operation TEXT NOT NULL, status INTEGER NOT NULL);
--> statement-breakpoint
CREATE INDEX audit_time ON audit(at_ms);
--> statement-breakpoint
CREATE TABLE receipts(subject TEXT NOT NULL, request_key TEXT NOT NULL, fingerprint TEXT NOT NULL, until_ms INTEGER NOT NULL, PRIMARY KEY(subject,request_key));
--> statement-breakpoint
CREATE TABLE revisions(id INTEGER PRIMARY KEY CHECK(id=1), revision INTEGER NOT NULL CHECK(revision>0));
--> statement-breakpoint
CREATE TABLE records(kind TEXT NOT NULL, id TEXT NOT NULL, data TEXT NOT NULL, PRIMARY KEY(kind,id));
