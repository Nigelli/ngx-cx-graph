import { CxEdge, CxEdgeType, CxNode } from 'ngx-cx-graph';

/**
 * A fictional warehouse lineage, large and tangled on purpose: about 170
 * tables and dashboards with several hundred edges. It is generated from a
 * fixed seed, so it is the same graph on every load. It uses the node
 * types of the small pipeline.
 */

export const LINEAGE_EDGE_TYPES: Record<string, CxEdgeType> = {
  loads: { label: 'Loads', tone: 'basic', width: 1.5 },
  derives: { label: 'Derives', tone: 'info', width: 1.5 },
  feeds: { label: 'Feeds', tone: 'primary', width: 2 },
};

/** A small seeded random number generator (mulberry32). */
function random(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const DOMAINS = [
  'orders', 'payments', 'sessions', 'customers', 'inventory', 'shipments', 'refunds',
  'subscriptions', 'tickets', 'campaigns', 'invoices', 'products', 'returns', 'visits',
];
const SYSTEMS = ['PostgreSQL · shop', 'Kafka · web-events', 'CRM export', 'Vendor API', 'Billing database', 'Object storage'];
const SHAPES = ['daily', 'weekly', 'by_region', 'by_channel', 'by_cohort', 'by_plan', 'rolling_30d', 'latest', 'enriched', 'deduped'];
const AUDIENCES = ['Leadership, daily', 'Finance, month end', 'Product and marketing', 'Operations, hourly', 'Support leads'];
const BOARDS = ['overview', 'health', 'trends', 'forecast', 'breakdown', 'alerts'];

interface Layer {
  stage: string;
  label: string;
  kind: 'source' | 'dataset' | 'dashboard';
  count: number;
  schema: string;
  prefix: string;
}

const LAYERS: Layer[] = [
  { stage: 'l-sources', label: 'Sources', kind: 'source', count: 14, schema: 'raw', prefix: '' },
  { stage: 'l-staging', label: 'Staging', kind: 'dataset', count: 30, schema: 'staging', prefix: 'stg_' },
  { stage: 'l-core', label: 'Core models', kind: 'dataset', count: 38, schema: 'core', prefix: 'int_' },
  { stage: 'l-marts', label: 'Marts', kind: 'dataset', count: 34, schema: 'marts', prefix: 'fct_' },
  { stage: 'l-metrics', label: 'Metrics', kind: 'dataset', count: 24, schema: 'metrics', prefix: 'm_' },
  { stage: 'l-serve', label: 'Dashboards', kind: 'dashboard', count: 26, schema: '', prefix: '' },
];

function build(): { nodes: CxNode[]; edges: CxEdge[] } {
  const rnd = random(20240917);
  const pick = <T>(list: readonly T[]): T => list[Math.floor(rnd() * list.length)];
  const nodes: CxNode[] = [];
  const edges: CxEdge[] = [];
  const ids: string[][] = [];
  const upstream = new Map<string, string[]>();
  const seen = new Set<string>();
  const link = (from: string, to: string, kind: string) => {
    const key = from + '>' + to;
    if (from === to || seen.has(key)) return;
    seen.add(key);
    edges.push({ from, to, kind });
    upstream.set(to, [...(upstream.get(to) ?? []), from]);
  };

  LAYERS.forEach((layer, depth) => {
    nodes.push({ id: layer.stage, kind: 'stage', label: layer.label });
    const row: string[] = [];
    for (let i = 0; i < layer.count; i++) {
      const id = `${layer.stage}-${i}`;
      const domain = DOMAINS[i % DOMAINS.length];
      const roll = rnd();
      const status = roll < 0.04 ? 'failed' : roll < 0.1 ? 'stale' : roll < 0.15 ? 'late' : 'ok';
      if (layer.kind === 'source') {
        nodes.push({ id, kind: 'source', parent: layer.stage, label: domain, status, data: { system: pick(SYSTEMS), rows: `${Math.ceil(rnd() * 900)} k per day` } });
      } else if (layer.kind === 'dashboard') {
        const label = `${domain[0].toUpperCase()}${domain.slice(1)} ${pick(BOARDS)}`;
        nodes.push({ id, kind: 'dashboard', parent: layer.stage, label, status, data: { audience: pick(AUDIENCES) } });
      } else {
        const name = `${layer.prefix}${domain}_${SHAPES[(i + depth) % SHAPES.length]}`;
        nodes.push({ id, kind: 'dataset', parent: layer.stage, label: name, status, data: { schema: `${layer.schema}.${name}`, freshness: `Daily by 0${depth + 1}:00` } });
      }
      row.push(id);

      if (depth === 0) continue;
      const kind = layer.kind === 'dashboard' ? 'feeds' : depth === 1 ? 'loads' : 'derives';
      const above = ids[depth - 1];
      // Most inputs come from the same part of the layer above, a few from anywhere.
      const near = Math.floor((i / layer.count) * above.length);
      const wanted = 2 + Math.floor(rnd() * 3);
      for (let k = 0; k < wanted; k++) {
        const at = rnd() < 0.7 ? near + Math.floor(rnd() * 5) - 2 : Math.floor(rnd() * above.length);
        link(above[(at + above.length) % above.length], id, kind);
      }
      // A model that also builds on an earlier model of its own layer.
      if (layer.kind === 'dataset' && depth > 1 && i > 2 && rnd() < 0.3) link(row[i - 1 - Math.floor(rnd() * 2)], id, kind);
      // Shortcuts across layers. Half of them repeat what a longer path already says.
      if (depth > 2 && layer.kind === 'dataset' && rnd() < 0.5) {
        const parents = upstream.get(id) ?? [];
        const grand = upstream.get(pick(parents))?.filter((g) => g.startsWith(LAYERS[depth - 2].stage)) ?? [];
        link(rnd() < 0.5 && grand.length ? pick(grand) : pick(ids[depth - 2]), id, kind);
      }
    }
    ids.push(row);
  });

  // Two shared dimensions that half the warehouse leans on.
  for (const hub of [ids[2][3], ids[2][17]]) {
    for (const mart of ids[3]) if (rnd() < 0.45) link(hub, mart, 'derives');
  }
  return { nodes, edges };
}

const built = build();
export const LINEAGE_NODES: CxNode[] = built.nodes;
export const LINEAGE_EDGES: CxEdge[] = built.edges;
