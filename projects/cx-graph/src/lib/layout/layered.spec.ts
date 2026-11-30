import { CX_DEFAULT_LAYOUT_OPTIONS, CxLayoutInput, CxLayoutNode, CxRect } from './layout';
import { layeredLayout } from './layered';

const leaf = (id: string, parent?: string): CxLayoutNode => ({ id, parent, width: 200, height: 60 });
const box = (id: string): CxLayoutNode => ({ id, width: 240, height: 0, container: true });
const input = (nodes: CxLayoutNode[], edges: [string, string][], direction: 'RIGHT' | 'DOWN' = 'RIGHT'): CxLayoutInput => ({
  nodes,
  edges: edges.map(([from, to], i) => ({ id: 'e' + i, from, to })),
  options: { ...CX_DEFAULT_LAYOUT_OPTIONS, direction },
});
const overlap = (a: CxRect, b: CxRect) =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

describe('layeredLayout', () => {
  it('places a chain in layers along the direction', () => {
    const r = layeredLayout(input([leaf('a'), leaf('b'), leaf('c')], [['a', 'b'], ['b', 'c']]));
    const [a, b, c] = ['a', 'b', 'c'].map((id) => r.nodes.get(id)!);
    expect(a.x + a.width).toBeLessThan(b.x);
    expect(b.x + b.width).toBeLessThan(c.x);
    expect(a.y).toBeCloseTo(b.y, 0);
    expect(r.width).toBe(c.x + c.width);
  });

  it('runs top down when asked', () => {
    const r = layeredLayout(input([leaf('a'), leaf('b')], [['a', 'b']], 'DOWN'));
    const a = r.nodes.get('a')!;
    const b = r.nodes.get('b')!;
    expect(a.y + a.height).toBeLessThan(b.y);
    const route = r.edges.get('e0')!;
    expect(route.sourceSide).toBe('bottom');
    expect(route.targetSide).toBe('top');
  });

  it('never overlaps siblings', () => {
    const nodes = Array.from({ length: 30 }, (_, i) => leaf('n' + i));
    const edges: [string, string][] = [];
    for (let i = 0; i < 30; i++) for (const j of [i * 2 + 1, i * 3 + 2]) if (j < 30) edges.push(['n' + i, 'n' + j]);
    const r = layeredLayout(input(nodes, edges));
    const rects = [...r.nodes.values()];
    for (let i = 0; i < rects.length; i++) {
      for (let j = i + 1; j < rects.length; j++) expect(overlap(rects[i], rects[j])).toBeFalse();
    }
  });

  it('survives cycles and still places every node', () => {
    const r = layeredLayout(input([leaf('a'), leaf('b'), leaf('c')], [['a', 'b'], ['b', 'c'], ['c', 'a']]));
    expect(r.nodes.size).toBe(3);
    expect(r.edges.size).toBe(3);
    for (const route of r.edges.values()) expect(route.points.length).toBeGreaterThanOrEqual(2);
  });

  it('grows a container around its children', () => {
    const r = layeredLayout(input([box('g'), leaf('a', 'g'), leaf('b', 'g'), leaf('x')], [['a', 'b'], ['b', 'x']]));
    const g = r.nodes.get('g')!;
    const pad = CX_DEFAULT_LAYOUT_OPTIONS.padding;
    for (const id of ['a', 'b']) {
      const c = r.nodes.get(id)!;
      expect(c.x).toBeGreaterThanOrEqual(g.x + pad.left);
      expect(c.y).toBeGreaterThanOrEqual(g.y + pad.top);
      expect(c.x + c.width).toBeLessThanOrEqual(g.x + g.width - pad.right);
      expect(c.y + c.height).toBeLessThanOrEqual(g.y + g.height - pad.bottom);
    }
    expect(overlap(g, r.nodes.get('x')!)).toBeFalse();
    expect(g.x + g.width).toBeLessThan(r.nodes.get('x')!.x);
  });

  it('starts and ends routes on the node borders', () => {
    const r = layeredLayout(input([leaf('a'), leaf('b'), leaf('c')], [['a', 'b'], ['b', 'c'], ['a', 'c']]));
    const a = r.nodes.get('a')!;
    const c = r.nodes.get('c')!;
    const long = r.edges.get('e2')!;
    expect(long.points[0].x).toBe(a.x + a.width);
    expect(long.points[long.points.length - 1].x).toBe(c.x);
    // The long edge bends around the middle layer.
    expect(long.points.length).toBeGreaterThan(2);
  });

  it('wraps a scope without edges into a grid', () => {
    const nodes = Array.from({ length: 12 }, (_, i) => leaf('n' + i));
    const r = layeredLayout(input(nodes, []));
    const columns = new Set([...r.nodes.values()].map((n) => n.x));
    expect(columns.size).toBeGreaterThan(1);
    expect(r.height).toBeLessThanOrEqual(CX_DEFAULT_LAYOUT_OPTIONS.wrapAt + 80);
  });

  it('routes an unconstrained edge without letting it move nodes', () => {
    const base = input([leaf('a'), leaf('b'), leaf('c')], [['a', 'b'], ['b', 'c']]);
    const before = layeredLayout(base);
    const withBack = layeredLayout({
      ...base,
      edges: [...base.edges, { id: 'back', from: 'c', to: 'a', constraint: false }],
    });
    for (const id of ['a', 'b', 'c']) expect(withBack.nodes.get(id)).toEqual(before.nodes.get(id));
    const route = withBack.edges.get('back')!;
    expect(route.sourceSide).toBe('left');
    expect(route.targetSide).toBe('right');
    expect(route.points.length).toBe(2);
  });

  it('returns an empty result for an empty graph', () => {
    const r = layeredLayout(input([], []));
    expect(r.nodes.size).toBe(0);
    expect(r.width).toBe(0);
  });
});

