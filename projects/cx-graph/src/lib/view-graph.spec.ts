import { CxEdge, CxNode } from './model';
import { ancestorsOf, buildViewGraph, defaultExpanded, isolateView, moreId, traceView } from './view-graph';

const nodes: CxNode[] = [
  { id: 'plan', kind: 'item' },
  { id: 'step', kind: 'step' },
  { id: 't1', kind: 'tool', parent: 'step' },
  { id: 't2', kind: 'tool', parent: 'step' },
  { id: 't3', kind: 'tool', parent: 'step' },
  { id: 'out', kind: 'outcome' },
];
const edges: CxEdge[] = [
  { from: 'plan', to: 't1', kind: 'runs' },
  { from: 'plan', to: 't2', kind: 'runs' },
  { from: 'plan', to: 't3', kind: 'runs' },
  { from: 't1', to: 'out', kind: 'supports' },
  { from: 't1', to: 't2', kind: 'then' },
];
const view = (expanded: string[], shown = 10, hidden: string[] = []) =>
  buildViewGraph(nodes, edges, {
    expanded: new Set(expanded),
    shown: () => shown,
    isGroupKind: () => false,
    hiddenEdgeKinds: new Set(hidden),
  });

describe('buildViewGraph', () => {
  it('folds the children of a collapsed group into the group', () => {
    const v = view([]);
    expect(v.nodes.map((n) => n.id)).toEqual(['plan', 'step', 'out']);
    expect(v.rep.get('t2')).toBe('step');
    expect(v.byId.get('step')!.role).toBe('group');
    expect(v.byId.get('step')!.totalChildren).toBe(3);
  });

  it('merges edges that end at the same visible nodes and counts them', () => {
    const v = view([]);
    const runs = v.edges.find((e) => e.kind === 'runs')!;
    expect(runs.from).toBe('plan');
    expect(runs.to).toBe('step');
    expect(runs.count).toBe(3);
  });

  it('drops edges that stay inside a collapsed group', () => {
    expect(view([]).edges.some((e) => e.kind === 'then')).toBeFalse();
    expect(view(['step']).edges.some((e) => e.kind === 'then')).toBeTrue();
  });

  it('shows children of an expanded group', () => {
    const v = view(['step']);
    expect(v.nodes.map((n) => n.id)).toEqual(['plan', 'step', 't1', 't2', 't3', 'out']);
    expect(v.byId.get('t1')!.parent).toBe('step');
    expect(v.edges.filter((e) => e.kind === 'runs').length).toBe(3);
  });

  it('pages children and routes their edges to a "show more" stub', () => {
    const v = view(['step'], 1);
    const stub = v.byId.get(moreId('step'))!;
    expect(stub.role).toBe('more');
    expect(stub.remaining).toBe(2);
    expect(v.rep.get('t3')).toBe(stub.id);
    const toStub = v.edges.find((e) => e.to === stub.id && e.kind === 'runs')!;
    expect(toStub.count).toBe(2);
  });

  it('counts children that are not loaded yet', () => {
    const v = buildViewGraph([{ id: 'g', kind: 'zone', childCount: 40 }], [], {
      expanded: new Set(['g']),
      shown: () => 6,
      isGroupKind: () => false,
    });
    expect(v.byId.get(moreId('g'))!.remaining).toBe(40);
  });

  it('leaves out hidden edge kinds', () => {
    const v = view(['step'], 10, ['runs']);
    expect(v.edges.some((e) => e.kind === 'runs')).toBeFalse();
    expect(v.degree.get('plan')).toBeUndefined();
  });

  it('ignores edges to unknown nodes and parent cycles', () => {
    const v = buildViewGraph(
      [
        { id: 'a', kind: 'x', parent: 'b' },
        { id: 'b', kind: 'x', parent: 'a' },
      ],
      [{ from: 'a', to: 'nope', kind: 'k' }],
      { expanded: new Set(['a', 'b']), shown: () => 10, isGroupKind: () => false },
    );
    expect(v.nodes.length).toBe(2);
    expect(v.edges.length).toBe(0);
  });
});

describe('defaultExpanded', () => {
  const tree: CxNode[] = [
    { id: 'small', kind: 'g' },
    { id: 's1', kind: 'n', parent: 'small' },
    { id: 'inner', kind: 'g', parent: 'small' },
    { id: 'i1', kind: 'n', parent: 'inner' },
    { id: 'big', kind: 'g' },
    ...Array.from({ length: 5 }, (_, i) => ({ id: 'b' + i, kind: 'n', parent: 'big' })),
  ];

  it('opens groups above the depth limit that are small enough', () => {
    expect([...defaultExpanded(tree, () => false, 1, 3)]).toEqual(['small']);
    expect([...defaultExpanded(tree, () => false, 2, 3)]).toEqual(['small', 'inner']);
    expect(defaultExpanded(tree, () => false, 1, 12).has('big')).toBeTrue();
  });

  it('lists ancestors nearest first', () => {
    expect(ancestorsOf(tree, 'i1')).toEqual(['inner', 'small']);
  });
});

