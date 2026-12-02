-- #659 IMP5/IMP6: tenant-local immutable candidate snapshots.
-- No activation, backfill, or historical migration edits.
CREATE TABLE profile_job_model_build (
 tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
 search_profile_id uuid NOT NULL,
 build_id uuid NOT NULL,
 source_generation bigint NOT NULL CHECK(source_generation>=0),
 profile_version integer NOT NULL CHECK(profile_version>0),
 preference_digest text NOT NULL,
 algorithm text NOT NULL,
 anchor timestamptz NOT NULL,
 expected_rows integer NOT NULL CHECK(expected_rows>=0),
 written_rows integer NOT NULL DEFAULT 0 CHECK(written_rows>=0),
 last_job_id uuid,
 complete boolean NOT NULL DEFAULT false,
 PRIMARY KEY(tenant_id,search_profile_id,build_id)
);
CREATE TABLE profile_job_read_model (
 tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
 search_profile_id uuid NOT NULL,
 build_id uuid NOT NULL,
 job_id uuid NOT NULL,
 input_digest text NOT NULL,
 score numeric,
 role_family text,
 role_subfamily text[],
 sort_title text,
 display_country text,
 display_work_mode text,
 display_contract_type text,
 publication_at timestamptz,
 retrieve_at timestamptz,
 b2b boolean NOT NULL,
 is_remote boolean NOT NULL,
 is_repost boolean NOT NULL,
 eligibility_state text NOT NULL,
 eligibility_reason_code text,
 row_data jsonb NOT NULL,
 PRIMARY KEY(tenant_id,search_profile_id,build_id,job_id)
);
CREATE INDEX p659_model_fit_idx ON profile_job_read_model(tenant_id,search_profile_id,build_id,role_family,score,job_id);
CREATE INDEX p659_model_date_idx ON profile_job_read_model(tenant_id,search_profile_id,build_id,role_family,publication_at,job_id);
CREATE TABLE profile_job_model_pointer (
 tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
 search_profile_id uuid NOT NULL,
 build_id uuid NOT NULL,
 PRIMARY KEY(tenant_id,search_profile_id)
);
