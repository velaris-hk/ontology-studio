CREATE TABLE rd_bridge_receipts(
 space text NOT NULL REFERENCES spaces,
 case_id uuid NOT NULL,
 digest text NOT NULL CHECK(length(digest)=64),
 receipt jsonb NOT NULL,
 PRIMARY KEY(space,case_id)
);
