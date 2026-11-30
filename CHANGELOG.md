# Changelog

All notable changes to `ngx-cx-graph` will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.2.0]

No change to the 0.1.0 API. Two defaults are different: a node with a subtitle gets a taller box, and the view pans to show a group when it opens. Everything else is opt-in.

### Added
- `titleLines` and `subtitleLines` on a node type. The title and subtitle end in an ellipsis after that many lines.
- `revealOnExpand` input: `'none'`, `'keep-header'` (default) or `'fit-group'`.
- `legendPosition` input: `'overlay-left'` (default), `'overlay-right'` or `'side'`, which gives the legend its own column.
- `layoutStability="preserve"`: the layout engine gets the layout on screen as `input.previous`, and the built-in engine keeps nodes in place when the graph grows. The view stays on the node nearest its centre.
- Edge badges are buttons. A badge opens a list of the edges it stands for, and picking one reveals the node at its hidden end. New output `cxEdgeClick`.
- `cardRelations="list"`: the detail card lists every relation as a link to the other end.
- `render: false` on an edge type, for edges that shape the layout but are not drawn.
- `defaultNodeType` and `defaultEdgeType`, as inputs and in `provideCxGraph`, for kinds that are not declared.
- `mode="append"` on a `cxNodeDetail` template, and the type's fields in its context as `fields`.
- Outputs `cxViewportChange` (with `source: 'user' | 'api'`) and `cxInteraction`, and the `interacting()` signal.
- Output `cxBackgroundClick`.
- `droppedEdges()` signal, and a dev-mode warning, for edges that are not drawn because an end is unknown, one end contains the other, or both ends are the same node.
- Dev-mode warning, once per kind, when a node's content is higher than its box.

### Changed
- A node whose type has no `size` is as high as its declared content: a subtitle adds a line to the box instead of being cut off.
- Opening a group pans the view just far enough to show the group. The header still stays where it is unless the group would not fit.
- `fit()`, the opening view and an opening group keep clear of an open overlay legend on a canvas of 732 pixels or wider.
- `reveal()` returns a `Promise<boolean>`. It waits for a hidden graph to be shown, and up to five seconds for a node that is not in the graph yet.
- The layout runs only when the boxes or edges change. New `nodeTypes` or `edgeTypes` objects with the same settings, and changes of label, tone or icon, no longer cause a layout.
- The detail card's relation counts leave out edges with `render: false`.

## [0.1.0]

### Added
- `<cx-graph>` component: pan and zoom, collapsible nested groups with paging and lazy loading, detail card on hover or pin, edge filtering, search, minimap and keyboard navigation.
- Built-in layered layout with nested containers, and the `CxLayoutEngine` interface for other engines.
- Theming through `--cx-*` CSS custom properties, with presets for Nebular, Angular Material and PrimeNG.
- `layout: false` on an edge type, for edges that are drawn but do not decide where nodes go.
- Sample apps for Nebular, Angular Material and PrimeNG.
