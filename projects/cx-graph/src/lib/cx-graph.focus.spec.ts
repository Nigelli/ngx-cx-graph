import { Component, signal, viewChild } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { CxGraphComponent } from './cx-graph.component';
import { CxEdge, CxNode } from './model';
import { CxTraceScope } from './view-graph';

const NODES: CxNode[] = ['a', 'b', 'c', 'd', 'x', 'y', 'e'].map((id) => ({ id, kind: 'note', label: 'Node ' + id }));
const EDGES: CxEdge[] = [
  { id: 'ab', from: 'a', to: 'b', kind: 'flow' },
  { id: 'bc', from: 'b', to: 'c', kind: 'flow' },
  { id: 'cd', from: 'c', to: 'd', kind: 'flow' },
  { id: 'ac', from: 'a', to: 'c', kind: 'flow' },
  { id: 'xb', from: 'x', to: 'b', kind: 'flow' },
  { id: 'cy', from: 'c', to: 'y', kind: 'flow' },
];

@Component({
  imports: [CxGraphComponent],
  template: `
    <div style="width: 900px; height: 600px">
      <cx-graph
        [nodes]="nodes"
        [edges]="edges"
        [trace]="trace()"
        [reduce]="reduce()"
        [isolateScope]="scope()"
        [isolateAction]="action()"
        [(isolated)]="isolated"
        [(selected)]="selected"
      />
    </div>
  `,
})
class HostComponent {
  readonly graph = viewChild.required(CxGraphComponent);
  readonly nodes = NODES;
  readonly edges = EDGES;
  readonly trace = signal<'neighbours' | CxTraceScope>('neighbours');
  readonly reduce = signal<boolean | readonly string[]>(false);
  readonly scope = signal<CxTraceScope>('chain');
  readonly action = signal(true);
  readonly isolated = signal<string | null>(null);
  readonly selected = signal<string | null>(null);
}

describe('CxGraphComponent tracing, isolation and reduction', () => {
  let fixture: ComponentFixture<HostComponent>;
  let host: HostComponent;
  let el: HTMLElement;

  const all = (sel: string) => [...el.querySelectorAll<HTMLElement>(sel)];
  const shown = () => all('.cx-node').map((n) => n.dataset['cxId']!).sort();
  const lit = () => all('.cx-node:not(.cx-dim)').map((n) => n.dataset['cxId']!).sort();
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const settle = async () => {
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  };
  const world = () => el.querySelector<HTMLElement>('.cx-world')!.style.transform;
  const cardButton = (text: string) =>
    all('.cx-card__foot .cx-btn').find((b) => b.textContent!.trim() === text) as HTMLButtonElement | undefined;

  beforeEach(async () => {
    fixture = TestBed.createComponent(HostComponent);
    host = fixture.componentInstance;
    el = fixture.nativeElement;
    document.body.appendChild(el);
    await settle();
    await sleep(80);
  });

  afterEach(() => el.remove());

  it('lights the neighbours of the pinned node by default', async () => {
    host.selected.set('b');
    await settle();
    expect(lit()).toEqual(['a', 'b', 'c', 'x']);
    expect(all('.cx-edges g.cx-strong').length).toBe(3);
  });

  it('lights everything upstream and downstream with trace chain', async () => {
    host.trace.set('chain');
    host.selected.set('b');
    await settle();
    expect(lit()).toEqual(['a', 'b', 'c', 'd', 'x', 'y']);
    host.selected.set('d');
    await settle();
    expect(lit()).toEqual(['a', 'b', 'c', 'd', 'x']);
    // Every edge but the one to y is on a path to d.
    expect(all('.cx-edges g.cx-strong').length).toBe(5);
  });

  it('draws the emphasised edges last, so they lie on top', async () => {
    host.selected.set('y');
    await settle();
    const groups = all('.cx-edges g');
    expect(groups[groups.length - 1].classList.contains('cx-strong')).toBeTrue();
    expect(groups[0].classList.contains('cx-dim')).toBeTrue();
  });

  it('shows only the chain of the isolated node, and says so', async () => {
    host.isolated.set('d');
    await settle();
    expect(shown()).toEqual(['a', 'b', 'c', 'd', 'x']);
    expect(all('.cx-edges g').length).toBe(5);
    expect(el.querySelector('.cx-isolate')!.textContent).toContain('Connections of Node d');
    expect(el.querySelector('.cx-node.cx-isolated')!.getAttribute('data-cx-id')).toBe('d');
    expect(host.graph().visibleCount()).toBe(5);
  });

  it('isolates by a number of steps with isolateScope', async () => {
    host.scope.set(1);
    host.isolated.set('d');
    await settle();
    expect(shown()).toEqual(['c', 'd']);
  });

  it('goes back to the whole graph and the old view', async () => {
    const before = world();
    const full = shown();
    host.graph().isolate('y');
    await settle();
    expect(world()).not.toBe(before);
    el.querySelector<HTMLButtonElement>('.cx-isolate .cx-btn')!.click();
    await settle();
    expect(host.isolated()).toBeNull();
    expect(shown()).toEqual(full);
    expect(world()).toBe(before);
    expect(el.querySelector('.cx-isolate')).toBeNull();
  });

  it('offers to isolate from the detail card, unless isolateAction is off', async () => {
    host.selected.set('y');
    await settle();
    cardButton('Isolate')!.click();
    await settle();
    expect(host.isolated()).toBe('y');
    expect(shown()).toEqual(['a', 'b', 'c', 'x', 'y']);
    host.selected.set('y');
    await settle();
    expect(cardButton('Show all')).toBeDefined();
    host.action.set(false);
    await settle();
    expect(cardButton('Show all')).toBeUndefined();
  });

  it('leaves isolation to reveal a node that is not part of it', async () => {
    host.isolated.set('d');
    await settle();
    const done = host.graph().reveal('e');
    await settle();
    expect(await done).toBeTrue();
    expect(host.isolated()).toBeNull();
    expect(shown()).toContain('e');
  });

  it('leaves isolation with Escape', async () => {
    host.isolated.set('d');
    await settle();
    el.querySelector('.cx-viewport')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await settle();
    expect(host.isolated()).toBeNull();
  });

  it('hides implied edges with reduce and counts them', async () => {
    expect(all('.cx-edges g').length).toBe(6);
    host.reduce.set(true);
    await settle();
    expect(all('.cx-edges g').length).toBe(5);
    expect(host.graph().impliedCount()).toBe(1);
    expect(el.querySelector('.cx-toolbar__status')!.textContent).toContain('1 implied edge hidden');
    host.reduce.set(['other']);
    await settle();
    expect(all('.cx-edges g').length).toBe(6);
  });
});
