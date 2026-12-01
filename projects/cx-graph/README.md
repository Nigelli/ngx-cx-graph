# ngx-cx-graph

[![npm version](https://img.shields.io/npm/v/ngx-cx-graph.svg)](https://www.npmjs.com/package/ngx-cx-graph)
[![Live demos](https://img.shields.io/badge/demos-live-2ea44f.svg)](https://nigelli.github.io/ngx-cx-graph/)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

An explorable graph component for Angular. It draws a directed graph as cards and edges, and lets people pan, zoom, collapse groups, search, filter edge kinds, and open a detail card for any node.

The component knows nothing about your application. You tell it what your node and edge kinds look like, you theme it with CSS custom properties, and it calls you back when the user wants to go somewhere.

- Angular 19 or later, standalone, signal based
- No dependencies beyond Angular
- Works with any design system. Presets are included for Nebular, Angular Material and PrimeNG.

## Installation

```bash
npm install ngx-cx-graph
```

## Quick start

```ts
import { Component } from '@angular/core';
import { CxEdge, CxGraphComponent, CxNode } from 'ngx-cx-graph';

@Component({
  selector: 'app-example',
  imports: [CxGraphComponent],
  template: `<cx-graph [nodes]="nodes" [edges]="edges" style="height: 600px" />`,
})
export class ExampleComponent {
  nodes: CxNode[] = [
    { id: 'plan', kind: 'task', label: 'Plan the work', status: 'done' },
    { id: 'run', kind: 'task', label: 'Run the checks', status: 'running' },
    { id: 'report', kind: 'task', label: 'Write the report' },
  ];
  edges: CxEdge[] = [
    { from: 'plan', to: 'run', kind: 'then' },
    { from: 'run', to: 'report', kind: 'then' },
  ];
}
```

This works with no configuration. Unknown kinds get a neutral look, and the colours follow the page's `color-scheme`. The component fills its parent, so give it or its parent a height.

## Data model

```ts
interface CxNode<D = any> {
  id: string;
  kind: string;        // selects the node type
  label?: string;      // main text
  parent?: string;     // id of the group that contains this node
  status?: string;     // mapped to a tone and label by the node type
  childCount?: number; // total children, when not all are loaded yet
  data?: D;            // anything your templates and callbacks need
}

interface CxEdge<D = any> {
  id?: string;
  from: string;
  to: string;
  kind: string;        // selects the edge type
  label?: string;
  data?: D;
}
```

A node becomes a **group** when other nodes name it as their `parent`, when it has a `childCount`, or when its type sets `group: true`. Groups nest.

## Node and edge types

Register types for the whole app with `provideCxGraph`, or per graph with the `nodeTypes` and `edgeTypes` inputs. Inputs win over the provider.

```ts
import { cxNodeType, provideCxGraph } from 'ngx-cx-graph';

provideCxGraph({
  nodeTypes: {
    tool_call: cxNodeType<ToolCallNode>({
      label: 'Tool call',
      plural: 'tool calls',
      icon: 'gear',
      mono: true,
      status: (n) => ({ label: 'Done', tone: 'success' }),
      detail: (n) => [{ label: 'Reason', value: n.data.reason }],
      actions: (n) => [{ id: 'trace', label: 'Open trace event' }],
    }),
    step: cxNodeType({ label: 'Step', icon: 'layers', group: true }),
  },
  edgeTypes: {
    supports: { label: 'Supports', tone: 'success', width: 2 },
    contradicts: { label: 'Contradicts', tone: 'danger', width: 2, dash: [6, 5] },
  },
});
```

| `CxNodeType` member | Purpose |
|---|---|
| `label` | Kind label on the node, the card and the legend. A string or a function of the node. |
| `plural` | Noun for group summaries, for example "tool calls". |
| `icon` | Icon name. See [Icons](#icons). |
| `border` | `'solid'` or `'dashed'`. |
| `mono` | Monospace title, on one line unless `titleLines` says otherwise. |
| `emphasis` | Heavier border and larger title. |
| `group` | Treat as a group even with no children. |
| `size` | `{ width, height }` or a function. Without it the box is 240 wide and as high as the content the type declares. See [Node sizes](#node-sizes). |
| `titleLines`, `subtitleLines` | Lines the title and subtitle may take. Longer text ends in an ellipsis. Default 2 for the title (1 for `mono`) and 1 for the subtitle. |
| `title`, `subtitle`, `ref` | Text. `title` defaults to `node.label`. `ref` is a short reference shown after the kind label. |
| `status` | Returns `{ label, tone }` for the status chip and the colour bar. Without it, `node.status` is mapped by name (`done`, `running`, `failed` and so on). |
| `fill` | Returns a tone that fills the whole node. |
| `detail` | Returns the rows of the detail card. |
| `actions` | Returns the buttons of the detail card. |
| `hideInLegend` | Leave the kind out of the legend. |

| `CxEdgeType` member | Purpose |
|---|---|
| `label` | Name in the legend. |
| `tone` | Colour role. |
| `width` | Stroke width in pixels. Default 1.5. |
| `dash` | SVG dash pattern. |
| `arrow` | Draw an arrowhead. Default true. |
| `layout` | Whether edges of this kind decide where nodes go. Default true. Set it to false for edges that are drawn but must not pull nodes out of order, such as evidence links across a sequence of steps. |
| `render` | Whether edges of this kind are drawn. Default true. With `render: false` the edges still shape the layout, but they are not drawn, not counted, not in the legend and not affected by the legend's filters. Use it for edges that exist only to put nodes in order. |
| `hideInLegend` | Leave the kind out of the legend. |

### Kinds you did not declare

A kind without an entry gets a neutral look, and an undeclared edge kind shapes the layout like any other. To change that, set `defaultNodeType` and `defaultEdgeType`, as inputs or in `provideCxGraph`:

```html
<cx-graph [defaultEdgeType]="{ layout: false, dash: [2, 4] }" ... />
```

A default type is used as it is for every undeclared kind. It is not merged into the declared types. Undeclared kinds are in the legend under their own name (`side_channel` becomes "Side channel"), so they can be filtered.

### Node sizes

The layout needs the size of every box before it draws anything, so content does not resize a box. Without `size`, the height comes from what the type declares:

| Content | Height |
|---|---|
| Kind line and a title of two lines | 76 |
| `mono`: kind line and a title of one line | 56 |
| Each extra line of `titleLines` | + 17 |
| A subtitle, for the nodes where `subtitle` returns text | + 4 + 16 per line of `subtitleLines` |

Text that does not fit its lines ends in an ellipsis. With your own `size`, or with a `cxNodeBody` template, the content has to fit the box you chose. In dev mode the console warns once per kind when it does not.

A **tone** is a colour role: `basic`, `primary`, `success`, `info`, `warning` or `danger`. You can use any other name once you define its three colours. See [Theming](#theming).

## Groups, paging and lazy loading

- A collapsed group is one card that summarises its children by status. Edges to its children merge into one edge with a count. The count is a button: it opens a list of the edges it stands for, and picking one reveals the node at its hidden end.
- When a group opens, its header stays where it is and the view pans just far enough to show the group. A group larger than the view shows its start. `revealOnExpand` changes this: `'none'` never pans, `'fit-group'` also zooms out until the group fits.
- `expandDepth` (default 1) and `collapseThreshold` (default 12) decide which groups start open.
- An open group shows `pageSize` children (default 8) and a "Show more" stub. Edges to the hidden children point at the stub.
- When a group's `childCount` is higher than the number of loaded children, the graph calls `hooks.loadChildren(parent, { offset, limit })` and merges the result.

```ts
hooks: CxGraphHooks = {
  loadChildren: (parent, page) => this.api.children(parent.id, page), // Observable or Promise of { nodes, edges? }
  beforeExpand: (node) => this.permissions.canOpen(node),             // boolean or Promise<boolean>
  navigate: ({ node, action }) => this.router.navigate(['/items', node.id], { queryParams: { tab: action.id } }),
};
```

## Inputs, outputs and methods

| Input | Type | Default | Purpose |
|---|---|---|---|
| `nodes` | `CxNode[]` | `[]` | The nodes. Replace the array to update a live graph. |
| `edges` | `CxEdge[]` | `[]` | The edges. |
| `nodeTypes`, `edgeTypes` | records | `{}` | Types for this graph. |
| `hooks` | `CxGraphHooks` | `{}` | Callbacks to the host. |
| `direction` | `'RIGHT' \| 'DOWN'` | `'RIGHT'` | Layout direction. |
| `layout` | `CxLayoutEngine` | built in | Another layout engine. |
| `layoutOptions` | partial options | | `layerGap`, `nodeGap`, `padding`, `wrapAt`. |
| `layoutStability` | `'full' \| 'preserve'` | `'full'` | `'preserve'` keeps what is on screen in place when the data changes. See [Live graphs](#live-graphs). |
| `revealOnExpand` | `'none' \| 'keep-header' \| 'fit-group'` | `'keep-header'` | What the view does when a group opens. |
| `defaultNodeType`, `defaultEdgeType` | type | | Types for kinds that are not declared. |
| `expandDepth`, `collapseThreshold`, `pageSize` | number | 1, 12, 8 | See above. |
| `highlight` | ids | `null` | Nodes to emphasise, for example one path. The rest is dimmed. |
| `trace` | `'neighbours' \| 'chain' \| number` | `'neighbours'` | What lights up around the hovered or pinned node. See [Large graphs](#large-graphs). |
| `isolateScope` | `'chain' \| number` | `'chain'` | How far an isolated view reaches from its node. |
| `isolateAction` | boolean | `true` | Whether the detail card offers to isolate its node. |
| `reduce` | boolean or edge kinds | `false` | Leave out edges that a longer path of the same kind implies. |
| `toolbar`, `legend`, `minimap` | boolean | `true` | Show the built-in toolbar, legend and minimap. |
| `legendPosition` | `'overlay-left' \| 'overlay-right' \| 'side'` | `'overlay-left'` | Where the legend goes. `'side'` gives it its own column next to the canvas. An open overlay legend covers part of the canvas, and `fit()` and an opening group keep clear of that part when the canvas is at least 732 pixels wide. |
| `cardRelations` | `'count' \| 'list'` | `'count'` | `'list'` adds every relation of the node to the detail card as a link that reveals the other end. |
| `wheel` | `'pan' \| 'zoom' \| 'none'` | `'pan'` | What the mouse wheel does. Ctrl or Cmd plus wheel always zooms. Use `'none'` when the page must keep scrolling. |
| `minZoom`, `maxZoom` | number | 0.2, 2 | Zoom limits. |
| `labels` | partial `CxGraphLabels` | English | Every user-visible string, for translation. |

| Two-way binding | Type | Purpose |
|---|---|---|
| `[(expanded)]` | `ReadonlySet<string> \| null` | Ids of open groups. `null` means "use the defaults". |
| `[(selected)]` | `string \| null` | Id of the pinned node. |
| `[(hiddenEdgeKinds)]` | `ReadonlySet<string>` | Edge kinds switched off in the legend. |
| `[(query)]` | `string` | Search text. |
| `[(legendOpen)]` | `boolean` | Whether the legend is open. |
| `[(isolated)]` | `string \| null` | Id of the node the graph is isolated on. |

Bind these to your router or store to keep the state in the URL.

| Output | Payload | Fires when |
|---|---|---|
| `cxNavigate` | `{ node, action }` | A card action is used. `hooks.navigate` is called too. |
| `cxHover` | `CxNode \| null` | The hovered or focused node changes. |
| `cxNodeClick` | `CxNode` | A node is clicked. |
| `cxEdgeClick` | `{ edges, kind }` | An edge badge is used (`edges` holds every merged edge), or one edge is picked from its list. |
| `cxBackgroundClick` | `{ point, world }` | Empty canvas is clicked. Use it to clear your own state, such as a `highlight`. |
| `cxViewportChange` | `{ x, y, k, source }` | The view moved or zoomed and came to rest. `source` is `'user'` for pan, zoom, minimap and keyboard, and `'api'` for method calls, fits and reveals. |
| `cxInteraction` | `'start' \| 'end'` | `interacting()` changed. |

| Method or signal | Purpose |
|---|---|
| `fit()`, `resetView()` | Show the whole graph, or return to the opening view. |
| `zoomIn()`, `zoomOut()`, `zoomAt(k, point?)`, `zoom()` | Zoom control and the current zoom. |
| `expandAll()`, `collapseAll()`, `toggle(id, open?)` | Group control. |
| `showMore(groupId)` | Show the next page of a group. |
| `isolate(id)`, `showAll()` | Show only a node and what it is connected to, and go back to the whole graph. |
| `impliedCount()` | Number of edges that `reduce` hides. |
| `reveal(id)` | Open every group around a node, pin it and centre it. Use this for deep links. It returns a `Promise<boolean>`. While the graph is hidden (a closed tab, `display: none`) the request waits until the canvas has a size. When the node is not in the graph yet, it waits up to five seconds for it. The promise resolves to `true` once the node is centred, and to `false` when the wait ran out or a later `reveal` took over. |
| `interacting()` | True while the user works with the graph: a pointer is down, the view is being panned or zoomed, or a card or an edge list is open. |
| `droppedEdges()` | The input edges that are not on screen because of what they join. See [Edges that are not drawn](#edges-that-are-not-drawn). |
| `focusNode(id)` | Move keyboard focus to a visible node. |
| `visibleCount()`, `totalCount()`, `matchCount()` | Counts for your own toolbar. |

To build the toolbar from your own components, set `[toolbar]="false"` and call these methods. To add controls to the built-in toolbar, project them with the `cxToolbarEnd` attribute.

## Templates

```html
<cx-graph [nodes]="nodes" [edges]="edges">
  <!-- Render icons with your design system's icon component. -->
  <ng-template cxIcon let-name><mat-icon [svgIcon]="name" /></ng-template>

  <!-- Replace the fields of the detail card for one kind. -->
  <ng-template cxNodeDetail="evidence" let-node>
    <app-evidence-preview [entry]="node.data" />
  </ng-template>

  <!-- Or keep the type's fields and add to them. -->
  <ng-template cxNodeDetail="order" mode="append" let-node let-fields="fields">
    <app-order-lines [order]="node.data" />
  </ng-template>

  <!-- Replace the content of the node box for one kind. -->
  <ng-template cxNodeBody="host" let-node let-status="status">
    <app-host-chip [host]="node.data" />
  </ng-template>
</cx-graph>
```

Leave the kind empty (`cxNodeDetail=""`) to match every kind that has no template of its own. A `cxNodeDetail` template replaces the type's `detail` fields unless it has `mode="append"`, which puts it below them. In both modes the fields are in the template context as `fields`.

### Icons

`icon` on a node type is only a name. Without a `cxIcon` template the name is looked up in a small built-in set (`CX_ICONS`: `list`, `gear`, `doc`, `bulb`, `flag`, `layers`, `server`, `database`, `user`, `shield`, `key`, `globe`, `lock`, `bug`, `target`, `alert`, `question`, `check`, `box`, `circle`). Add more with `provideCxGraph({ icons: { name: 'SVG path data' } })`. With a `cxIcon` template, the name goes to your template and can be anything your icon component accepts.

## Theming

Every colour, font and radius is a CSS custom property. Set them on `cx-graph` or on any ancestor. Anything you leave unset uses a neutral default that follows the page's `color-scheme`, so light and dark work with no setup.

| Property | Used for |
|---|---|
| `--cx-font`, `--cx-font-mono` | Font families |
| `--cx-canvas`, `--cx-dot` | Canvas background and its dot grid |
| `--cx-node-bg`, `--cx-node-border` | Node, card, toolbar and legend surfaces and borders |
| `--cx-surface-2` | Card header, hover states |
| `--cx-group-bg` | Background of an open group |
| `--cx-divider` | Hairlines |
| `--cx-text`, `--cx-hint` | Primary and secondary text |
| `--cx-accent` | Focus ring, pinned outline, primary button |
| `--cx-accent-text`, `--cx-accent-contrast`, `--cx-accent-tint` | Accent as text, text on accent, accent wash |
| `--cx-shadow` | Detail card shadow |
| `--cx-edge-rest` | Opacity of edges that are neither highlighted nor dimmed. Default 0.9, or 0.45 with more than 80 edges on screen. |
| `--cx-node-radius`, `--cx-control-radius` | Corner radii |
| `--cx-<tone>-tint` | Chip background and node fill for a tone |
| `--cx-<tone>-text` | Chip text for a tone |
| `--cx-<tone>-line` | Colour bar, edge and minimap colour for a tone |

Keep `--cx-<tone>-text` on `--cx-<tone>-tint` and `--cx-hint` on `--cx-node-bg` at a contrast of 4.5:1 or more.

A custom tone is three properties:

```css
cx-graph {
  --cx-stale-tint: rgb(147 51 234 / 16%);
  --cx-stale-text: #6b21a8;
  --cx-stale-line: #9333ea;
}
```

### Presets

Each preset is a small CSS file that maps the tokens above to a design system's own custom properties. Import one after your theme, then override whatever you like.

```scss
@import 'ngx-cx-graph/themes/nebular.css';   // Nebular with CSS custom properties mode (the default)
@import 'ngx-cx-graph/themes/material.css';  // Angular Material with Material 3 system tokens (mat.theme)
@import 'ngx-cx-graph/themes/primeng.css';   // PrimeNG 18 or later, styled mode
```

The presets carry no runtime code and add no dependency. To support another design system, copy one and change the right-hand sides.

## Layout

The built-in layout is layered (Sugiyama style): nodes go into layers along the direction of the edges, layers are ordered to reduce crossings, and long edges get their own lane. Each open group is laid out by itself and then treated as one box. A group without internal edges becomes a grid that wraps at `wrapAt` pixels.

To use another engine, such as ELK or dagre, implement one method and pass it as `[layout]` or through `provideCxGraph({ layout })`:

```ts
const engine: CxLayoutEngine = {
  layout(input: CxLayoutInput): CxLayoutResult | Promise<CxLayoutResult> {
    // input.nodes: boxes with sizes and parents. input.edges: visible edges.
    // Return a rectangle per node and a route per edge.
  },
};
```

The result can be a promise, so an engine can run in a web worker.

### When the layout runs

The layout runs when the boxes or the edges it works with change: a node or edge is added or removed, a group opens or closes, an edge kind is switched off, a size changes, or the direction or `layoutOptions` change. It does not run for anything else. A new `nodeTypes` or `edgeTypes` object with the same settings does nothing. A change of label, tone, icon or status is drawn without a layout.

### Live graphs

By default every layout starts from scratch, so a node that arrives can move the nodes that were there. With `layoutStability="preserve"` the graph hands the engine the layout that is on screen (`input.previous`), and the built-in engine then:

- keeps the order of the nodes in every layer, and puts new nodes next to what they connect to;
- keeps every node at its position, and lets a group that grew push its neighbours only as far as it must;
- keeps the cells of a grid, so new children of a group fill on after the existing ones.

The view stays on the node nearest its centre. Some changes still move nodes, because the graph has changed shape: a new edge that puts an existing node in a later layer, a wider node in an earlier layer, and a node or group that got smaller or went away (its scope is packed again, in the same order). A change of direction always starts from scratch.

A custom engine may use `input.previous` or ignore it.

To hold updates back while someone is reading, watch `interacting()` or `(cxInteraction)`.

### Edges that are not drawn

Three kinds of edge in the input are left out:

| Reason | What it is |
|---|---|
| `unknown-end` | `from` or `to` is not the id of a node. |
| `ancestor` | One end contains the other, for example a group and one of its own children. |
| `self` | `from` and `to` are the same node. |

`droppedEdges()` lists them with the reason. In dev mode the console warns once per reason, with a count and the first few edges. An edge between two nodes that are folded into the same collapsed group is not an error and is not listed.

## Large graphs

A graph with hundreds of edges on screen is hard to read however it is laid out. These tools show less of it at a time.

**Trace.** Hovering or pinning a node lights up what it is connected to and dims the rest. With `trace="chain"` that is everything upstream and downstream of the node, following the direction of the edges, instead of only its neighbours. A number lights that many steps in either direction. The edges on the trace are drawn on top of the others.

**Isolate.** The detail card has an Isolate button, and `isolate(id)` or `[(isolated)]` do the same from code. The graph is then laid out again with only that node, what it is connected to and the groups around them. `isolateScope` sets how far that reaches: `'chain'` (default) or a number of steps. A note on the canvas names the node, and its button, Escape or `showAll()` go back to the whole graph and the view it had. Collapsed groups stay collapsed, and a group that is opened shows only the children that belong to the isolated view. `reveal()` of a node outside the isolated view leaves it first.

**Reduce.** `[reduce]="true"` leaves out every edge that a longer path of the same kind already implies: A to C when A to B and B to C are there. Pass a list of edge kinds to reduce only those. What can be reached from where stays the same, so traces and isolated views do not change. The toolbar says how many edges are hidden, and `impliedCount()` gives the number.

**Quieter edges.** With more than 80 edges on screen, edges at rest are drawn fainter, so the nodes and the highlighted edges stand out. Set `--cx-edge-rest` to an opacity to choose it yourself.

All of this works on the graph that is on screen: an edge into a collapsed group counts as an edge to the group.

## Keyboard

| Key | Action |
|---|---|
| Tab | Move into and out of the graph. All nodes share one tab stop. |
| Arrow keys | Move to the nearest node in that direction |
| Enter | Pin or unpin the node. The detail card stays open while pinned. On an edge count: open the list of its edges. |
| Space | Expand or collapse a group |
| Escape | Close the edge list, or unpin and close the card, or leave the isolated view |
| `+`, `-`, `0` | Zoom in, zoom out, fit |

Mouse and touch: drag to pan, Ctrl or Cmd plus wheel or pinch to zoom, hover for the detail card, click to pin it.

## Limits

- Boxes are sized before they are drawn. The height follows the lines a type declares, not the text itself, and longer text ends in an ellipsis.
- The built-in layout is not incremental by default. `layoutStability="preserve"` keeps nodes in place when a graph grows, within the limits described under [Live graphs](#live-graphs).
- Only edges with a count or a label have a badge to click. A plain edge is not interactive. Use `cardRelations="list"` to reach every edge from its node.
- Edges that go from one node to several nodes in an open group are drawn one by one. They are not bundled.
- Nodes cannot be dragged. Positions always come from the layout.
- Nodes outside the viewport are not rendered once more than 300 are visible. Edges are always rendered.

## License

MIT
