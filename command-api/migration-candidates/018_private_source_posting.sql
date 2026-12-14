-- WP6 DEV candidate only. Not in canonical migration directory; never apply automatically.
CREATE TABLE private_source_posting (
 tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
 source_id integer NOT NULL CHECK(source_id BETWEEN 1 AND 70),
 provider_posting_id text NOT NULL CHECK(length(provider_posting_id) BETWEEN 1 AND 512),
 source_url text NOT NULL CHECK(length(source_url) BETWEEN 9 AND 2048 AND source_url LIKE 'https://%'),
 title text NOT NULL CHECK(length(title) BETWEEN 1 AND 300),
 publication_at timestamptz,
 observed_at timestamptz NOT NULL,
 retention_until timestamptz NOT NULL CHECK(retention_until > observed_at AND retention_until <= observed_at + interval '30 days'),
 posting_status text NOT NULL CHECK(posting_status IN ('OPEN','CLOSED','UNKNOWN')),
 eligibility_state text NOT NULL CHECK(eligibility_state IN ('ELIGIBLE','INELIGIBLE','UNKNOWN')),
 PRIMARY KEY(tenant_id,source_id,provider_posting_id),
 CHECK(publication_at IS NULL OR publication_at <= observed_at)
);
CREATE INDEX private_source_posting_feed_idx ON private_source_posting(tenant_id,publication_at DESC,source_id,provider_posting_id);
CREATE INDEX private_source_posting_retention_idx ON private_source_posting(tenant_id,retention_until);
