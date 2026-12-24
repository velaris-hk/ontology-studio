-- Raw bytes never enter the run list or the evidence API.
CREATE TABLE voucher_files (
 space text NOT NULL, id uuid NOT NULL DEFAULT gen_random_uuid(), run_id uuid NOT NULL,
 node text NOT NULL, attempt int NOT NULL, case_rev int NOT NULL, author text NOT NULL,
 original_binding uuid NOT NULL, filename text NOT NULL, digest text NOT NULL,
 content bytea NOT NULL CHECK(octet_length(content) BETWEEN 1 AND 5242880),
 lines jsonb NOT NULL, report jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(space, id), UNIQUE(space, run_id, id),
 FOREIGN KEY(space, run_id) REFERENCES runs,
 FOREIGN KEY(space, original_binding) REFERENCES bindings
);
ALTER TABLE receipt_supplements ADD COLUMN file_id uuid;
ALTER TABLE receipt_supplements ADD FOREIGN KEY (space, run_id, file_id)
 REFERENCES voucher_files(space, run_id, id);
ALTER TABLE receipt_supplements ADD CHECK ((plan->>'verification') IS DISTINCT FROM 'required' OR file_id IS NOT NULL);
CREATE UNIQUE INDEX voucher_consumed ON receipt_supplements(space, file_id) WHERE file_id IS NOT NULL;
