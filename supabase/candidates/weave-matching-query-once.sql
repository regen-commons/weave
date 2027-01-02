-- Candidate for the website migration owner, after weave-matching-published-listings. Not applied anywhere.
-- Apply through the website's migration path as a new migration, with its own approval.
--
-- Matching reads each search's words once. Both functions below are the ones weave-project-index and
-- weave-matching-published-listings created, with one word added to each: `materialized`. No other line
-- changes, so they return what they returned, in the same order; listing-matching.test.ts holds them to that.
--
-- Without it PostgreSQL folds a step used once into the query around it, and runs that step again for every row:
-- - private.weave_public_project_shortlist reads its words again for every passage they match, to rank it.
-- - private.weave_listing_shortlist turns each query's words into a search again for every other project's
--   listing it compares.
-- Both costs grow with the number of initiatives. Measured on synthetic data in PostgreSQL 17.11 (#350).
--
-- It adds no index, table, grant or column and rewrites no row. Create or replace keeps each function's owner
-- and grants. The API needs no change and works before and after it.
do $$
begin
  if to_regprocedure('private.weave_public_project_shortlist(text,integer)') is null
    or to_regprocedure('private.weave_listing_shortlist(uuid)') is null then
    raise exception 'weave-project-index and weave-matching-published-listings must be installed first';
  end if;
end $$;

create or replace function private.weave_public_project_shortlist(p_text text, p_limit integer default 80)
returns jsonb
language sql
stable
set search_path = ''
as $$
  with terms as materialized (
    select private.weave_public_project_lexical_query(p_text) as query
  ), ranked as (
    select e.id, e.project_uri, e.evidence, s.fetched_at,
      pg_catalog.ts_rank_cd(e.search_document, t.query) as rank
    from terms t
    join private.weave_project_index_evidence e on e.search_document @@ t.query
    join private.weave_project_index_source s using (project_uri)
    where s.status in ('indexed', 'failed')
      and s.permission_until > now()
      and s.fetched_at >= now() - interval '7 days'
  ), per_project as (
    select * from (
      select *, row_number() over (partition by project_uri order by rank desc, id) as passage_number
      from ranked
    ) p where passage_number <= 2
  ), limited as (
    select id, rank, passage_number, evidence || pg_catalog.jsonb_build_object('fetchedAt', fetched_at) as evidence
    from per_project order by passage_number, rank desc, id limit greatest(0, least(coalesce(p_limit, 80), 80))
  )
  select coalesce(pg_catalog.jsonb_agg(evidence order by passage_number, rank desc, id), '[]'::jsonb) from limited;
$$;

create or replace function private.weave_listing_shortlist(p_workspace uuid)
returns jsonb language sql stable set search_path = '' as $$
  with own as (
    select l.project_uri, l.repository_did from weave_workspace.project_links l where l.id = p_workspace
  ), queries as (
    select c.kind, c.entry_id, c.uri, c.cid, c.record, private.weave_listing_query_terms(c.record) as terms
    from own o cross join lateral private.weave_current_support_listings(o.project_uri) c
    where c.workspace_id = p_workspace
    order by c.created desc nulls last, c.uri
    limit 10
  ), searched as materialized (
    select q.*, case when cardinality(q.terms) > 0 then array_to_string(
        array(select quote_literal(term) from unnest(q.terms) term), ' | ')::tsquery end as query
    from queries q
  ), others as materialized (
    select c.kind, c.uri, c.cid, c.project_uri, n.name, c.record, c.created,
      private.weave_listing_terms(c.record) as document
    from own o cross join private.weave_current_support_listings() c
    join private.weave_shown_projects() n on n.project_uri = c.project_uri
    where c.project_uri <> o.project_uri and c.repository_did <> o.repository_did and n.name is not null
  )
  select jsonb_build_object(
    'groups', coalesce((select jsonb_agg(jsonb_build_object(
        'listing', jsonb_build_object('kind', s.kind, 'entryId', s.entry_id, 'uri', s.uri, 'cid', s.cid, 'record', s.record),
        'publicEvidence', case when s.query is null then '[]'::jsonb
          else private.weave_public_project_shortlist(array_to_string(s.terms, ' '), 80) end,
        'candidates', coalesce((
          select jsonb_agg(jsonb_build_object('kind', m.kind, 'uri', m.uri, 'cid', m.cid,
              'projectUri', m.project_uri, 'projectName', m.name, 'record', m.record)
            order by m.rank desc, m.created desc nulls last, m.uri)
          from (
            select o.*, ts_rank(o.document, s.query) as rank from others o
            where s.query is not null and o.kind <> s.kind and o.document @@ s.query
            order by rank desc, o.created desc nulls last, o.uri
            limit 75
          ) m
        ), '[]'::jsonb))
      order by s.kind, s.uri) from searched s), '[]'::jsonb),
    'externalCoverage', private.weave_public_project_coverage())
$$;
