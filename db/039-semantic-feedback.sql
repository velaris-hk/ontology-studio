-- Only a short phrase explicitly contributed by a member with sharing rights.
-- Clearing their query history removes the contribution with its observation.
alter table term_observations add column contributed_phrase text check(length(contributed_phrase) between 2 and 60);
create index semantic_feedback on term_observations(space,issuer,policy,observed_at desc)
  where contributed_phrase is not null;
