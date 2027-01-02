// The synthetic project index the scale measurements seed: invented projects with five passages each, the same
// for the same count, and the guard that keeps every one of those suites on its own loopback database. No real
// records.
import type postgres from "postgres";
import { expandPartnerText } from "../partner-concepts.ts";
import { partnerLexicalText } from "../partner-matcher.ts";
import { PROJECT_EXTRACTION_VERSION, sha256 } from "../project-index-source.ts";
import { projectCid, projectUri } from "./public-projects.ts";

const LOOPBACK_HOSTS: ReadonlySet<string> = new Set(["127.0.0.1", "localhost", "[::1]"]);
export const SCALE_COUNTS = [500, 2_000] as const;
export const PASSAGES_PER_PROJECT = 5;
const SOURCE_BATCH_SIZE = 500;
const EVIDENCE_BATCH_SIZE = 1_000;

type Topic = {
  title: string;
  workScopes: readonly string[];
  lead: string;
  method: string;
  outcome: string;
};

// Synthetic domain topics covering distinct ecological and civic work so shortlist queries
// exercise selective GIN lookups, concept expansion and per-project ranking.
export const TOPICS: readonly Topic[] = [
  {
    title: "Wetland stewardship",
    workScopes: ["restoration", "water-stewardship"],
    lead: "We practice wetland restoration along degraded estuary flats with volunteer monitoring teams",
    method: "Our crews run monthly water quality testing and marsh sediment surveys across tidal channels",
    outcome: "Replanted sedge banks filter stormwater runoff and shelter migratory birds each autumn",
  },
  {
    title: "Bioregional atlas",
    workScopes: ["community-mapping", "biodiversity-monitoring"],
    lead: "We coordinate community cartography and open watershed boundary surveys with local stewards",
    method: "Field mappers record trail conditions and spring headwaters into shared terrain notebooks",
    outcome: "Published watershed maps guide municipal zoning and neighbourhood conservation priorities",
  },
  {
    title: "Seed commons",
    workScopes: ["seed-saving", "agroecology"],
    lead: "We steward regional seed saving networks for drought-tolerant heirloom grain varieties",
    method: "Growers clean, dry and catalogue adapted vegetable seeds after every autumn harvest",
    outcome: "Smallholder farms borrow regional seed stocks in spring and return fresh lots after harvest",
  },
  {
    title: "Soil clinic",
    workScopes: ["soil-health", "agroecology"],
    lead: "We provide accessible soil analysis and organic compost trials for peri-urban farms",
    method: "Agronomists measure organic carbon, microbial activity and cover crop biomass each quarter",
    outcome: "Participating orchards rebuild topsoil moisture retention without synthetic inputs",
  },
  {
    title: "Canopy corridor",
    workScopes: ["reforestation", "biodiversity-monitoring"],
    lead: "We organise native tree planting along heat-stressed streets and upland pasture edges",
    method: "Neighbourhood nurseries propagate local oaks and shelterbelt shrubs from collected acorns",
    outcome: "Shaded hedgerows cool urban blocks and reconnect fragmented songbird nesting habitat",
  },
  {
    title: "Solar microgrid",
    workScopes: ["renewable-energy", "climate-adaptation"],
    lead: "We plan cooperative solar installation and battery storage for rural community halls",
    method: "Local electricians train apprentices on rooftop racking, inverter safety and load balancing",
    outcome: "Emergency clinics and cold storage rooms keep steady power during winter grid outages",
  },
  {
    title: "Cistern network",
    workScopes: ["water-stewardship", "climate-adaptation"],
    lead: "We build neighbourhood rainwater harvesting cisterns for terraced hillside gardens",
    method: "Masons install leaf diverters, gravity-fed drip lines and ferrocement storage tanks",
    outcome: "Household orchards keep steady irrigation through extended dry seasons",
  },
  {
    title: "Sensor collective",
    workScopes: ["biodiversity-monitoring", "climate-adaptation"],
    lead: "We operate open air quality monitoring stations and seasonal species identification walks",
    method: "Residents calibrate particulate sensors and verify pollinator transect counts each month",
    outcome: "Public dashboards help schools adjust outdoor schedules during smoke events",
  },
  {
    title: "Neighbourhood workshop",
    workScopes: ["circular-economy", "mutual-aid"],
    lead: "We run weekly bicycle repair clinics and surplus food redistribution hubs",
    method: "Volunteer mechanics rebuild donated frames while drivers collect unsold market produce",
    outcome: "Commuters keep reliable transport and families receive fresh groceries without cost",
  },
  {
    title: "Civic archive",
    workScopes: ["community-governance", "cultural-heritage"],
    lead: "We facilitate community mediation circles and recorded oral history interviews",
    method: "Facilitators guide neighbourhood land agreements and transcribe elders' land stories",
    outcome: "Shared archives preserve local stewardship memory for younger generations",
  },
  {
    title: "River corridor",
    workScopes: ["restoration", "watershed-care"],
    lead: "We carry out river restoration and riparian willow staking along eroding stream banks",
    method: "Hydrologists map culvert barriers and monitor gravel spawning beds after heavy storms",
    outcome: "Reconnected floodplain meadows slow peak flows and cool summer stream temperatures",
  },
  {
    title: "Open field library",
    workScopes: ["open-science", "data-stewardship"],
    lead: "We maintain research data stewardship handbooks and systematic review summaries",
    method: "Librarians curate plain-language field protocols and open ecological datasets for towns",
    outcome: "Grassroots teams reuse verified field methods without repeating costly baseline studies",
  },
];