describe('buildViewGraph: undrawn and dropped edges', () => {
  const build = (extra: CxEdge[], expanded: string[], hidden: string[] = []) =>
    buildViewGraph(nodes, [...edges, ...extra], {
      expanded: new Set(expanded),
      shown: () => 10,
      isGroupKind: () => false,
      hiddenEdgeKinds: new Set(hidden),
      isRendered: (kind) => kind !== 'then',
    });

  it('keeps edges of an undrawn kind for the layout only', () => {
    const v = build([], ['step'], ['then']);
    expect(v.edges.some((e) => e.kind === 'then')).toBeFalse();
    expect(v.layoutEdges.map((e) => [e.from, e.to])).toEqual([['t1', 't2']]);
    // The undrawn edge is not counted as a relation of its ends.
    expect(v.degree.get('t2')).toEqual({ in: 1, out: 0 });
  });

  it('reports edges it cannot place, with the reason', () => {
    const v = build(
      [
        { id: 'x', from: 'plan', to: 'missing', kind: 'runs' },
        { id: 'y', from: 'step', to: 't1', kind: 'runs' },
        { id: 'z', from: 'out', to: 'out', kind: 'runs' },
      ],
      [],
    );
    expect(v.dropped.map((d) => [d.edge.id, d.reason])).toEqual([
      ['x', 'unknown-end'],
      ['y', 'ancestor'],
      ['z', 'self'],
    ]);
    // Two siblings folded into one collapsed group are not an error.
    expect(v.dropped.some((d) => d.edge.kind === 'then')).toBeFalse();
  });
});

describe('reduceEdges, traceView and isolateView', () => {
  const chainNodes: CxNode[] = ['a', 'b', 'c', 'd', 'x', 'y', 'e'].map((id) => ({ id, kind: 'item' }));
  const chainEdges: CxEdge[] = [
    { id: 'ab', from: 'a', to: 'b', kind: 'flow' },
    { id: 'bc', from: 'b', to: 'c', kind: 'flow' },
    { id: 'cd', from: 'c', to: 'd', kind: 'flow' },
    { id: 'ac', from: 'a', to: 'c', kind: 'flow' },
    { id: 'xb', from: 'x', to: 'b', kind: 'flow' },
    { id: 'cy', from: 'c', to: 'y', kind: 'flow' },
    { id: 'ad', from: 'a', to: 'd', kind: 'note' },
  ];
  const build = (reduce?: (kind: string) => boolean, list = chainEdges, all = chainNodes, expanded: string[] = []) =>
    buildViewGraph(all, list, { expanded: new Set(expanded), shown: () => 10, isGroupKind: () => false, reduce });
  const ids = (set: Iterable<string>) => [...set].sort();
  const sources = (edges: { edges: CxEdge[] }[]) => edges.map((e) => e.edges[0].id).sort();

  it('leaves out an edge that a longer path of the same kind implies', () => {
    const v = build(() => true);
    expect(sources(v.implied)).toEqual(['ac']);
    // `ad` has another kind than the path from a to d, so it stays.
    expect(sources(v.edges)).toEqual(['ab', 'ad', 'bc', 'cd', 'cy', 'xb']);
  });

  it('reduces only the kinds it is asked to', () => {
    expect(build((kind) => kind === 'note').implied).toEqual([]);
    expect(build().implied).toEqual([]);
  });

  it('keeps every node reachable when edges form a cycle', () => {
    const cycle: CxEdge[] = [
      { id: 'ab', from: 'a', to: 'b', kind: 'flow' },
      { id: 'bc', from: 'b', to: 'c', kind: 'flow' },
      { id: 'ac', from: 'a', to: 'c', kind: 'flow' },
      { id: 'cb', from: 'c', to: 'b', kind: 'flow' },
    ];
    const v = build(() => true, cycle);
    expect(v.implied.length).toBe(1);
    expect(ids(traceView(v, 'a', 'chain').nodes)).toEqual(['a', 'b', 'c']);
  });

  it('traces a number of steps in either direction', () => {
    const v = build();
    const one = traceView(v, 'b', 1);
    expect(ids(one.nodes)).toEqual(['a', 'b', 'c', 'x']);
    expect(ids(one.edges.values()).length).toBe(3);
    expect(ids(traceView(v, 'b', 2).nodes)).toEqual(['a', 'b', 'c', 'd', 'x', 'y']);
  });

  it('traces the chain upstream and downstream, not sideways', () => {
    const v = build();
    const t = traceView(v, 'd', 'chain');
    // y is downstream of c, but neither upstream nor downstream of d.
    expect(ids(t.nodes)).toEqual(['a', 'b', 'c', 'd', 'x']);
    expect(t.edges.has(v.edges.find((e) => e.edges[0].id === 'cy')!.id)).toBeFalse();
    expect(traceView(v, 'e', 'chain').nodes.size).toBe(1);
  });

  it('traces from everything inside an open group', () => {
    const v = buildViewGraph(nodes, edges, { expanded: new Set(['step']), shown: () => 10, isGroupKind: () => false });
    const t = traceView(v, 'step', 1);
    expect(ids(t.core)).toEqual(['step', 't1', 't2', 't3']);
    expect(ids(t.nodes)).toEqual(['out', 'plan', 'step', 't1', 't2', 't3']);
  });

  it('isolates the kept nodes, the groups around them and the edges between them', () => {
    const v = buildViewGraph(nodes, edges, { expanded: new Set(['step']), shown: () => 10, isGroupKind: () => false });
    const cut = isolateView(v, traceView(v, 'out', 'chain').nodes);
    expect(cut.nodes.map((n) => n.id)).toEqual(['plan', 'step', 't1', 'out']);
    expect(cut.edges.map((e) => e.from + '>' + e.to).sort()).toEqual(['plan>t1', 't1>out']);
    expect(cut.rep.has('t2')).toBeFalse();
    expect(cut.byId.has('t3')).toBeFalse();
  });
});
