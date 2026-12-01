import { NgTemplateOutlet } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  Injector,
  TemplateRef,
  afterNextRender,
  computed,
  contentChild,
  contentChildren,
  effect,
  inject,
  input,
  isDevMode,
  model,
  output,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import {
  CX_DEFAULT_LABELS,
  CX_DEFAULT_STATUS_TONES,
  CX_GRAPH_CONFIG,
  cxDefaultStatus,
  cxHumanize,
} from './config';
import { edgeGeometry } from './geometry';
import { CX_ICONS } from './icons';
import { layeredLayout } from './layout/layered';
import {
  CX_DEFAULT_LAYOUT_OPTIONS,
  CxLayoutEngine,
  CxLayoutNode,
  CxLayoutOptions,
  CxLayoutResult,
  CxPoint,
  CxRect,
} from './layout/layout';
import {
  CxAction,
  CxBackgroundClickEvent,
  CxDirection,
  CxDroppedEdge,
  CxEdge,
  CxEdgeClickEvent,
  CxEdgeType,
  CxField,
  CxGraphHooks,
  CxGraphLabels,
  CxGraphPatch,
  CxNavigateEvent,
  CxNode,
  CxNodeTemplateContext,
  CxNodeType,
  CxStatus,
  CxTone,
  CxViewportEvent,
} from './model';
import { CxIconDirective, CxNodeBodyDirective, CxNodeDetailDirective } from './templates';
import {
  CxTrace,
  CxTraceScope,
  CxViewGraph,
  CxViewNode,
  ancestorsOf,
  buildHierarchy,
  buildViewGraph,
  defaultExpanded,
  isolateView,
  traceView,
} from './view-graph';

interface Scene {
  view: CxViewGraph;
  layout: CxLayoutResult;
}

interface SummaryPart {
  color: string;
  pct: number;
}

/** Everything the template needs to draw one node, group or stub. */
export interface CxNodeVm {
  id: string;
  role: 'node' | 'group' | 'more';
  node: CxNode;
  type: CxNodeType<any>;
  x: number;
  y: number;
  w: number;
  h: number;
  style: string;
  kindLabel: string;
  icon: string | undefined;
  title: string;
  sub: string | undefined;
  /** The kind label without the node's reference. */
  typeLabel: string;
  status: CxStatus | undefined;
  tone: CxTone;
  filled: boolean;
  aria: string;
  expanded: boolean;
  total: number;
  remaining: number;
  noun: string;
  summaryParts: SummaryPart[];
  summaryText: string;
  ctx: CxNodeTemplateContext<any>;
  body: TemplateRef<CxNodeTemplateContext<any>> | undefined;
}

interface EdgeVm {
  id: string;
  from: string;
  to: string;
  kind: string;
  d: string;
  head: string;
  mid: CxPoint;
  color: string;
  width: number;
  dash: string | null;
  badge: string | undefined;
  count: number;
}

interface EdgeListVm {
  id: string;
  kind: string;
  kindLabel: string;
  color: string;
  x: number;
  y: number;
  items: { edge: CxEdge; from: string; to: string; target: string }[];
}

interface RelationVm {
  key: string;
  /** The node at the other end. */
  id: string;
  text: string;
  count: number;
  color: string;
}

interface PendingReveal {
  id: string;
  resolve: (done: boolean) => void;
  /** True once the groups around the node are open and only the centring is left. */
  started: boolean;
  timer?: ReturnType<typeof setTimeout>;
}

interface CardVm {
  vm: CxNodeVm;
  pinned: boolean;
  x: number;
  y: number;
  width: number;
  fields: CxField[];
  detail: TemplateRef<CxNodeTemplateContext<any>> | undefined;
  actions: CxAction[];
  incoming: number;
  outgoing: number;
  /** Set when the card lists its relations instead of counting them. */
  relations: RelationVm[] | null;
  ctx: CxNodeTemplateContext<any>;
}

const TOGGLE_ACTION = 'cx:toggle';
const ISOLATE_ACTION = 'cx:isolate';
/** Above this many edges on screen, edges at rest are drawn fainter. */
const DENSE_ABOVE = 80;
const CARD_WIDTH = 340;
const DEFAULT_SIZE = { width: 240, height: 76 };
const MONO_SIZE = { width: 240, height: 56 };
const GROUP_SIZE = { width: 280, height: 112 };
const MORE_SIZE = { width: 240, height: 44 };
const CULL_ABOVE = 300;
const LEGEND_COLUMN = 244;
/** How long `reveal()` waits for a node that is not in the graph yet. */
const REVEAL_WAIT = 5000;
const NO_INSETS = { left: 0, right: 0 };

function toneVar(tone: CxTone, part: 'tint' | 'text' | 'line'): string {
  return `var(--cx-${tone}-${part}, var(--cxd-${tone}-${part}, var(--cxd-basic-${part})))`;
}

function isThenable<T>(v: unknown): v is PromiseLike<T> {
  return !!v && typeof (v as PromiseLike<T>).then === 'function';
}

/**
 * An explorable graph: pan and zoom, collapsible groups, a detail card on
 * hover or pin, edge filtering, search and a minimap. It knows nothing
 * about the host application. Node and edge kinds, icons, colours and
 * navigation all come from the host.
 */