const PLACES = [
  "Oaxaca, Mexico",
  "Awka, Nigeria",
  "São Paulo, Brazil",
  "Kyoto, Japan",
  "Bristol, United Kingdom",
  "Medellín, Colombia",
  "Nairobi, Kenya",
  "Chiang Mai, Thailand",
  "Portland, Oregon",
  "Toulouse, France",
] as const;

const ORG_TYPE_SETS: readonly (readonly string[])[] = [
  ["nonprofit"],
  ["community-group"],
  ["cooperative", "nonprofit"],
  ["community-group", "cooperative"],
  ["research-institute"],
  ["other"],
  [],
];

type SourceSeedRow = {
  project_uri: string;
  status: string;
  permission_until: string;
  cid: string;
  content_hash: string;
  extraction_version: string;
  checked_at: string;
  fetched_at: string;
  source_indexed_at: string;
  publisher_name: string | null;
  place_name: string | null;
  organization_types: string[];
  organization_description: string | null;
  work_scope: string[];
};

type EvidencePayload = {
  id: string;
  projectUri: string;
  projectName: string;
  sourceUri: string;
  sourceUrl: string;
  cid: string;
  contentHash: string;
  fieldPath: string;
  passage: string;
  sourceCreatedAt: string;
  sourceIndexedAt: string;
  fetchedAt: string;
  extractionVersion: string;
  kind: "work";
  position: number;
};

type EvidenceSeedRow = {
  id: string;
  project_uri: string;
  lexical_text: string;
  evidence: EvidencePayload;
};

/** A suite drops and recreates its schemas, so only its own database, by name, on this machine is accepted. */
export function parseScaleDatabaseUrl(value: string, path: string): URL {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw Error("dedicated_loopback_scale_database_required");
  }
  if (!["postgres:", "postgresql:"].includes(url.protocol)
    || !LOOPBACK_HOSTS.has(url.hostname)
    || url.pathname !== path
    || url.search !== ""
    || url.hash !== "") {
    throw Error("dedicated_loopback_scale_database_required");
  }
  return url;
}

