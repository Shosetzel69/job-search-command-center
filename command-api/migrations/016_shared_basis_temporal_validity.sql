-- #659 C03: an exclusive validity bound; NULL is unbounded only after proof.
ALTER TABLE job_evaluation_basis_state ADD COLUMN temporal_certified boolean NOT NULL DEFAULT false;
ALTER TABLE job_evaluation_basis_state ADD COLUMN valid_until timestamptz;
-- Earliest proven anchor in the current contiguous temporal lineage.
ALTER TABLE job_evaluation_basis_state ADD COLUMN delta_epoch_anchor timestamptz;
