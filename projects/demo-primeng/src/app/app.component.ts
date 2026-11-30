import { Component, OnDestroy, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ButtonModule } from 'primeng/button';
import { SelectButtonModule } from 'primeng/selectbutton';
import { TagModule } from 'primeng/tag';
import { ToggleSwitchModule } from 'primeng/toggleswitch';
import { CxDirection, CxEdge, CxGraphComponent, CxGraphHooks, CxIconDirective, CxNode } from 'ngx-cx-graph';
import { PIPELINE_EDGES, PIPELINE_EDGE_TYPES, PIPELINE_NODES, PIPELINE_NODE_TYPES, RUN_ORDER } from './pipeline';

@Component({
  selector: 'app-root',
  imports: [FormsModule, ButtonModule, SelectButtonModule, TagModule, ToggleSwitchModule, CxGraphComponent, CxIconDirective],
  templateUrl: './app.component.html',
  styleUrl: './app.component.scss',
})
export class AppComponent implements OnDestroy {
  readonly nodes = signal<CxNode[]>(PIPELINE_NODES);
  readonly edges = signal<CxEdge[]>(PIPELINE_EDGES);
  private added = 0;
  readonly nodeTypes = PIPELINE_NODE_TYPES;
  readonly edgeTypes = PIPELINE_EDGE_TYPES;

  readonly directions = [
    { label: 'Top down', value: 'DOWN' },
    { label: 'Left to right', value: 'RIGHT' },
  ];
  direction: CxDirection = 'DOWN';
  dark = false;
  readonly running = signal(false);
  readonly last = signal('');
  private timer: ReturnType<typeof setInterval> | undefined;

  readonly hooks: CxGraphHooks = {
    navigate: (e) => this.last.set(`${e.action.label} → ${e.node.label}`),
  };

  setDark(on: boolean): void {
    document.documentElement.classList.toggle('app-dark', on);
  }

  /** Replays a run by replacing the nodes input, as a live feed would. */
  run(): void {
    clearInterval(this.timer);
    this.running.set(true);
    this.patch(() => 'queued');
    let tick = 0;
    this.timer = setInterval(() => {
      const started = RUN_ORDER[tick]?.[0];
      const ended = RUN_ORDER[tick - 1];
      this.patch((n) => (n.id === started ? 'running' : n.id === ended?.[0] ? ended[1] : n.status));
      if (++tick > RUN_ORDER.length) {
        clearInterval(this.timer);
        this.running.set(false);
      }
    }, 450);
  }

  /**
   * Adds an export job and its dataset, as a live feed would. The graph has
   * `layoutStability="preserve"`, so what is on screen stays where it is.
   */
  grow(): void {
    const i = ++this.added;
    const job = 'job-export-' + i;
    const out = 'ds-export-' + i;
    this.nodes.update((list) => [
      ...list,
      { id: job, kind: 'job', parent: 's-serve', label: 'export_' + i, status: 'queued', data: { schedule: '0 5 * * *', duration: 'Not run yet' } },
      { id: out, kind: 'dataset', parent: 's-serve', label: 'export_' + i, status: 'queued', data: { schema: 'exports.export_' + i, freshness: 'Daily by 06:00' } },
    ]);
    this.edges.update((list) => [
      ...list,
      { from: i % 2 ? 'ds-rev' : 'ds-funnel', to: job, kind: 'reads' },
      { from: job, to: out, kind: 'writes' },
    ]);
  }

  private patch(next: (n: CxNode) => string | undefined): void {
    this.nodes.update((list) => list.map((n) => (n.kind === 'stage' ? n : { ...n, status: next(n) })));
  }

  ngOnDestroy(): void {
    clearInterval(this.timer);
  }
}