export function buildSeed(count: number, nowMs: number): { sources: SourceSeedRow[]; evidence: EvidenceSeedRow[] } {
  const sources: SourceSeedRow[] = [];
  const evidence: EvidenceSeedRow[] = [];
  const checkedAt = new Date(nowMs).toISOString();
  const permissionUntil = new Date(nowMs + 72 * 60 * 60 * 1000).toISOString();

  for (let n = 0; n < count; n++) {
    const uri = projectUri(n);
    const cid = projectCid(n);
    const primary = TOPICS[n % TOPICS.length]!;
    const secondary = TOPICS[(n + 5) % TOPICS.length]!;
    const region = PLACES[n % PLACES.length]!;
    const name = `${primary.title} ${n + 1}`;
    const fetchedAt = new Date(nowMs - (n % 3_600) * 1_000).toISOString();
    const sourceCreatedAt = new Date(nowMs - (n + 1) * 3_600_000).toISOString();
    const sourceIndexedAt = new Date(nowMs - (n + 1) * 3_600_000 + 600_000).toISOString();
    const sourceUrl = `https://api.hypercerts.dev/xrpc/org.hypercerts.collection.getCollection?${new URLSearchParams({ uri })}`;

    const passages: readonly [string, string][] = [
      ["$.shortDescription", `${primary.lead} in ${region}.`],
      ["$.shortDescription", `${primary.method} for cohort ${n + 1}.`],
      ["$.description.value", `${primary.outcome} near ${region}.`],
      ["$.description.value", `${secondary.lead} alongside ${primary.title.toLowerCase()} stewards in ${region}.`],
      ["$.description.value", `${secondary.method} with neighbouring groups during cycle ${n + 1}.`],
    ];
    const contentHash = sha256(JSON.stringify({ name, sourceCreatedAt, passages }));
    const organizationTypes = [...ORG_TYPE_SETS[n % ORG_TYPE_SETS.length]!];
    const workScope = [...new Set([...primary.workScopes, ...secondary.workScopes])].sort();

    sources.push({
      project_uri: uri,
      status: "indexed",
      permission_until: permissionUntil,
      cid,
      content_hash: contentHash,
      extraction_version: PROJECT_EXTRACTION_VERSION,
      checked_at: checkedAt,
      fetched_at: fetchedAt,
      source_indexed_at: sourceIndexedAt,
      publisher_name: n % 7 === 0 ? null : `${primary.title} Collective ${n + 1}`,
      place_name: n % 3 === 0 ? null : region,
      organization_types: organizationTypes,
      organization_description: n % 6 === 0 ? null
        : `${primary.title} stewards in ${region} maintain public records and shared tools for local initiatives. Members welcome neighbouring groups working on ${secondary.title.toLowerCase()}.`,
      work_scope: workScope,
    });

    for (const [position, [fieldPath, passage]] of passages.entries()) {
      const id = sha256(JSON.stringify([uri, fieldPath, position, passage]));
      evidence.push({
        id,
        project_uri: uri,
        lexical_text: partnerLexicalText(expandPartnerText(passage)),
        evidence: {
          id,
          projectUri: uri,
          projectName: name,
          sourceUri: uri,
          sourceUrl,
          cid,
          contentHash,
          fieldPath,
          passage,
          sourceCreatedAt,
          sourceIndexedAt,
          fetchedAt,
          extractionVersion: PROJECT_EXTRACTION_VERSION,
          kind: "work",
          position,
        },
      });
    }
  }

  return { sources, evidence };
}

export async function seedIndex(adminSql: postgres.Sql, count: number): Promise<number> {
  const started = performance.now();
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const { sources, evidence } = buildSeed(count, nowMs);

  await adminSql`truncate private.weave_project_index_evidence, private.weave_project_index_source, private.weave_project_index_checkpoint`;

  for (let offset = 0; offset < sources.length; offset += SOURCE_BATCH_SIZE) {
    const batch = sources.slice(offset, offset + SOURCE_BATCH_SIZE);
    await adminSql`
      insert into private.weave_project_index_source (
        project_uri, status, permission_until, cid, content_hash, extraction_version,
        checked_at, fetched_at, source_indexed_at,
        publisher_name, place_name, organization_types, organization_description, work_scope
      )
      select
        r.project_uri, r.status, r.permission_until, r.cid, r.content_hash, r.extraction_version,
        r.checked_at, r.fetched_at, r.source_indexed_at,
        r.publisher_name, r.place_name, r.organization_types, r.organization_description, r.work_scope
      from jsonb_to_recordset(${adminSql.json(batch)}) as r(
        project_uri text,
        status text,
        permission_until timestamptz,
        cid text,
        content_hash text,
        extraction_version text,
        checked_at timestamptz,
        fetched_at timestamptz,
        source_indexed_at timestamptz,
        publisher_name text,
        place_name text,
        organization_types text[],
        organization_description text,
        work_scope text[]
      )
    `;
  }

  for (let offset = 0; offset < evidence.length; offset += EVIDENCE_BATCH_SIZE) {
    const batch = evidence.slice(offset, offset + EVIDENCE_BATCH_SIZE);
    await adminSql`
      insert into private.weave_project_index_evidence (id, project_uri, lexical_text, evidence)
      select r.id, r.project_uri, r.lexical_text, r.evidence
      from jsonb_to_recordset(${adminSql.json(batch)}) as r(
        id text,
        project_uri text,
        lexical_text text,
        evidence jsonb
      )
    `;
  }

  await adminSql`
    insert into private.weave_project_index_checkpoint (
      singleton, revision, manifest_generation, manifest_hash, next_offset, project_count, completed_at, updated_at
    ) values (
      true, 1, 1, ${sha256(`scale-seed:${count}`)}, 0, ${count}, ${nowIso}::timestamptz, ${nowIso}::timestamptz
    )
  `;

  await adminSql`analyze private.weave_project_index_source, private.weave_project_index_evidence, private.weave_project_index_checkpoint`;
  return performance.now() - started;
}
