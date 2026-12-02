-- #659 IMP1/IMP2: additive shared generation and journal foundation.
-- No activation, backfill, triggers, or destructive changes.
CREATE TABLE job_evaluation_generation (
 singleton boolean PRIMARY KEY CHECK (singleton),
 generation bigint NOT NULL CHECK (generation >= 0),
 journal_complete boolean NOT NULL DEFAULT false,
 updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO job_evaluation_generation(singleton,generation,journal_complete) VALUES(true,0,false);
CREATE TABLE job_change_journal (
 generation bigint NOT NULL,
 job_id uuid NOT NULL,
 change_kind text NOT NULL CHECK(change_kind IN ('UPSERT','DELETE')),
 PRIMARY KEY(generation,job_id)
);
CREATE INDEX job_change_journal_job_idx ON job_change_journal(job_id,generation);
CREATE TABLE job_evaluation_basis (
 job_id uuid PRIMARY KEY,
 source_generation bigint NOT NULL,
 anchor timestamptz NOT NULL,
 input_row jsonb NOT NULL,
 digest_tail text NOT NULL,
 CHECK(source_generation >= 0)
);
CREATE TABLE job_evaluation_basis_state (
 singleton boolean PRIMARY KEY CHECK(singleton),
 generation bigint NOT NULL CHECK(generation >= 0),
 anchor timestamptz NOT NULL,
 complete boolean NOT NULL DEFAULT false
);