describe('layeredLayout with a previous layout', () => {
  const options = { ...CX_DEFAULT_LAYOUT_OPTIONS };
  const leaf = (id: string, parent?: string) => ({ id, parent, width: 240, height: 76 });
  const edge = (from: string, to: string) => ({ id: from + '>' + to, from, to });

  it('keeps every node in place when a node is added to the end of a flow', () => {
    const nodes = [leaf('a'), leaf('b'), leaf('c'), leaf('d')];
    const edges = [edge('a', 'b'), edge('a', 'c'), edge('b', 'd'), edge('c', 'd')];
    const first = layeredLayout({ nodes, edges, options });
    const next = layeredLayout({
      nodes: [...nodes, leaf('e')],
      edges: [...edges, edge('d', 'e')],
      options,
      previous: first.nodes,
    });
    for (const n of nodes) expect(next.nodes.get(n.id)).toEqual(first.nodes.get(n.id));
    expect(next.nodes.get('e')!.x).toBeGreaterThan(first.nodes.get('d')!.x);
  });

  it('keeps the order of a layer when a new node would otherwise change it', () => {
    // On its own, the new edge from x pulls c above b.
    const nodes = [leaf('a'), leaf('b'), leaf('c')];
    const edges = [edge('a', 'b'), edge('a', 'c')];
    const first = layeredLayout({ nodes, edges, options });
    expect(first.nodes.get('b')!.y).toBeLessThan(first.nodes.get('c')!.y);
    const grown = { nodes: [leaf('x'), ...nodes, leaf('y')], edges: [edge('x', 'c'), ...edges, edge('y', 'b')], options };
    const stable = layeredLayout({ ...grown, previous: first.nodes });
    expect(stable.nodes.get('b')!.y).toBeLessThan(stable.nodes.get('c')!.y);
  });

  it('keeps the cells of a grid when a group gets another child', () => {
    const group = { id: 'g', width: 280, height: 0, container: true };
    const kids = Array.from({ length: 7 }, (_, i) => leaf('k' + i, 'g'));
    const first = layeredLayout({ nodes: [group, ...kids], edges: [], options });
    const next = layeredLayout({ nodes: [group, ...kids, leaf('k7', 'g')], edges: [], options, previous: first.nodes });
    for (const k of kids) expect(next.nodes.get(k.id)).toEqual(first.nodes.get(k.id));
    expect(next.nodes.has('k7')).toBeTrue();
  });

  it('packs a scope again, in the same order, when a member shrank', () => {
    const nodes = [leaf('a'), { ...leaf('b'), height: 400 }, leaf('c')];
    const edges = [edge('a', 'b'), edge('a', 'c')];
    const first = layeredLayout({ nodes, edges, options });
    const next = layeredLayout({ nodes: [leaf('a'), leaf('b'), leaf('c')], edges, options, previous: first.nodes });
    const b = next.nodes.get('b')!;
    const c = next.nodes.get('c')!;
    expect(b.y).toBeLessThan(c.y);
    expect(c.y - (b.y + b.height)).toBe(options.nodeGap);
  });
});
