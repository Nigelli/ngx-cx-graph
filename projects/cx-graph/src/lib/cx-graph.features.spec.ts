import { Component, signal, viewChild } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { CxGraphComponent } from './cx-graph.component';
import { layeredLayout } from './layout/layered';
import { CxLayoutEngine, CxLayoutInput } from './layout/layout';
import {
  CxBackgroundClickEvent,
  CxEdge,
  CxEdgeClickEvent,
  CxEdgeType,
  CxNode,
  CxNodeType,
  CxViewportEvent,
} from './model';
import { CxNodeDetailDirective } from './templates';

const NODES: CxNode[] = [
  { id: 'a', kind: 'note', label: 'Alpha', data: { sub: 'has a subtitle' } },
  { id: 'b', kind: 'note', label: 'Beta' },
  { id: 'g', kind: 'box', label: 'Gamma' },
  { id: 'c1', kind: 'tool', parent: 'g', label: 'call_one' },
  { id: 'c2', kind: 'tool', parent: 'g', label: 'call_two' },
  { id: 'c3', kind: 'tool', parent: 'g', label: 'call_three' },
  { id: 'd', kind: 'note', label: 'Delta' },
];
const EDGES: CxEdge[] = [
  { id: 'ab', from: 'a', to: 'b', kind: 'flow' },
  { id: 'bc1', from: 'b', to: 'c1', kind: 'flow', label: 'first' },
  { id: 'bc2', from: 'b', to: 'c2', kind: 'flow' },
  { id: 'c1d', from: 'c1', to: 'd', kind: 'flow' },
  { id: 'order', from: 'a', to: 'g', kind: 'order' },
  { id: 'ghost', from: 'a', to: 'nowhere', kind: 'flow' },
  { id: 'inner', from: 'g', to: 'c1', kind: 'flow' },
];
const NODE_TYPES: Record<string, CxNodeType<any>> = {
  note: { label: 'Note', subtitle: (n) => n.data?.sub, detail: (n) => [{ label: 'Id', value: n.id }] },
  box: { label: 'Box', group: true },
  tool: { label: 'Tool', mono: true },
};
const EDGE_TYPES: Record<string, CxEdgeType> = { flow: { label: 'Flow' }, order: { label: 'Order', render: false } };

@Component({
  imports: [CxGraphComponent, CxNodeDetailDirective],
  template: `
    <div style="width: 900px; height: 600px" [style.display]="shown() ? 'block' : 'none'">
      <cx-graph
        [nodes]="nodes()"
        [edges]="edges()"
        [nodeTypes]="nodeTypes()"
        [edgeTypes]="edgeTypes()"
        [defaultNodeType]="defaultNodeType()"
        [defaultEdgeType]="defaultEdgeType()"
        [layout]="engine"
        [layoutStability]="stability()"
        [revealOnExpand]="revealMode()"
        [legendPosition]="legendPosition()"
        [cardRelations]="relations()"
        [(selected)]="selected"
        [(hiddenEdgeKinds)]="hidden"
        (cxEdgeClick)="edgeClicks.push($event)"
        (cxViewportChange)="moves.push($event)"
        (cxInteraction)="interactions.push($event)"
        (cxBackgroundClick)="backgrounds.push($event)"
      >
        <ng-template cxNodeDetail="note" [mode]="detailMode()" let-fields="fields">
          <i class="host-detail">{{ fields.length }} fields</i>
        </ng-template>
      </cx-graph>
    </div>
  `,
})
class HostComponent {
  readonly graph = viewChild.required(CxGraphComponent);
  readonly shown = signal(true);
  readonly nodes = signal(NODES);
  readonly edges = signal(EDGES);
  readonly nodeTypes = signal(NODE_TYPES);
  readonly edgeTypes = signal(EDGE_TYPES);
  readonly defaultNodeType = signal<CxNodeType<any> | null>(null);
  readonly defaultEdgeType = signal<CxEdgeType | null>(null);
  readonly stability = signal<'full' | 'preserve'>('full');
  readonly revealMode = signal<'none' | 'keep-header' | 'fit-group'>('keep-header');
  readonly legendPosition = signal<'overlay-left' | 'overlay-right' | 'side'>('overlay-left');
  readonly relations = signal<'count' | 'list'>('count');
  readonly detailMode = signal<'replace' | 'append'>('replace');
  readonly selected = signal<string | null>(null);
  readonly hidden = signal<ReadonlySet<string>>(new Set());
  readonly edgeClicks: CxEdgeClickEvent[] = [];
  readonly moves: CxViewportEvent[] = [];
  readonly interactions: string[] = [];
  readonly backgrounds: CxBackgroundClickEvent[] = [];
  readonly calls: CxLayoutInput[] = [];
  readonly engine: CxLayoutEngine = {
    layout: (input) => {
      this.calls.push(input);
      return layeredLayout(input);
    },
  };
}