@Component({
  selector: 'cx-graph',
  standalone: true,
  imports: [NgTemplateOutlet],
  templateUrl: './cx-graph.component.html',
  styleUrl: './cx-graph.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class: 'cx-graph',
    '[class.cx-graph--panning]': 'panning()',
    '[class.cx-graph--dense]': 'dense()',
    '[class.cx-graph--still]': '!animate()',
    '[class.cx-graph--gliding]': 'gliding()',
  },
})
export class CxGraphComponent {
  private readonly config = inject(CX_GRAPH_CONFIG, { optional: true }) ?? {};
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);

  // ---- Data
  readonly nodes = input<readonly CxNode[]>([]);
  readonly edges = input<readonly CxEdge[]>([]);
  /** Node types for this graph. Merged over the ones from `provideCxGraph`. */
  readonly nodeTypes = input<Record<string, CxNodeType<any>>>({});
  readonly edgeTypes = input<Record<string, CxEdgeType>>({});
  /** Type for node kinds that are not in `nodeTypes`. */
  readonly defaultNodeType = input<CxNodeType<any> | null>(null);
  /** Type for edge kinds that are not in `edgeTypes`. */
  readonly defaultEdgeType = input<CxEdgeType | null>(null);
  readonly hooks = input<CxGraphHooks<any>>({});

  // ---- Layout
  readonly direction = input<CxDirection>('RIGHT');
  readonly layout = input<CxLayoutEngine | null>(null);
  readonly layoutOptions = input<Partial<Omit<CxLayoutOptions, 'direction'>>>({});
  /**
   * `full` lays the graph out from scratch on every change. `preserve` asks
   * the layout engine to keep what is on screen where it is when the data
   * changes, and keeps the view on the node nearest its centre.
   */
  readonly layoutStability = input<'full' | 'preserve'>('full');
  /**
   * What the view does when a group opens. `none`: the group's header stays
   * where it is. `keep-header`: the same, then the view pans as little as
   * needed to show the group. `fit-group`: the view also zooms out when the
   * group is larger than the view.
   */
  readonly revealOnExpand = input<'none' | 'keep-header' | 'fit-group'>('keep-header');
  /** Groups nested less deep than this start expanded. */
  readonly expandDepth = input(1);
  /** Groups with more children than this start collapsed. */
  readonly collapseThreshold = input(12);
  /** Children shown when a group opens, and added by each "show more". */
  readonly pageSize = input(8);

  // ---- State. Each of these supports two-way binding.
  /** Ids of expanded groups. `null` means "use the defaults". */
  readonly expanded = model<ReadonlySet<string> | null>(null);
  /** Id of the pinned node. */
  readonly selected = model<string | null>(null);
  readonly hiddenEdgeKinds = model<ReadonlySet<string>>(new Set<string>());
  readonly query = model('');
  readonly legendOpen = model(true);
  /** Node ids to emphasise, for example one path. Everything else is dimmed. */
  readonly highlight = input<ReadonlySet<string> | readonly string[] | null>(null);
  /**
   * What lights up around the hovered or pinned node. `neighbours`: the
   * nodes one edge away. `chain`: everything upstream and downstream of it.
   * A number: that many steps along edges in either direction.
   */
  readonly trace = input<'neighbours' | CxTraceScope>('neighbours');
  /**
   * Leaves out edges that a longer path of the same kind already implies:
   * A to C when A to B and B to C are there. `true` for every edge kind, or
   * a list of kinds. `impliedCount()` tells how many edges this hides.
   */
  readonly reduce = input<boolean | readonly string[]>(false);
  /**
   * Id of the node the graph is isolated on, or null. While it is set, only
   * that node, what it is connected to and the groups around them are laid
   * out and drawn.
   */
  readonly isolated = model<string | null>(null);
  /** How far an isolated view reaches from its node. */
  readonly isolateScope = input<CxTraceScope>('chain');
  /** Whether the detail card offers to isolate its node. */
  readonly isolateAction = input(true);

  // ---- Chrome
  readonly toolbar = input(true);
  readonly legend = input(true);
  readonly minimap = input(true);
  /** `side` gives the legend its own column next to the canvas. */
  readonly legendPosition = input<'overlay-left' | 'overlay-right' | 'side'>('overlay-left');
  /** `list` makes the detail card list each relation as a link instead of two counts. */
  readonly cardRelations = input<'count' | 'list'>('count');
  /** What the mouse wheel does. Ctrl or Cmd plus wheel always zooms. */
  readonly wheel = input<'pan' | 'zoom' | 'none'>('pan');
  readonly minZoom = input(0.2);
  readonly maxZoom = input(2);
  readonly labels = input<Partial<CxGraphLabels>>({});

  /** A card action was used. */
  readonly cxNavigate = output<CxNavigateEvent<any>>();
  /** The hovered or focused node changed. */
  readonly cxHover = output<CxNode | null>();
  readonly cxNodeClick = output<CxNode>();
  /** An edge badge was used, or one edge was picked from its list. */
  readonly cxEdgeClick = output<CxEdgeClickEvent>();
  /** The view moved or zoomed. Debounced. */
  readonly cxViewportChange = output<CxViewportEvent>();
  /** The user started or stopped working with the graph. See `interacting`. */
  readonly cxInteraction = output<'start' | 'end'>();
  /** Empty canvas was clicked. */
  readonly cxBackgroundClick = output<CxBackgroundClickEvent>();

  private readonly detailTemplates = contentChildren(CxNodeDetailDirective);
  private readonly bodyTemplates = contentChildren(CxNodeBodyDirective);
  protected readonly iconTemplate = contentChild(CxIconDirective);
  private readonly viewportRef = viewChild.required<ElementRef<HTMLElement>>('viewport');
  private readonly cardRef = viewChild<ElementRef<HTMLElement>>('card');

  // ---- Resolved configuration
  protected readonly text = computed<CxGraphLabels>(() => ({
    ...CX_DEFAULT_LABELS,
    ...this.config.labels,
    ...this.labels(),
  }));
  private readonly allNodeTypes = computed(() => ({ ...this.config.nodeTypes, ...this.nodeTypes() }));
  private readonly allEdgeTypes = computed(() => ({ ...this.config.edgeTypes, ...this.edgeTypes() }));
  private readonly nodeFallback = computed(() => this.defaultNodeType() ?? this.config.defaultNodeType ?? null);
  private readonly edgeFallback = computed<CxEdgeType>(
    () => this.defaultEdgeType() ?? this.config.defaultEdgeType ?? {},
  );
  /**
   * The parts of the types that decide what is on screen. It only changes
   * when one of those parts does, so new type objects with the same
   * settings do not rebuild the graph.
   */
  private readonly kindFlags = computed(
    () => {
      const nodeTypes = this.allNodeTypes();
      const edgeTypes = this.allEdgeTypes();
      const node = this.nodeFallback();
      const edge = this.edgeFallback();
      const isGroup = (kind: string) => !!(nodeTypes[kind] ?? node)?.group;
      const isRendered = (kind: string) => (edgeTypes[kind] ?? edge).render !== false;
      const sig = JSON.stringify([
        Object.keys(nodeTypes).sort().map((k) => [k, isGroup(k)]),
        !!node?.group,
        Object.keys(edgeTypes).sort().map((k) => [k, isRendered(k)]),
        edge.render !== false,
      ]);
      return { sig, isGroup, isRendered };
    },
    { equal: (a, b) => a.sig === b.sig },
  );
  private readonly statusTones = { ...CX_DEFAULT_STATUS_TONES, ...this.config.statusTones };
  private readonly icons: Record<string, string> = { ...CX_ICONS, ...this.config.icons };
  private readonly warned = new Set<string>();
  private readonly warnedOverflow = new Set<string>();
  private readonly warnedDropped = new Set<string>();

  // ---- Graph
  private readonly lazy = signal<{ nodes: CxNode[]; edges: CxEdge[] }>({ nodes: [], edges: [] });
  private readonly shown = signal<ReadonlyMap<string, number>>(new Map());
  protected readonly loading = signal<ReadonlySet<string>>(new Set());
  private readonly knownGroups = new Set<string>();

  private readonly allNodes = computed<readonly CxNode[]>(() => {
    const extra = this.lazy().nodes;
    if (!extra.length) return this.nodes();
    const ids = new Set(this.nodes().map((n) => n.id));
    return [...this.nodes(), ...extra.filter((n) => !ids.has(n.id))];
  });
  private readonly allEdges = computed<readonly CxEdge[]>(() => {
    const extra = this.lazy().edges;
    return extra.length ? [...this.edges(), ...extra] : this.edges();
  });
  private readonly isGroupKind = computed(() => this.kindFlags().isGroup);
  private readonly hierarchy = computed(() => buildHierarchy(this.allNodes(), this.isGroupKind()));
  private readonly defaults = computed(() =>
    defaultExpanded(this.allNodes(), this.isGroupKind(), this.expandDepth(), this.collapseThreshold()),
  );
  private readonly expandedSet = computed<ReadonlySet<string>>(() => this.expanded() ?? this.defaults());

  private readonly reduceKind = computed<((kind: string) => boolean) | undefined>(() => {
    const reduce = this.reduce();
    if (!reduce) return undefined;
    if (reduce === true) return () => true;
    const kinds = new Set(reduce);
    return (kind) => kinds.has(kind);
  });

  /** The visible graph before isolation. */
  private readonly fullView = computed(() =>
    buildViewGraph(this.allNodes(), this.allEdges(), {
      expanded: this.expandedSet(),
      shown: (id) => this.shown().get(id) ?? this.pageSize(),
      isGroupKind: this.isGroupKind(),
      hiddenEdgeKinds: this.hiddenEdgeKinds(),
      isRendered: this.kindFlags().isRendered,
      reduce: this.reduceKind(),
    }),
  );

  /** The visible node the graph is isolated on, and what stays with it. */
  protected readonly isolation = computed(() => {
    const id = this.isolated();
    const node = id ? this.hierarchy().byId.get(id) : undefined;
    const full = this.fullView();
    const rep = node ? full.rep.get(node.id) : undefined;
    if (!node || !rep) return null;
    return {
      id: rep,
      title: this.titleOf(node, this.allNodeTypes()),
      keep: traceView(full, rep, this.isolateScope()).nodes,
    };
  });

  private readonly view = computed(() => {
    const isolation = this.isolation();
    return isolation ? isolateView(this.fullView(), isolation.keep) : this.fullView();
  });

  /** Number of source edges that `reduce` hides. */
  readonly impliedCount = computed(() => this.fullView().implied.reduce((sum, e) => sum + e.count, 0));

  /** Input edges that are not on screen because of what they join, with the reason. */
  readonly droppedEdges = computed<readonly CxDroppedEdge[]>(() => this.view().dropped);

  /** What the layout engine gets. It only changes when the layout would. */
  private readonly layoutInput = computed(
    () => {
      const view = this.view();
      const types = this.allNodeTypes();
      const edgeTypes = this.allEdgeTypes();
      const fallback = this.edgeFallback();
      const direction = this.direction();
      const custom = new Set(this.bodyTemplates().map((d) => d.kind()));
      const options: CxLayoutOptions = {
        ...CX_DEFAULT_LAYOUT_OPTIONS,
        // Rows have more room than columns before they need to wrap.
        wrapAt: direction === 'DOWN' ? 1040 : CX_DEFAULT_LAYOUT_OPTIONS.wrapAt,
        ...this.layoutOptions(),
        direction,
      };
      const input = {
        nodes: view.nodes.map((v) => this.layoutNode(v, types, custom)),
        edges: [...view.edges, ...view.layoutEdges].map((e) => ({
          id: e.id,
          from: e.from,
          to: e.to,
          constraint: (edgeTypes[e.kind] ?? fallback).layout !== false,
        })),
        options,
      };
      return { input, sig: JSON.stringify(input) };
    },
    { equal: (a, b) => a.sig === b.sig },
  );

  private readonly scene = signal<Scene | null>(null);
  private layoutRun = 0;
  private laidOut: { input: unknown; engine: CxLayoutEngine; direction: CxDirection; result?: CxLayoutResult } | null = null;
  private latestView: CxViewGraph | null = null;
  /** The isolated node of the layout that was asked for last. */
  private isolatedOn: string | null = null;
  /** The view before the graph was isolated, to go back to. */
  private viewBefore: { tx: number; ty: number; k: number } | null = null;
  private refit: 'fit' | 'restore' | null = null;

  // ---- Viewport
  protected readonly tx = signal(0);
  protected readonly ty = signal(0);
  /** Current zoom factor, 1 = 100%. */
  readonly zoom = signal(1);
  private readonly size = signal({ width: 0, height: 0 });
  protected readonly panning = signal(false);
  protected readonly animate = signal(false);
  /** True while the view itself moves with the nodes' move animation. */
  protected readonly gliding = signal(false);
  private glideTimer: ReturnType<typeof setTimeout> | undefined;
  private fitted = false;
  private anchor: { id: string; x: number; y: number } | null = null;
  private opened: string | null = null;
  private pendingReveal: PendingReveal | null = null;
  private moveSource: 'user' | 'api' = 'api';
  private moveTimer: ReturnType<typeof setTimeout> | undefined;
  private sourceTimer: ReturnType<typeof setTimeout> | undefined;

  // ---- Interaction
  private readonly hover = signal<string | null>(null);
  private readonly active = signal<string | null>(null);
  private readonly cardHeight = signal(280);
  private hoverTimer: ReturnType<typeof setTimeout> | undefined;
  private pointers = new Map<number, CxPoint>();
  private drag: { x: number; y: number; tx: number; ty: number; moved: boolean; onNode: boolean } | null = null;
  private pinch: { dist: number; zoom: number } | null = null;
  private suppressClick = false;
  private readonly pressed = signal(false);
  private readonly recent = signal(false);
  private recentTimer: ReturnType<typeof setTimeout> | undefined;
  private wasInteracting = false;
  protected readonly openEdge = signal<string | null>(null);

  /** Number of nodes on screen. Stubs are not counted. */
  readonly visibleCount = computed(() => this.vms().filter((n) => n.role !== 'more').length);
  readonly totalCount = computed(() => this.allNodes().length);
  protected readonly zoomPct = computed(() => Math.round(this.zoom() * 100));

  constructor() {
    // Lay out whenever the visible graph changes in a way the layout can see.
    effect(() => {
      const view = this.view();
      const { input } = this.layoutInput();
      const engine = this.layout() ?? this.config.layout ?? { layout: layeredLayout };
      const stability = this.layoutStability();
      const isolatedOn = this.isolation()?.id ?? null;
      untracked(() => {
        this.latestView = view;
        const last = this.laidOut;
        const switched = isolatedOn !== this.isolatedOn;
        this.isolatedOn = isolatedOn;
        if (last && last.input === input && last.engine === engine) {
          // Same boxes and edges: keep the layout, show the new content.
          if (last.result) this.commit({ view, layout: last.result });
          return;
        }
        if (switched && this.fitted) {
          // Going into isolation fits the smaller graph. Coming out goes back to the old view.
          if (isolatedOn && !this.viewBefore) this.viewBefore = { tx: this.tx(), ty: this.ty(), k: this.zoom() };
          this.refit = isolatedOn ? 'fit' : 'restore';
        }
        const run = ++this.layoutRun;
        const direction = input.options.direction;
        const before = this.scene()?.layout.nodes;
        // An isolated graph is another graph: there is nothing to keep in place.
        const previous =
          stability === 'preserve' && !switched && before?.size && last?.direction === direction ? before : undefined;
        const job: NonNullable<typeof this.laidOut> = { input, engine, direction };
        this.laidOut = job;
        const done = (result: CxLayoutResult) => {
          if (run !== this.layoutRun) return;
          job.result = result;
          this.commit({ view: this.latestView!, layout: result }, !!previous);
        };
        const result = engine.layout(previous ? { ...input, previous } : input);
        if (isThenable<CxLayoutResult>(result)) result.then(done);
        else done(result);
      });
    });

    // New groups in a live graph follow the default expand rule.
    effect(() => {
      const h = this.hierarchy();
      const defaults = this.defaults();
      untracked(() => {
        const current = this.expanded();
        const add: string[] = [];
        for (const n of h.byId.values()) {
          if (!h.isGroup(n) || this.knownGroups.has(n.id)) continue;
          this.knownGroups.add(n.id);
          if (current && defaults.has(n.id) && !current.has(n.id)) add.push(n.id);
        }
        if (current && add.length) this.expanded.set(new Set([...current, ...add]));
      });
    });

    // Page in children that an open group needs but does not have yet.
    effect(() => {
      const view = this.view();
      const h = this.hierarchy();
      untracked(() => {
        for (const v of view.nodes) {
          if (v.role !== 'group' || !v.expanded) continue;
          const want = Math.min(this.shown().get(v.id) ?? this.pageSize(), v.totalChildren);
          const have = h.children.get(v.id)?.length ?? 0;
          if (have < want) this.load(v.node, have, want - have);
        }
      });
    });

    effect(() => {
      const id = this.hover();
      untracked(() => this.cxHover.emit(id ? (this.vmById().get(id)?.node ?? null) : null));
    });

    // Tell the host when the view moved, once it has come to rest.
    effect(() => {
      const event = { x: this.tx(), y: this.ty(), k: this.zoom() };
      untracked(() => {
        if (!this.fitted) return;
        clearTimeout(this.moveTimer);
        this.moveTimer = setTimeout(() => {
          this.moveTimer = undefined;
          const source = this.moveSource;
          this.moveSource = 'api';
          this.cxViewportChange.emit({ ...event, source });
        }, 120);
      });
    });

    effect(() => {
      const on = this.interacting();
      untracked(() => {
        if (on === this.wasInteracting) return;
        this.wasInteracting = on;
        this.cxInteraction.emit(on ? 'start' : 'end');
      });
    });

    // A reveal that waits for its node or for a visible canvas.
    effect(() => {
      this.hierarchy();
      untracked(() => this.startReveal());
    });
    effect(() => {
      this.size();
      untracked(() => this.tryCentre());
    });

    // The list of merged edges closes when its edge is gone.
    effect(() => {
      if (this.openEdge() && !this.edgeList()) untracked(() => this.openEdge.set(null));
    });

    if (isDevMode()) {
      effect(() => {
        const dropped = this.droppedEdges();
        untracked(() => this.warnDropped(dropped));
      });
      effect(() => {
        if (!this.scene()) return;
        afterNextRender(() => this.warnOverflow(), { injector: this.injector });
      });
    }

    // Fit once the first layout and the viewport size are both known.
    effect(() => {
      const scene = this.scene();
      const size = this.size();
      if (this.fitted || !scene?.view.nodes.length || !size.width || !size.height) return;
      untracked(() => {
        this.fitted = true;
        this.resetView();
        this.tryCentre();
        setTimeout(() => this.animate.set(true), 60);
      });
    });

    afterNextRender(() => {
      const el = this.viewportRef().nativeElement;
      const measure = () => this.size.set({ width: el.clientWidth, height: el.clientHeight });
      measure();
      if (typeof ResizeObserver !== 'undefined') {
        const ro = new ResizeObserver(measure);
        ro.observe(el);
        this.destroyRef.onDestroy(() => ro.disconnect());
      }
    });

    effect((onCleanup) => {
      const el = this.cardRef()?.nativeElement;
      if (!el) return;
      const measure = () => this.cardHeight.set(el.offsetHeight);
      measure();
      if (typeof ResizeObserver === 'undefined') return;
      const ro = new ResizeObserver(measure);
      ro.observe(el);
      onCleanup(() => ro.disconnect());
    });

    this.destroyRef.onDestroy(() => {
      for (const t of [this.hoverTimer, this.glideTimer, this.moveTimer, this.sourceTimer, this.recentTimer]) {
        clearTimeout(t);
      }
      this.settleReveal(false);
    });
  }

  private readonly destroyRef = inject(DestroyRef);

  // ------------------------------------------------------------------ view models

  private typeOf(kind: string, types: Record<string, CxNodeType<any>>): CxNodeType<any> {
    const type = types[kind] ?? this.nodeFallback();
    if (type) return type;
    if (isDevMode() && !this.warned.has(kind)) {
      this.warned.add(kind);
      console.warn(`cx-graph: no node type registered for kind "${kind}". Using the default type.`);
    }
    return {};
  }

  private statusOf(node: CxNode, type: CxNodeType<any>): CxStatus | undefined {
    return type.status ? type.status(node) : cxDefaultStatus(node.status, this.statusTones);
  }

  private isOpenGroup(v: CxViewNode): boolean {
    return v.role === 'group' && v.expanded && v.totalChildren > 0;
  }

  /** Legend name of an edge kind. An undeclared kind shows its own name, whatever the default type says. */
  private edgeLabel(kind: string, types: Record<string, CxEdgeType>): string {
    return types[kind]?.label ?? cxHumanize(kind);
  }

  private titleOf(node: CxNode, types: Record<string, CxNodeType<any>>): string {
    return (types[node.kind] ?? this.nodeFallback())?.title?.(node) ?? node.label ?? node.id;
  }

  private titleLines(type: CxNodeType<any>): number {
    return Math.max(1, Math.round(type.titleLines ?? (type.mono ? 1 : 2)));
  }

  private subtitleLines(type: CxNodeType<any>): number {
    return Math.max(1, Math.round(type.subtitleLines ?? 1));
  }

  /**
   * The box of a leaf whose type sets no size. It follows what the type
   * declares: the title lines, and the subtitle when this node has one.
   */
  private contentSize(node: CxNode, type: CxNodeType<any>, custom: boolean): { width: number; height: number } {
    const base = type.mono ? MONO_SIZE : DEFAULT_SIZE;
    if (custom) return base;
    const lines = this.titleLines(type);
    let height = base.height + (lines - (type.mono ? 1 : 2)) * (type.emphasis ? 19 : 17);
    if (type.subtitle?.(node)) height += 4 + 16 * this.subtitleLines(type);
    return height === base.height ? base : { width: base.width, height };
  }

  private layoutNode(v: CxViewNode, types: Record<string, CxNodeType<any>>, custom: ReadonlySet<string>): CxLayoutNode {
    let size = DEFAULT_SIZE;
    let container = false;
    if (v.role === 'more') {
      size = MORE_SIZE;
    } else if (this.isOpenGroup(v)) {
      size = { width: GROUP_SIZE.width, height: 0 };
      container = true;
    } else if (v.role === 'group' && v.totalChildren > 0) {
      size = GROUP_SIZE;
    } else {
      const type = types[v.node.kind] ?? this.nodeFallback() ?? {};
      const own = typeof type.size === 'function' ? type.size(v.node) : type.size;
      size = own ?? this.contentSize(v.node, type, custom.has(v.node.kind) || custom.has(''));
    }
    return { id: v.id, parent: v.parent, width: size.width, height: size.height, container };
  }

  protected readonly vms = computed<CxNodeVm[]>(() => {
    const scene = this.scene();
    if (!scene) return [];
    const types = this.allNodeTypes();
    const text = this.text();
    const bodies = new Map(this.bodyTemplates().map((d) => [d.kind(), d.template] as const));
    const out: CxNodeVm[] = [];
    for (const v of scene.view.nodes) {
      const rect = scene.layout.nodes.get(v.id);
      if (!rect) continue;
      const node = v.node;
      const type = this.typeOf(node.kind, types);
      const group = v.role === 'group' && v.totalChildren > 0;
      const role = v.role === 'more' ? 'more' : group ? 'group' : 'node';
      const ref = type.ref?.(node);
      const typeLabel = typeof type.label === 'function' ? type.label(node) : (type.label ?? cxHumanize(node.kind));
      const kindLabel = ref ? typeLabel + ' · ' + ref : typeLabel;
      const title = type.title?.(node) ?? node.label ?? node.id;
      const status = role === 'more' ? undefined : this.statusOf(node, type);
      const fill = role === 'node' ? type.fill?.(node) : undefined;
      const tone = fill ?? status?.tone ?? 'basic';

      // What a group's children are called, and how they are doing.
      let noun = text.items;
      const parts: SummaryPart[] = [];
      let summaryText = '';
      if (role !== 'node') {
        const kinds = new Set(v.children.map((c) => c.kind));
        if (kinds.size === 1) noun = this.typeOf([...kinds][0], types).plural ?? text.items;
        if (role === 'group' && !v.expanded) {
          const byLabel = new Map<string, { count: number; tone: CxTone }>();
          for (const c of v.children) {
            const s = this.statusOf(c, this.typeOf(c.kind, types));
            if (!s) continue;
            const hit = byLabel.get(s.label);
            if (hit) hit.count++;
            else byLabel.set(s.label, { count: 1, tone: s.tone });
          }
          const counted = [...byLabel.values()].reduce((sum, p) => sum + p.count, 0);
          for (const p of byLabel.values()) {
            parts.push({ color: toneVar(p.tone, 'line'), pct: (p.count / counted) * 100 });
          }
          summaryText = [...byLabel].map(([label, p]) => `${p.count} ${label.toLowerCase()}`).join(' · ');
        }
      }

      const chip = status ?? { tone: 'basic' as CxTone };
      const style =
        `transform:translate(${rect.x}px,${rect.y}px);width:${rect.width}px;height:${rect.height}px;` +
        `--cx-t-tint:${toneVar(chip.tone, 'tint')};--cx-t-text:${toneVar(chip.tone, 'text')};` +
        `--cx-t-line:${toneVar(tone, 'line')};` +
        `--cx-title-lines:${this.titleLines(type)};--cx-sub-lines:${this.subtitleLines(type)};` +
        (fill ? `--cx-t-fill:${toneVar(fill, 'tint')};` : '');

      out.push({
        id: v.id,
        role,
        node,
        type,
        x: rect.x,
        y: rect.y,
        w: rect.width,
        h: rect.height,
        style,
        kindLabel,
        icon: type.icon,
        title,
        sub: role === 'node' ? type.subtitle?.(node) : undefined,
        typeLabel,
        status,
        tone,
        filled: !!fill,
        aria: [kindLabel + ': ' + title, status?.label].filter(Boolean).join(', '),
        expanded: v.expanded,
        total: v.totalChildren,
        remaining: v.remaining,
        noun,
        summaryParts: parts,
        summaryText,
        ctx: { $implicit: node, node, type, status, fields: [] },
        body: role === 'node' ? (bodies.get(node.kind) ?? bodies.get('')) : undefined,
      });
    }
    return out;
  });

  protected readonly vmById = computed(() => new Map(this.vms().map((n) => [n.id, n] as const)));

  /** World-space rectangle that is on screen, or null when culling is off. */
  private readonly window = computed<CxRect | null>(() => {
    if (this.vms().length <= CULL_ABOVE) return null;
    const k = this.zoom();
    const s = this.size();
    const margin = 240;
    return {
      x: -this.tx() / k - margin,
      y: -this.ty() / k - margin,
      width: s.width / k + margin * 2,
      height: s.height / k + margin * 2,
    };
  });

  private inWindow(w: CxRect | null, x: number, y: number, width: number, height: number): boolean {
    return !w || (x < w.x + w.width && x + width > w.x && y < w.y + w.height && y + height > w.y);
  }

  protected readonly groupVms = computed(() => {
    const w = this.window();
    return this.vms().filter((n) => n.role === 'group' && this.inWindow(w, n.x, n.y, n.w, n.h));
  });

  protected readonly leafVms = computed(() => {
    const w = this.window();
    const keep = this.active();
    return this.vms().filter(
      (n) => n.role !== 'group' && (n.id === keep || this.inWindow(w, n.x, n.y, n.w, n.h)),
    );
  });

  protected readonly edgeVms = computed<EdgeVm[]>(() => {
    const scene = this.scene();
    if (!scene) return [];
    const types = this.allEdgeTypes();
    const fallback = this.edgeFallback();
    const horizontal = this.direction() === 'RIGHT';

    // Edges that join the same two nodes are drawn side by side.
    const lanes = new Map<string, string[]>();
    for (const e of scene.view.edges) {
      const key = e.from < e.to ? e.from + '\u0000' + e.to : e.to + '\u0000' + e.from;
      const list = lanes.get(key);
      if (list) list.push(e.id);
      else lanes.set(key, [e.id]);
    }

    const out: EdgeVm[] = [];
    for (const e of scene.view.edges) {
      const route = scene.layout.edges.get(e.id);
      if (!route) continue;
      const type = types[e.kind] ?? fallback;
      const key = e.from < e.to ? e.from + '\u0000' + e.to : e.to + '\u0000' + e.from;
      const lane = lanes.get(key)!;
      const offset = (lane.indexOf(e.id) - (lane.length - 1) / 2) * 9;
      const geo = edgeGeometry(route, type.arrow !== false, horizontal ? { x: 0, y: offset } : { x: offset, y: 0 });
      const badge = [e.label, e.count > 1 ? '×' + e.count : ''].filter(Boolean).join(' ');
      out.push({
        id: e.id,
        from: e.from,
        to: e.to,
        kind: e.kind,
        d: geo.d,
        head: geo.head,
        mid: geo.mid,
        color: toneVar(type.tone ?? 'basic', 'line'),
        width: type.width ?? 1.5,
        dash: type.dash?.length ? type.dash.join(' ') : null,
        badge: badge || undefined,
        count: e.count,
      });
    }
    // Nudge badges apart where several edges share a stretch of path.
    const placed: CxPoint[] = [];
    for (const e of out) {
      if (!e.badge) continue;
      const p = { ...e.mid };
      for (let tries = 0; tries < 8 && placed.some((q) => Math.abs(q.x - p.x) < 34 && Math.abs(q.y - p.y) < 18); tries++) {
        if (horizontal) p.y += 19;
        else p.x += 36;
      }
      placed.push(p);
      e.mid = p;
    }
    return out;
  });

  protected readonly world = computed(() => {
    const l = this.scene()?.layout;
    return { width: Math.max(1, l?.width ?? 1), height: Math.max(1, l?.height ?? 1) };
  });

  protected readonly worldTransform = computed(
    () => `translate(${this.tx()}px, ${this.ty()}px) scale(${this.zoom()})`,
  );

  // ------------------------------------------------------------------ focus, search, highlight

  /** The visible node that stands for the pinned node. */
  protected readonly pinnedId = computed(() => {
    const id = this.selected();
    const scene = this.scene();
    if (!id || !scene) return null;
    const rep = scene.view.rep.get(id);
    return rep && this.vmById().has(rep) ? rep : null;
  });

  private readonly focusId = computed(() => {
    const hover = this.hover();
    return this.pinnedId() ?? (hover && this.vmById().has(hover) ? hover : null);
  });

  /** Matches per visible node. A collapsed group counts the matches inside it. */
  protected readonly matches = computed<ReadonlyMap<string, number> | null>(() => {
    const q = this.query().trim().toLowerCase();
    const scene = this.scene();
    if (!q || !scene) return null;
    const types = this.allNodeTypes();
    const result = new Map<string, number>();
    for (const n of this.allNodes()) {
      const type = types[n.kind] ?? this.nodeFallback() ?? {};
      const kindLabel = typeof type.label === 'function' ? type.label(n) : (type.label ?? cxHumanize(n.kind));
      const hay = [type.title?.(n) ?? n.label ?? '', kindLabel, n.kind, type.ref?.(n) ?? '', n.id].join(' ');
      if (!hay.toLowerCase().includes(q)) continue;
      const rep = scene.view.rep.get(n.id);
      if (rep) result.set(rep, (result.get(rep) ?? 0) + 1);
    }
    return result;
  });

  readonly matchCount = computed(() => {
    let total = 0;
    for (const count of this.matches()?.values() ?? []) total += count;
    return total;
  });

  /** What the hovered or pinned node is connected to, as far as `trace` reaches. */
  private readonly focusTrace = computed<CxTrace | null>(() => {
    const scene = this.scene();
    const focus = this.focusId();
    if (!scene || !focus) return null;
    const trace = this.trace();
    return traceView(scene.view, focus, trace === 'neighbours' ? 1 : trace);
  });

  /** Ids that stay at full strength. Null means nothing is dimmed. */
  protected readonly lit = computed<ReadonlySet<string> | null>(() => {
    const scene = this.scene();
    if (!scene) return null;
    const focus = this.focusId();
    const matches = this.matches();
    let lit: Set<string> | null = null;

    const trace = this.focusTrace();
    if (focus && trace) {
      lit = new Set(trace.nodes);
    } else {
      const h = this.highlight();
      const ids = h ? (h instanceof Set ? h : new Set(h as readonly string[])) : null;
      if (ids?.size) {
        lit = new Set<string>();
        for (const id of ids) {
          const rep = scene.view.rep.get(id);
          if (rep) lit.add(rep);
        }
      }
    }
    if (matches) {
      lit = lit ? new Set([...lit].filter((id) => matches.has(id))) : new Set(matches.keys());
    }
    if (!lit) return null;
    // A container stays lit while anything inside it is.
    for (const id of [...lit]) {
      let cur = scene.view.byId.get(id);
      while (cur?.parent !== undefined) {
        lit.add(cur.parent);
        cur = scene.view.byId.get(cur.parent);
      }
    }
    return lit;
  });

  protected isDim(id: string): boolean {
    const lit = this.lit();
    return !!lit && !lit.has(id);
  }

  /** 0 = dimmed, 1 = normal, 2 = emphasised. */
  protected edgeLevel(e: EdgeVm): 0 | 1 | 2 {
    const lit = this.lit();
    if (!lit) return 1;
    const trace = this.focusTrace();
    if (trace) return trace.edges.has(e.id) ? 2 : 0;
    return lit.has(e.from) && lit.has(e.to) ? 2 : 0;
  }

  /** The edges in drawing order: the emphasised ones last, so they lie on top. */
  protected readonly drawnEdges = computed(() => {
    const list = this.edgeVms().map((e) => ({ e, level: this.edgeLevel(e) }));
    return list.some((d) => d.level === 2) ? [...list].sort((a, b) => a.level - b.level) : list;
  });

  protected readonly dense = computed(() => this.edgeVms().length > DENSE_ABOVE);

  /** Where the note about the isolated node sits: the middle of the free canvas. */
  protected readonly isolateLeft = computed(() => {
    const inset = this.insets();
    return inset.left + (this.size().width - inset.left - inset.right) / 2;
  });

  protected readonly tabId = computed(() => {
    const active = this.active();
    const vms = this.vms();
    return active && this.vmById().has(active) ? active : (vms[0]?.id ?? null);
  });

  // ------------------------------------------------------------------ detail card

  protected readonly card = computed<CardVm | null>(() => {
    const id = this.focusId();
    const scene = this.scene();
    const vm = id ? this.vmById().get(id) : undefined;
    if (!vm || !scene || vm.role === 'more' || this.panning()) return null;
    const hooks = this.hooks();
    const details = new Map(this.detailTemplates().map((d) => [d.kind(), d] as const));
    const custom = details.get(vm.node.kind) ?? details.get('');
    const detail = custom?.template;
    const own = vm.type.detail?.(vm.node) ?? hooks.detail?.(vm.node) ?? [];
    const fields = custom && custom.mode() !== 'append' ? [] : own;
    const text = this.text();
    const actions: CxAction[] = [];
    if (vm.role === 'group') {
      actions.push({ id: TOGGLE_ACTION, label: vm.expanded ? text.collapse('').trim() : text.expand('').trim() });
    }
    actions.push(...(vm.type.actions?.(vm.node) ?? []));
    if (this.isolateAction()) {
      actions.push({ id: ISOLATE_ACTION, label: this.isolation()?.id === vm.id ? text.showAll : text.isolate });
    }

    // Relations count every edge that crosses the node's boundary.
    let incoming = 0;
    let outgoing = 0;
    const list = this.cardRelations() === 'list' ? new Map<string, RelationVm>() : null;
    const isRendered = this.kindFlags().isRendered;
    const byId = this.hierarchy().byId;
    const nodeTypes = this.allNodeTypes();
    const edgeTypes = this.allEdgeTypes();
    for (const e of this.allEdges()) {
      if (this.hiddenEdgeKinds().has(e.kind) || !isRendered(e.kind)) continue;
      const from = this.inside(e.from, vm.node.id);
      const to = this.inside(e.to, vm.node.id);
      if (from === to) continue;
      if (to) incoming++;
      else outgoing++;
      const other = byId.get(to ? e.from : e.to);
      if (!list || !other) continue;
      const key = (to ? 'in' : 'out') + '\u0000' + e.kind + '\u0000' + other.id;
      const hit = list.get(key);
      if (hit) {
        hit.count++;
        continue;
      }
      const type = edgeTypes[e.kind] ?? this.edgeFallback();
      const kind = this.edgeLabel(e.kind, edgeTypes);
      const title = this.titleOf(other, nodeTypes);
      list.set(key, {
        key,
        id: other.id,
        text: to ? text.relationIn(kind, title) : text.relationOut(kind, title),
        count: 1,
        color: toneVar(type.tone ?? 'basic', 'line'),
      });
    }

    const k = this.zoom();
    const size = this.size();
    const width = Math.min(CARD_WIDTH, Math.max(200, size.width - 16));
    const anchorH = vm.role === 'group' && vm.expanded ? Math.min(vm.h, 52) : vm.h;
    const left = vm.x * k + this.tx();
    const top = vm.y * k + this.ty();
    const right = left + vm.w * k;
    let x = right + 12;
    if (x + width > size.width - 8) x = left - 12 - width;
    if (x < 8) x = Math.max(8, Math.min(size.width - width - 8, right + 12));
    const maxY = Math.max(8, size.height - this.cardHeight() - 8);
    let y = Math.max(8, Math.min(top - 8, maxY));
    // When the card had to sit over the node, move it below or above instead.
    if (x < right && x + width > left) {
      const below = top + anchorH * k + 12;
      y = below + this.cardHeight() <= size.height - 8 ? below : Math.max(8, top - 12 - this.cardHeight());
    }
    return {
      vm,
      pinned: this.pinnedId() === vm.id,
      x,
      y,
      width,
      fields,
      detail,
      actions,
      incoming,
      outgoing,
      relations: list ? [...list.values()] : null,
      ctx: { ...vm.ctx, fields: own },
    };
  });

  /** The list behind an edge badge: every source edge it stands for. */
  protected readonly edgeList = computed<EdgeListVm | null>(() => {
    const id = this.openEdge();
    const scene = this.scene();
    const edge = id ? scene?.view.edges.find((e) => e.id === id) : undefined;
    const vm = id ? this.edgeVms().find((e) => e.id === id) : undefined;
    if (!scene || !edge || !vm) return null;
    const byId = this.hierarchy().byId;
    const nodeTypes = this.allNodeTypes();
    const items = edge.edges.map((e) => ({
      edge: e,
      from: this.titleOf(byId.get(e.from)!, nodeTypes),
      to: this.titleOf(byId.get(e.to)!, nodeTypes),
      // Go to the end that is folded away. When both are on screen, to the target.
      target: scene.view.rep.get(e.to) !== e.to || scene.view.rep.get(e.from) === e.from ? e.to : e.from,
    }));
    const size = this.size();
    const width = Math.min(300, Math.max(180, size.width - 16));
    const height = Math.min(260, 44 + items.length * 34);
    const x = vm.mid.x * this.zoom() + this.tx() - width / 2;
    const y = vm.mid.y * this.zoom() + this.ty() + 14;
    return {
      id: edge.id,
      kind: edge.kind,
      kindLabel: this.edgeLabel(edge.kind, this.allEdgeTypes()),
      color: vm.color,
      x: Math.max(8, Math.min(size.width - width - 8, x)),
      y: y + height > size.height - 8 ? Math.max(8, y - 28 - height) : y,
      items,
    };
  });

  /**
   * True while the user works with the graph: a pointer is down, the view is
   * being panned or zoomed, or a card or an edge list is open.
   */
  readonly interacting = computed(
    () =>
      this.panning() ||
      this.pressed() ||
      this.recent() ||
      this.hover() !== null ||
      this.pinnedId() !== null ||
      this.openEdge() !== null,
  );

  private inside(id: string, ancestor: string): boolean {
    const byId = this.hierarchy().byId;
    let cur = byId.get(id);
    let guard = 0;
    while (cur && guard++ < 1000) {
      if (cur.id === ancestor) return true;
      cur = cur.parent !== undefined ? byId.get(cur.parent) : undefined;
    }
    return false;
  }

  // ------------------------------------------------------------------ legend and minimap

  protected readonly legendShown = computed(() => this.legend() && this.legendOpen() && this.vms().length > 0);

  /** The part of the canvas that an open overlay legend covers. */
  private readonly insets = computed(() => {
    const side = this.legendPosition();
    if (side === 'side' || !this.legendShown() || this.size().width < LEGEND_COLUMN * 3) return NO_INSETS;
    return side === 'overlay-right' ? { left: 0, right: LEGEND_COLUMN } : { left: LEGEND_COLUMN, right: 0 };
  });

  protected readonly legendNodes = computed(() => {
    const types = this.allNodeTypes();
    const fallback = this.nodeFallback() ?? {};
    const kinds = [...new Set(this.allNodes().map((n) => n.kind))];
    return kinds
      .filter((k) => !(types[k] ?? fallback).hideInLegend)
      .map((k) => {
        const type = types[k] ?? fallback;
        return { key: k, icon: type.icon, label: typeof type.label === 'string' ? type.label : cxHumanize(k) };
      });
  });

  protected readonly legendEdges = computed(() => {
    const types = this.allEdgeTypes();
    const hidden = this.hiddenEdgeKinds();
    const fallback = this.edgeFallback();
    const kinds = [...new Set(this.allEdges().map((e) => e.kind))];
    return kinds
      .filter((k) => !(types[k] ?? fallback).hideInLegend && (types[k] ?? fallback).render !== false)
      .map((k) => {
        const type = types[k] ?? fallback;
        return {
          key: k,
          label: this.edgeLabel(k, types),
          color: toneVar(type.tone ?? 'basic', 'line'),
          width: type.width ?? 1.5,
          dash: type.dash?.length ? type.dash.join(' ') : null,
          on: !hidden.has(k),
        };
      });
  });

  protected readonly mini = computed(() => {
    const world = this.world();
    const boxW = 188;
    const boxH = 96;
    const s = Math.min(boxW / world.width, boxH / world.height);
    const ox = (boxW - world.width * s) / 2;
    const oy = (boxH - world.height * s) / 2;
    const k = this.zoom();
    const size = this.size();
    return {
      scale: s,
      ox,
      oy,
      rects: this.vms().map((n) => ({
        id: n.id,
        x: ox + n.x * s,
        y: oy + n.y * s,
        w: Math.max(1.5, n.w * s),
        h: Math.max(1.5, n.h * s),
        group: n.role === 'group',
        color: toneVar(n.tone, 'line'),
      })),
      view: {
        x: ox + (-this.tx() / k) * s,
        y: oy + (-this.ty() / k) * s,
        w: (size.width / k) * s,
        h: (size.height / k) * s,
      },
    };
  });

  protected iconPath(name: string | undefined): string | null {
    return name ? (this.icons[name] ?? null) : null;
  }

  // ------------------------------------------------------------------ layout bookkeeping

  private commit(scene: Scene, preserved = false): void {
    const old = this.scene();
    // A stable relayout keeps the view on the node nearest its centre.
    if (preserved && !this.anchor && old && this.fitted) this.holdNearest(old, scene);
    this.scene.set(scene);
    let moved = false;
    if (this.refit) {
      const back = this.refit === 'restore' ? this.viewBefore : null;
      if (back) {
        this.tx.set(back.tx);
        this.ty.set(back.ty);
        this.zoom.set(back.k);
      } else {
        this.resetView();
        // The opening view may not hold all of it. The isolated node itself must be in it.
        const rect = this.isolatedOn ? scene.layout.nodes.get(this.isolatedOn) : undefined;
        if (rect) this.showBox(rect, false);
      }
      if (this.refit === 'restore') this.viewBefore = null;
      this.refit = null;
      this.anchor = null;
      this.opened = null;
      moved = true;
    }
    const k = this.zoom();
    if (this.anchor) {
      const rect = scene.layout.nodes.get(this.anchor.id);
      if (rect) {
        this.tx.set(this.anchor.x - rect.x * k);
        this.ty.set(this.anchor.y - rect.y * k);
        moved = true;
      }
      this.anchor = null;
    }
    if (this.opened) {
      const v = scene.view.byId.get(this.opened);
      const rect = scene.layout.nodes.get(this.opened);
      const mode = this.revealOnExpand();
      if (v?.expanded && rect && mode !== 'none') moved = this.showBox(rect, mode === 'fit-group') || moved;
      this.opened = null;
    }
    if (moved) this.glide();
    this.tryCentre();
  }

  /** Picks the node nearest the centre of the view that is in both layouts, and holds it. */
  private holdNearest(old: Scene, next: Scene): void {
    const k = this.zoom();
    const size = this.size();
    const cx = (size.width / 2 - this.tx()) / k;
    const cy = (size.height / 2 - this.ty()) / k;
    let best: string | null = null;
    let bestDist = Infinity;
    for (const [id, r] of old.layout.nodes) {
      if (!next.layout.nodes.has(id) || old.view.byId.get(id)?.expanded) continue;
      const dist = Math.abs(r.x + r.width / 2 - cx) + Math.abs(r.y + r.height / 2 - cy);
      if (dist < bestDist) {
        bestDist = dist;
        best = id;
      }
    }
    if (best) this.holdStill(best);
  }

  /** Pans, and zooms out when asked, until a box is in view. Returns true when the view moved. */
  private showBox(rect: CxRect, zoomToFit: boolean): boolean {
    const size = this.size();
    if (!size.width || !size.height) return false;
    const pad = 24;
    const inset = this.insets();
    const lo = { x: inset.left + pad, y: pad };
    const hi = { x: size.width - inset.right - pad, y: size.height - pad };
    let k = this.zoom();
    let tx = this.tx();
    let ty = this.ty();
    if (zoomToFit) {
      const fit = Math.min((hi.x - lo.x) / rect.width, (hi.y - lo.y) / rect.height);
      const next = Math.max(this.minZoom(), Math.min(k, fit));
      if (next < k) {
        // Zoom around the box's corner, so the header stays put.
        tx += rect.x * (k - next);
        ty += rect.y * (k - next);
        k = next;
      }
    }
    // A box larger than the view shows its start. A smaller one moves just far enough.
    const shift = (start: number, length: number, min: number, max: number) =>
      length > max - min || start < min ? min - start : start + length > max ? max - start - length : 0;
    tx += shift(rect.x * k + tx, rect.width * k, lo.x, hi.x);
    ty += shift(rect.y * k + ty, rect.height * k, lo.y, hi.y);
    if (k === this.zoom() && tx === this.tx() && ty === this.ty()) return false;
    this.zoom.set(k);
    this.tx.set(tx);
    this.ty.set(ty);
    return true;
  }

  /** Lets the view move with the same animation as the nodes, so they move as one. */
  private glide(): void {
    if (!this.animate()) return;
    this.gliding.set(true);
    clearTimeout(this.glideTimer);
    this.glideTimer = setTimeout(() => this.gliding.set(false), 260);
  }

  private centreRect(rect: CxRect): void {
    const k = this.zoom();
    const size = this.size();
    this.tx.set(size.width / 2 - (rect.x + rect.width / 2) * k);
    this.ty.set(size.height / 2 - (rect.y + Math.min(rect.height, 120) / 2) * k);
  }

  /** Keeps a node where it is on screen while the layout around it changes. */
  private holdStill(id: string): void {
    const rect = this.scene()?.layout.nodes.get(id);
    if (rect) this.anchor = { id, x: rect.x * this.zoom() + this.tx(), y: rect.y * this.zoom() + this.ty() };
  }

  // ------------------------------------------------------------------ public API

  /** Zooms out until the whole graph is in view. */
  fit(): void {
    this.applyFit(this.minZoom());
  }

  /** The opening view: fits the graph, but never so small that text is unreadable. */
  resetView(): void {
    this.applyFit(Math.max(this.minZoom(), 0.55));
  }

  private applyFit(floor: number): void {
    const world = this.world();
    const size = this.size();
    if (!size.width || !size.height) return;
    const pad = 32;
    // Leave the column under an open overlay legend free.
    const inset = this.insets();
    const free = size.width - inset.left - inset.right;
    const k = Math.max(floor, Math.min(1, (free - pad * 2) / world.width, (size.height - pad * 2) / world.height));
    const w = world.width * k;
    const h = world.height * k;
    this.zoom.set(k);
    this.tx.set(inset.left + (w <= free - pad * 2 ? (free - w) / 2 : pad));
    this.ty.set(h <= size.height - pad * 2 ? (size.height - h) / 2 : pad);
  }

  zoomIn(): void {
    this.zoomAt(this.zoom() * 1.2);
  }

  zoomOut(): void {
    this.zoomAt(this.zoom() / 1.2);
  }

  /** Sets the zoom, keeping the given viewport point (default: the centre) in place. */
  zoomAt(next: number, at?: CxPoint): void {
    const size = this.size();
    const p = at ?? { x: size.width / 2, y: size.height / 2 };
    const k = this.zoom();
    const clamped = Math.max(this.minZoom(), Math.min(this.maxZoom(), next));
    if (clamped === k) return;
    this.tx.set(p.x - ((p.x - this.tx()) / k) * clamped);
    this.ty.set(p.y - ((p.y - this.ty()) / k) * clamped);
    this.zoom.set(clamped);
  }

  expandAll(): void {
    const h = this.hierarchy();
    const all = new Set<string>();
    for (const n of h.byId.values()) if (h.isGroup(n)) all.add(n.id);
    this.expanded.set(all);
  }

  collapseAll(): void {
    this.expanded.set(new Set());
  }

  /** Expands or collapses a group. Resolves to false when `beforeExpand` vetoed it. */
  async toggle(id: string, open?: boolean): Promise<boolean> {
    const node = this.hierarchy().byId.get(id);
    if (!node) return false;
    const current = this.expandedSet();
    const next = open ?? !current.has(id);
    if (next === current.has(id)) return true;
    if (next) {
      const allowed = await (this.hooks().beforeExpand?.(node) ?? true);
      if (!allowed) return false;
    }
    this.holdStill(id);
    if (next) this.opened = id;
    const set = new Set(this.expandedSet());
    if (next) set.add(id);
    else set.delete(id);
    this.expanded.set(set);
    return true;
  }

  /** Shows only a node, what it is connected to and the groups around them. */
  isolate(id: string): void {
    this.selected.set(null);
    this.hover.set(null);
    this.isolated.set(id);
  }

  /** Leaves the isolated view. */
  showAll(): void {
    this.isolated.set(null);
  }

  /** Shows the next page of a group's children. */
  showMore(groupId: string): void {
    const now = this.shown().get(groupId) ?? this.pageSize();
    const map = new Map(this.shown());
    map.set(groupId, now + this.pageSize());
    this.holdStill(groupId);
    this.shown.set(map);
  }

  /**
   * Opens every group around a node, pins it and brings it to the centre.
   * It also works while the graph is hidden or the node has not arrived yet:
   * the request then waits for a canvas with a size, or for up to five
   * seconds for the node. Resolves to true once the node is centred, and to
   * false when the wait ran out or another `reveal` took over.
   */
  reveal(id: string): Promise<boolean> {
    this.settleReveal(false);
    return new Promise<boolean>((resolve) => {
      const pending: PendingReveal = { id, resolve, started: false };
      this.pendingReveal = pending;
      if (!this.startReveal()) {
        pending.timer = setTimeout(() => this.pendingReveal === pending && this.settleReveal(false), REVEAL_WAIT);
      }
    });
  }

  /** Opens the groups around the pending node, once the node is known. */
  private startReveal(): boolean {
    const pending = this.pendingReveal;
    if (!pending || pending.started) return !!pending;
    const id = pending.id;
    const nodes = this.allNodes();
    const h = this.hierarchy();
    if (!h.byId.has(id)) return false;
    pending.started = true;
    clearTimeout(pending.timer);
    // A node that the isolated view leaves out can only be shown in the whole graph.
    if (this.isolation() && this.view().rep.get(id) !== id) this.isolated.set(null);
    const chain = ancestorsOf(nodes, id);
    const set = new Set(this.expandedSet());
    const shown = new Map(this.shown());
    let child = id;
    for (const parent of chain) {
      set.add(parent);
      const index = (h.children.get(parent) ?? []).findIndex((c) => c.id === child);
      const have = shown.get(parent) ?? this.pageSize();
      if (index >= have) shown.set(parent, index + 1);
      child = parent;
    }
    this.shown.set(shown);
    this.expanded.set(set);
    this.selected.set(id);
    this.active.set(id);
    // When nothing had to open, the layout does not run again.
    this.tryCentre();
    return true;
  }

  /** Centres the pending node as soon as it is on screen and the canvas has a size. */
  private tryCentre(): void {
    const pending = this.pendingReveal;
    const size = this.size();
    if (!pending?.started || !this.fitted || !size.width || !size.height) return;
    const scene = this.scene();
    const rect = scene?.view.rep.get(pending.id) === pending.id ? scene.layout.nodes.get(pending.id) : undefined;
    if (!rect) return;
    this.centreRect(rect);
    this.glide();
    this.settleReveal(true);
  }

  private settleReveal(done: boolean): void {
    const pending = this.pendingReveal;
    if (!pending) return;
    clearTimeout(pending.timer);
    this.pendingReveal = null;
    pending.resolve(done);
  }

  // ------------------------------------------------------------------ dev-mode checks

  private warnDropped(dropped: readonly CxDroppedEdge[]): void {
    for (const reason of ['unknown-end', 'ancestor', 'self'] as const) {
      if (this.warnedDropped.has(reason)) continue;
      const hits = dropped.filter((d) => d.reason === reason);
      if (!hits.length) continue;
      this.warnedDropped.add(reason);
      const why = {
        'unknown-end': 'an end that is not a node',
        ancestor: 'one end inside the other',
        self: 'the same node at both ends',
      }[reason];
      const sample = hits.slice(0, 3).map((d) => d.edge.id ?? `${d.edge.from} -> ${d.edge.to}`);
      console.warn(
        `cx-graph: ${hits.length} edge(s) with ${why} are not drawn, for example ${sample.join(', ')}. ` +
          'See droppedEdges() for the full list.',
      );
    }
  }

  private warnOverflow(): void {
    for (const el of this.host.nativeElement.querySelectorAll<HTMLElement>('.cx-node')) {
      const kind = el.dataset['cxKind'] ?? '';
      if (this.warnedOverflow.has(kind) || el.scrollHeight <= el.clientHeight + 1) continue;
      this.warnedOverflow.add(kind);
      console.warn(
        `cx-graph: the content of "${kind}" nodes is ${el.scrollHeight}px high but the box is ${el.clientHeight}px. ` +
          'Set `size` on the node type, or lower `titleLines`.',
      );
    }
  }

  // ------------------------------------------------------------------ edge badges

  protected onBadgeClick(e: EdgeVm): void {
    if (this.suppressClick) return;
    const edge = this.scene()?.view.edges.find((v) => v.id === e.id);
    if (!edge) return;
    const open = this.openEdge() !== e.id;
    this.openEdge.set(open ? e.id : null);
    this.cxEdgeClick.emit({ edges: [...edge.edges], kind: edge.kind });
    if (!open) return;
    afterNextRender(
      () => this.host.nativeElement.querySelector<HTMLElement>('.cx-edge-list__item')?.focus({ preventScroll: true }),
      { injector: this.injector },
    );
  }

  protected pickEdge(list: EdgeListVm, item: EdgeListVm['items'][number]): void {
    this.openEdge.set(null);
    this.cxEdgeClick.emit({ edges: [item.edge], kind: list.kind });
    void this.reveal(item.target);
  }

  protected closeEdgeList(): void {
    const id = this.openEdge();
    if (!id) return;
    this.openEdge.set(null);
    for (const el of this.host.nativeElement.querySelectorAll<HTMLElement>('.cx-edge__badge')) {
      if (el.dataset['cxEdge'] === id) el.focus({ preventScroll: true });
    }
  }

  protected showRelation(id: string): void {
    void this.reveal(id);
  }

  /** Marks what follows as the user's doing, for `cxViewportChange` and `interacting`. */
  protected byUser(): void {
    this.moveSource = 'user';
    clearTimeout(this.sourceTimer);
    // When nothing moved after all, the mark must not stick to a later move.
    this.sourceTimer = setTimeout(() => {
      if (!this.moveTimer) this.moveSource = 'api';
    }, 200);
    this.recent.set(true);
    clearTimeout(this.recentTimer);
    this.recentTimer = setTimeout(() => this.recent.set(false), 600);
  }

  // ------------------------------------------------------------------ lazy children

  private load(parent: CxNode, offset: number, limit: number): void {
    const hook = this.hooks().loadChildren;
    if (!hook || this.loading().has(parent.id)) return;
    this.loading.update((s) => new Set(s).add(parent.id));
    const done = (patch?: CxGraphPatch) => {
      if (patch?.nodes.length || patch?.edges?.length) {
        this.lazy.update((l) => ({
          nodes: [...l.nodes, ...patch.nodes],
          edges: [...l.edges, ...(patch.edges ?? [])],
        }));
      }
      this.loading.update((s) => {
        const next = new Set(s);
        next.delete(parent.id);
        return next;
      });
    };
    const result = hook(parent, { offset, limit });
    if (isThenable<CxGraphPatch>(result)) {
      result.then(done, () => done());
    } else {
      let last: CxGraphPatch | undefined;
      const sub = result.subscribe({
        next: (p) => (last = p),
        error: () => done(),
        complete: () => done(last),
      });
      this.destroyRef.onDestroy(() => sub.unsubscribe());
    }
  }

  // ------------------------------------------------------------------ node events

  protected onNodeClick(vm: CxNodeVm): void {
    if (this.suppressClick) return;
    if (vm.role === 'more') {
      this.showMore(vm.node.id);
      return;
    }
    this.selected.set(this.pinnedId() === vm.id ? null : vm.node.id);
    this.cxNodeClick.emit(vm.node);
  }

  protected onToggleClick(vm: CxNodeVm): void {
    if (this.suppressClick) return;
    void this.toggle(vm.node.id);
  }

  protected onEnter(vm: CxNodeVm, event: PointerEvent): void {
    if (event.pointerType === 'touch' || this.drag?.moved || vm.role === 'more') return;
    clearTimeout(this.hoverTimer);
    const delay = this.hover() ? 60 : 140;
    this.hoverTimer = setTimeout(() => this.hover.set(vm.id), delay);
  }

  protected onLeave(): void {
    clearTimeout(this.hoverTimer);
    this.hoverTimer = setTimeout(() => this.hover.set(null), 220);
  }

  protected onCardEnter(): void {
    clearTimeout(this.hoverTimer);
  }

  protected onFocus(vm: CxNodeVm, event: FocusEvent): void {
    this.active.set(vm.id);
    const el = event.target as HTMLElement;
    if (vm.role !== 'more' && el.matches?.(':focus-visible')) {
      clearTimeout(this.hoverTimer);
      this.hover.set(vm.id);
      this.bringIntoView(vm);
    }
  }

  protected onBlur(): void {
    this.onLeave();
  }

  protected onNodeKey(vm: CxNodeVm, event: KeyboardEvent): void {
    const dir: Record<string, CxPoint> = {
      ArrowRight: { x: 1, y: 0 },
      ArrowLeft: { x: -1, y: 0 },
      ArrowDown: { x: 0, y: 1 },
      ArrowUp: { x: 0, y: -1 },
    };
    if (dir[event.key]) {
      event.preventDefault();
      const next = this.nearest(vm, dir[event.key]);
      if (next) this.focusNode(next.id);
    } else if (event.key === ' ' && vm.role === 'group') {
      event.preventDefault();
      void this.toggle(vm.node.id).then(() => this.focusNode(vm.id));
    }
  }

  protected onKey(event: KeyboardEvent): void {
    if ((event.target as HTMLElement).tagName === 'INPUT') return;
    if (event.key === 'Escape') {
      if (this.openEdge()) {
        event.stopPropagation();
        this.closeEdgeList();
        return;
      }
      if (this.selected() || this.hover()) {
        event.stopPropagation();
      } else if (this.isolation()) {
        event.stopPropagation();
        this.showAll();
      }
      this.selected.set(null);
      this.hover.set(null);
    } else if (event.key === '+' || event.key === '=') {
      this.byUser();
      this.zoomIn();
    } else if (event.key === '-') {
      this.byUser();
      this.zoomOut();
    } else if (event.key === '0') {
      this.byUser();
      this.fit();
    }
  }

  private nearest(from: CxNodeVm, dir: CxPoint): CxNodeVm | null {
    const head = (n: CxNodeVm) => (n.role === 'group' && n.expanded ? Math.min(n.h, 52) : n.h);
    const cx = from.x + from.w / 2;
    const cy = from.y + head(from) / 2;
    let best: CxNodeVm | null = null;
    let bestScore = Infinity;
    for (const n of this.vms()) {
      if (n.id === from.id) continue;
      const dx = n.x + n.w / 2 - cx;
      const dy = n.y + head(n) / 2 - cy;
      const along = dx * dir.x + dy * dir.y;
      const across = Math.abs(dx * dir.y) + Math.abs(dy * dir.x);
      if (along <= 1 || across > along * 2.5) continue;
      const score = along + across * 2;
      if (score < bestScore) {
        bestScore = score;
        best = n;
      }
    }
    return best;
  }

  /** Moves keyboard focus to a visible node. */
  focusNode(id: string): void {
    this.active.set(id);
    afterNextRender(
      () => {
        const el = this.host.nativeElement.querySelector<HTMLElement>(`[data-cx-id="${CSS.escape(id)}"]`);
        el?.focus({ preventScroll: true });
      },
      { injector: this.injector },
    );
  }

  private bringIntoView(vm: CxNodeVm): void {
    const k = this.zoom();
    const size = this.size();
    const pad = 24;
    const h = vm.role === 'group' && vm.expanded ? Math.min(vm.h, 52) : vm.h;
    const left = vm.x * k + this.tx();
    const top = vm.y * k + this.ty();
    if (left < pad) this.tx.update((v) => v + pad - left);
    else if (left + vm.w * k > size.width - pad) this.tx.update((v) => v - (left + vm.w * k - size.width + pad));
    if (top < pad) this.ty.update((v) => v + pad - top);
    else if (top + h * k > size.height - pad) this.ty.update((v) => v - (top + h * k - size.height + pad));
  }

  // ------------------------------------------------------------------ card and legend events

  protected runAction(card: CardVm, action: CxAction, event: Event): void {
    if (action.id === TOGGLE_ACTION) {
      event.preventDefault();
      void this.toggle(card.vm.node.id);
      return;
    }
    if (action.id === ISOLATE_ACTION) {
      event.preventDefault();
      if (this.isolation()?.id === card.vm.id) this.showAll();
      else this.isolate(card.vm.node.id);
      return;
    }
    const e: CxNavigateEvent<any> = { node: card.vm.node, action };
    this.cxNavigate.emit(e);
    this.hooks().navigate?.(e);
  }

  protected unpin(): void {
    this.selected.set(null);
    this.hover.set(null);
  }

  protected toggleEdgeKind(kind: string): void {
    const next = new Set(this.hiddenEdgeKinds());
    if (!next.delete(kind)) next.add(kind);
    this.hiddenEdgeKinds.set(next);
  }

  protected onQuery(event: Event): void {
    this.query.set((event.target as HTMLInputElement).value);
  }

  // ------------------------------------------------------------------ pan and zoom

  private local(event: { clientX: number; clientY: number }): CxPoint {
    const box = this.viewportRef().nativeElement.getBoundingClientRect();
    return { x: event.clientX - box.left, y: event.clientY - box.top };
  }

  protected onPointerDown(event: PointerEvent): void {
    const target = event.target as HTMLElement;
    if (event.button !== 0 || target.closest('.cx-card, .cx-legend, .cx-minimap, .cx-edge-list, .cx-isolate')) return;
    this.pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    this.pressed.set(true);
    if (this.pointers.size === 2) {
      const [a, b] = [...this.pointers.values()];
      this.pinch = { dist: Math.hypot(a.x - b.x, a.y - b.y) || 1, zoom: this.zoom() };
    }
    this.drag = {
      x: event.clientX,
      y: event.clientY,
      tx: this.tx(),
      ty: this.ty(),
      moved: false,
      onNode: !!target.closest('[data-cx-id], .cx-group__toggle, .cx-edge__badge'),
    };
  }

  protected onPointerMove(event: PointerEvent): void {
    if (!this.pointers.has(event.pointerId)) return;
    this.pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (this.pinch && this.pointers.size === 2) {
      const [a, b] = [...this.pointers.values()];
      const mid = this.local({ clientX: (a.x + b.x) / 2, clientY: (a.y + b.y) / 2 });
      this.byUser();
      this.zoomAt((this.pinch.zoom * Math.hypot(a.x - b.x, a.y - b.y)) / this.pinch.dist, mid);
      if (this.drag) this.drag.moved = true;
      return;
    }
    const drag = this.drag;
    if (!drag) return;
    const dx = event.clientX - drag.x;
    const dy = event.clientY - drag.y;
    if (!drag.moved) {
      if (Math.abs(dx) + Math.abs(dy) < 5) return;
      drag.moved = true;
      this.panning.set(true);
      clearTimeout(this.hoverTimer);
      this.hover.set(null);
      try {
        this.viewportRef().nativeElement.setPointerCapture(event.pointerId);
      } catch {
        // The pointer is already gone. Panning still works without capture.
      }
    }
    this.byUser();
    this.tx.set(drag.tx + dx);
    this.ty.set(drag.ty + dy);
  }

  protected onPointerUp(event: PointerEvent): void {
    if (!this.pointers.delete(event.pointerId)) return;
    if (this.pointers.size < 2) this.pinch = null;
    const drag = this.drag;
    if (this.pointers.size) {
      // One finger of a pinch is still down: keep panning from where it is.
      const [p] = [...this.pointers.values()];
      if (drag) Object.assign(drag, { x: p.x, y: p.y, tx: this.tx(), ty: this.ty() });
      return;
    }
    this.drag = null;
    this.pressed.set(false);
    if (!drag) return;
    if (drag.moved) {
      this.panning.set(false);
      this.suppressClick = true;
      setTimeout(() => (this.suppressClick = false));
    } else if (!drag.onNode) {
      this.selected.set(null);
      this.openEdge.set(null);
      const point = this.local(event);
      const k = this.zoom();
      this.cxBackgroundClick.emit({ point, world: { x: (point.x - this.tx()) / k, y: (point.y - this.ty()) / k } });
    }
  }

  protected onWheel(event: WheelEvent): void {
    if ((event.target as HTMLElement).closest('.cx-card, .cx-legend, .cx-edge-list')) return;
    const zoom = event.ctrlKey || event.metaKey || this.wheel() === 'zoom';
    if (!zoom && this.wheel() === 'none') return;
    event.preventDefault();
    this.byUser();
    const unit = event.deltaMode === 1 ? 16 : 1;
    if (zoom) {
      this.zoomAt(this.zoom() * Math.exp(-event.deltaY * unit * 0.01), this.local(event));
    } else {
      this.tx.update((v) => v - event.deltaX * unit);
      this.ty.update((v) => v - event.deltaY * unit);
    }
  }

  protected onMiniPointer(event: PointerEvent): void {
    if (event.type === 'pointerdown') (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
    else if (!(event.buttons & 1)) return;
    const box = (event.currentTarget as HTMLElement).getBoundingClientRect();
    const mini = this.mini();
    const wx = (event.clientX - box.left - mini.ox) / mini.scale;
    const wy = (event.clientY - box.top - mini.oy) / mini.scale;
    const size = this.size();
    this.byUser();
    this.tx.set(size.width / 2 - wx * this.zoom());
    this.ty.set(size.height / 2 - wy * this.zoom());
  }
}