describe('CxGraphComponent 0.2', () => {
  let fixture: ComponentFixture<HostComponent>;
  let host: HostComponent;
  let el: HTMLElement;
  let warn: jasmine.Spy;

  const q = <T extends HTMLElement = HTMLElement>(sel: string) => el.querySelector<T>(sel);
  const all = (sel: string) => [...el.querySelectorAll<HTMLElement>(sel)];
  const node = (id: string) => q(`[data-cx-id="${id}"]`)!;
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const settle = async () => {
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  };
  const box = (target: HTMLElement) => target.getBoundingClientRect();
  const viewport = () => q('.cx-viewport')!;
  const wheel = (deltaX: number, deltaY = 0) =>
    viewport().dispatchEvent(new WheelEvent('wheel', { deltaX, deltaY, bubbles: true, cancelable: true }));
  /** Where a node or group is in the graph, rounded to a hundredth of a pixel. */
  const place = (id: string) => {
    const transform = node(id).style.transform || node(id).closest<HTMLElement>('.cx-group')!.style.transform;
    return (transform.match(/-?[\d.]+/g) ?? []).map((v) => Math.round(+v * 100) / 100);
  };
  const lastCall = () => host.calls[host.calls.length - 1];

  beforeEach(async () => {
    warn = spyOn(console, 'warn');
    fixture = TestBed.createComponent(HostComponent);
    host = fixture.componentInstance;
    el = fixture.nativeElement;
    document.body.appendChild(el);
    await settle();
    await sleep(80);
  });

  afterEach(() => el.remove());

  // ---- 1. Sizing and clipping

  it('makes a node with a subtitle tall enough to show it', () => {
    expect(node('a').style.height).toBe('96px');
    expect(node('b').style.height).toBe('76px');
    expect(node('c1').style.height).toBe('56px');
    const a = node('a');
    expect(a.scrollHeight).toBeLessThanOrEqual(a.clientHeight + 1);
    expect(box(a.querySelector<HTMLElement>('.cx-node__sub')!).bottom).toBeLessThanOrEqual(box(a).bottom);
  });

  it('sizes and clamps the title by titleLines and the subtitle by subtitleLines', async () => {
    host.nodeTypes.set({ ...NODE_TYPES, note: { ...NODE_TYPES['note'], titleLines: 3, subtitleLines: 2 } });
    await settle();
    expect(node('a').style.height).toBe(76 + 17 + 4 + 32 + 'px');
    expect(node('b').style.height).toBe('93px');
    expect(node('a').style.getPropertyValue('--cx-title-lines')).toBe('3');
    expect(getComputedStyle(node('a').querySelector('.cx-node__title')!).webkitLineClamp).toBe('3');
    expect(getComputedStyle(node('a').querySelector('.cx-node__sub')!).webkitLineClamp).toBe('2');
  });

  it('warns once per kind in dev mode when content is higher than its box', async () => {
    host.nodeTypes.set({ ...NODE_TYPES, tool: { ...NODE_TYPES['tool'], size: { width: 240, height: 24 } } });
    await settle();
    await sleep(20);
    const hits = warn.calls.allArgs().filter((a) => String(a[0]).includes('content of "tool" nodes'));
    expect(hits.length).toBe(1);
  });

  // ---- 2. Expand

  const expandAtTheEdge = async () => {
    await host.graph().toggle('g', false);
    await settle();
    await sleep(320);
    // Push the collapsed group against the right edge of the view.
    wheel(-(box(viewport()).right - 60 - box(node('g')).left));
    await settle();
    await host.graph().toggle('g', true);
    await settle();
    await sleep(320);
    return { group: box(q('.cx-group--open')!), view: box(viewport()) };
  };

  it('pans an opened group into view', async () => {
    const { group, view } = await expandAtTheEdge();
    expect(group.right).toBeLessThanOrEqual(view.right);
    expect(group.left).toBeGreaterThanOrEqual(view.left);
  });

  it('leaves the view alone with revealOnExpand none', async () => {
    host.revealMode.set('none');
    await settle();
    const { group, view } = await expandAtTheEdge();
    expect(group.right).toBeGreaterThan(view.right);
  });

  it('zooms out to show a whole group with revealOnExpand fit-group', async () => {
    host.revealMode.set('fit-group');
    host.nodes.set([
      ...NODES,
      ...Array.from({ length: 30 }, (_, i) => ({ id: 'x' + i, kind: 'tool', parent: 'big', label: 'x' + i })),
      { id: 'big', kind: 'box', label: 'Big' },
    ]);
    await settle();
    host.graph().zoomAt(1.5);
    const before = host.graph().zoom();
    await host.graph().toggle('big', true);
    await settle();
    await sleep(320);
    expect(host.graph().zoom()).toBeLessThan(before);
  });

  // ---- 3. Legend

  it('keeps the opening fit clear of an open overlay legend', () => {
    const left = Math.min(...all('.cx-node, .cx-group').map((n) => box(n).left));
    expect(left).toBeGreaterThanOrEqual(box(q('.cx-legend')!).right);
  });

  it('gives the legend its own column with legendPosition side', async () => {
    host.legendPosition.set('side');
    await settle();
    await sleep(50);
    expect(q('.cx-viewport .cx-legend')).toBeNull();
    const side = q('.cx-legend--side')!;
    expect(box(viewport()).right).toBeLessThanOrEqual(box(side).left + 1);
    host.legendPosition.set('overlay-right');
    await settle();
    expect(q('.cx-viewport .cx-legend--right')).toBeTruthy();
  });

  // ---- 4. Stable layout

  it('keeps nodes in place when the graph grows, with layoutStability preserve', async () => {
    host.stability.set('preserve');
    await settle();
    const before = ['a', 'b', 'g', 'c1', 'd'].map(place);
    host.nodes.set([...NODES, { id: 'e', kind: 'note', label: 'Epsilon' }, { id: 'c4', kind: 'tool', parent: 'g', label: 'four' }]);
    host.edges.set([...EDGES, { from: 'd', to: 'e', kind: 'flow' }]);
    await settle();
    expect(lastCall().previous?.has('a')).toBeTrue();
    expect(node('e')).toBeTruthy();
    expect(['a', 'b', 'g', 'c1', 'd'].map(place)).toEqual(before);
  });

  it('does not hand the engine a previous layout by default', async () => {
    host.nodes.set([...NODES, { id: 'e', kind: 'note', label: 'Epsilon' }]);
    await settle();
    expect(lastCall().previous).toBeUndefined();
  });

  // ---- 5. Edge badges and relations

  it('opens the list of merged edges from a badge and reveals the one picked', async () => {
    await host.graph().toggle('g', false);
    await settle();
    const badges = all('.cx-edge__badge');
    expect(badges.length).toBe(1);
    expect(badges[0].tagName).toBe('BUTTON');
    expect(badges[0].getAttribute('tabindex')).toBe('0');
    badges[0].click();
    await settle();
    expect(host.edgeClicks[0].edges.map((e) => e.id)).toEqual(['bc1', 'bc2']);
    const items = all('.cx-edge-list__item');
    expect(items.length).toBe(2);
    expect(items[0].textContent).toContain('first');
    expect(items[0].textContent).toContain('Beta → call_one');
    items[0].click();
    await settle();
    expect(host.edgeClicks[1].edges.map((e) => e.id)).toEqual(['bc1']);
    expect(host.selected()).toBe('c1');
    expect(node('c1')).toBeTruthy();
    expect(q('.cx-edge-list')).toBeNull();
  });

  it('closes the edge list with Escape', async () => {
    await host.graph().toggle('g', false);
    await settle();
    q('.cx-edge__badge')!.click();
    await settle();
    q('.cx-edge-list__item')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await settle();
    expect(q('.cx-edge-list')).toBeNull();
  });

  it('lists relations as links with cardRelations list', async () => {
    host.selected.set('b');
    await settle();
    expect(q('.cx-card__links')).toBeNull();
    host.relations.set('list');
    await settle();
    const links = all('.cx-card .cx-link');
    expect(links.map((l) => l.textContent!.trim())).toEqual(['Flow from Alpha', 'Flow to call_one', 'Flow to call_two']);
    links[2].click();
    await settle();
    expect(host.selected()).toBe('c2');
  });

  // ---- 6. Layout-only edges

  it('lays out but does not draw edges of a kind with render false', async () => {
    expect(all('.cx-edge').length).toBe(4);
    expect(lastCall().edges.length).toBe(5);
    expect(all('.cx-legend__edge').map((b) => b.textContent!.trim())).toEqual(['Flow']);
    host.hidden.set(new Set(['order']));
    await settle();
    expect(lastCall().edges.length).toBe(5);
    host.selected.set('a');
    await settle();
    expect(q('.cx-card')!.textContent).toContain('2 outgoing');
  });

  // ---- 7. Undeclared kinds

  it('uses the default types for undeclared kinds', async () => {
    host.defaultEdgeType.set({ layout: false, dash: [2, 4] });
    host.defaultNodeType.set({ border: 'dashed' });
    host.nodes.set([...NODES, { id: 'u', kind: 'surprise', label: 'Unknown' }]);
    host.edges.set([...EDGES, { id: 'odd', from: 'a', to: 'd', kind: 'side_channel' }]);
    await settle();
    const odd = lastCall().edges.find((e) => e.id.endsWith('side_channel'))!;
    expect(odd.constraint).toBeFalse();
    expect(lastCall().edges.find((e) => e.id.endsWith('flow'))!.constraint).toBeTrue();
    expect(node('u').classList.contains('cx-node--dashed')).toBeTrue();
    expect(all('.cx-legend__edge').map((b) => b.textContent!.trim())).toEqual(['Flow', 'Side channel']);
    expect(warn.calls.allArgs().some((a) => String(a[0]).includes('no node type registered'))).toBeFalse();
  });

  // ---- 8. Detail template

  it('hands the fields to a detail template and can append it to them', async () => {
    host.selected.set('a');
    await settle();
    expect(q('.cx-card .host-detail')!.textContent).toBe('1 fields');
    expect(q('.cx-card .cx-field')).toBeNull();
    host.detailMode.set('append');
    await settle();
    expect(q('.cx-card .cx-field')!.textContent).toContain('Id');
    expect(q('.cx-card .host-detail')).toBeTruthy();
  });

  // ---- 9. Viewport and interaction

  it('reports viewport changes with their source', async () => {
    host.moves.length = 0;
    wheel(40, 10);
    await sleep(200);
    expect(host.moves.length).toBe(1);
    expect(host.moves[0].source).toBe('user');
    host.graph().zoomAt(0.5);
    await settle();
    await sleep(260);
    expect(host.moves.length).toBe(2);
    expect(host.moves[1]).toEqual(jasmine.objectContaining({ k: 0.5, source: 'api' }));
  });

  it('reports when the user starts and stops interacting', async () => {
    expect(host.graph().interacting()).toBeFalse();
    wheel(10);
    expect(host.graph().interacting()).toBeTrue();
    fixture.detectChanges();
    expect(host.interactions).toEqual(['start']);
    await sleep(700);
    await settle();
    expect(host.interactions).toEqual(['start', 'end']);
    host.selected.set('a');
    await settle();
    expect(host.graph().interacting()).toBeTrue();
  });

  // ---- 10. Background click

  it('emits cxBackgroundClick for a click on empty canvas', () => {
    const v = box(viewport());
    const at = { clientX: v.right - 5, clientY: v.top + 5, pointerId: 1, button: 0, bubbles: true };
    viewport().dispatchEvent(new PointerEvent('pointerdown', at));
    viewport().dispatchEvent(new PointerEvent('pointerup', at));
    expect(host.backgrounds.length).toBe(1);
    expect(Math.round(host.backgrounds[0].point.x)).toBe(Math.round(v.width - 5));
    node('a').dispatchEvent(new PointerEvent('pointerdown', at));
    node('a').dispatchEvent(new PointerEvent('pointerup', at));
    expect(host.backgrounds.length).toBe(1);
  });

  // ---- 11. reveal()

  it('waits in reveal() for a node that arrives later', async () => {
    let done: boolean | undefined;
    void host.graph().reveal('late').then((ok) => (done = ok));
    await settle();
    expect(done).toBeUndefined();
    host.nodes.set([...NODES, { id: 'late', kind: 'tool', parent: 'g', label: 'late' }]);
    await settle();
    await sleep(0);
    expect(done).toBeTrue();
    expect(host.selected()).toBe('late');
  });

  it('resolves an earlier reveal() to false when another takes over', async () => {
    const first = host.graph().reveal('never');
    const second = host.graph().reveal('d');
    expect(await first).toBeFalse();
    expect(await second).toBeTrue();
  });

  it('centres in reveal() once a hidden graph is shown', async () => {
    await host.graph().toggle('g', false);
    host.shown.set(false);
    await settle();
    await sleep(60);
    let done: boolean | undefined;
    void host.graph().reveal('c2').then((ok) => (done = ok));
    await settle();
    await sleep(20);
    expect(done).toBeUndefined();
    host.shown.set(true);
    await settle();
    await sleep(60);
    await settle();
    await sleep(320);
    expect(done).toBeTrue();
    const n = box(node('c2'));
    const v = box(viewport());
    expect(Math.abs(n.left + n.width / 2 - (v.left + v.width / 2))).toBeLessThan(2);
  });

  // ---- 12. Dropped edges

  it('lists the edges it could not draw and warns about them', () => {
    const dropped = host.graph().droppedEdges();
    expect(dropped.map((d) => [d.edge.id, d.reason])).toEqual([
      ['ghost', 'unknown-end'],
      ['inner', 'ancestor'],
    ]);
    const lines = warn.calls.allArgs().map((a) => String(a[0]));
    expect(lines.some((l) => l.includes('1 edge(s) with an end that is not a node') && l.includes('ghost'))).toBeTrue();
    expect(lines.some((l) => l.includes('one end inside the other'))).toBeTrue();
  });

  // ---- 13. Type objects

  it('lays out again only when a type change can move something', async () => {
    const count = host.calls.length;
    host.nodeTypes.set({ ...NODE_TYPES });
    host.edgeTypes.set({ ...EDGE_TYPES });
    await settle();
    expect(host.calls.length).toBe(count);
    host.nodeTypes.set({ ...NODE_TYPES, note: { ...NODE_TYPES['note'], label: 'Memo' } });
    host.edgeTypes.set({ ...EDGE_TYPES, flow: { label: 'Flow', tone: 'danger' } });
    await settle();
    expect(host.calls.length).toBe(count);
    expect(node('b').textContent).toContain('Memo');
    host.nodeTypes.set({ ...NODE_TYPES, note: { ...NODE_TYPES['note'], size: { width: 200, height: 60 } } });
    await settle();
    expect(host.calls.length).toBe(count + 1);
    host.edgeTypes.set({ ...EDGE_TYPES, flow: { label: 'Flow', layout: false } });
    await settle();
    expect(host.calls.length).toBe(count + 2);
  });
});
