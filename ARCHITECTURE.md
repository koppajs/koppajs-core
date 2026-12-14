# Architecture

## System Overview

`@koppajs/koppajs-core` is the runtime package for KoppaJS components. It consumes
`ComponentSource` payloads produced by the KoppaJS Vite plugin, registers them as custom
elements, executes controller code, manages reactive state, processes templates, binds events,
and reconciles DOM updates while preserving custom element instances.

The package is intentionally runtime-focused:

- no virtual DOM
- no runtime dependency tree in production
- no hidden framework scheduler outside the explicit observer and render flow
- explicit boundaries between compilation, runtime state, template processing, and DOM updates

## Primary Runtime Flow

1. `Core.take()` receives a component, plugin, or module.
2. `Core()` initializes the DOM environment once and processes queued registrations.
3. Components are registered with `customElements.define()` in `src/component.ts`.
4. When a component connects:
   - shared per-tag CSS is inserted synchronously before asynchronous work
   - original host content receives local first-presentation paint protection without detaching slots
   - optional dependency imports are resolved from `ComponentSource.deps`
   - obsolete connections are rejected; modules attach and the full live context is built
   - `compiledScript` is invoked when supplied; otherwise controller code is compiled and executed
   - a reactive model is created from controller state; props and component-mode bindings are applied
   - lifecycle hooks, the instance record, and observers are registered; created hooks complete before rendering
   - the template is processed into a `DocumentFragment`
   - events are bound
   - caller slot nodes are captured at the first render attempt and retained across updates and reinitialization, never recaptured from generated wrappers
   - slot content is processed on detached staging nodes; original nodes are transferred only at commit
   - the fragment is reconciled into the host element and local paint protection is released synchronously
5. State mutations schedule re-render work through the model observer pipeline. Every render
   waits for the same created-hook completion. A pending first render can resume on reconnect
   through the existing render lock, while connection versions reject obsolete commits.
6. Disconnect removes CSS synchronously when the last connected host disappears, including hosts
   still initializing. Teardown removes observers, event listeners, and runtime references.
   Connection versions prevent obsolete asynchronous initialization and renders from committing.

Detailed sequence notes live in `docs/architecture/runtime-flow.md`.

## Major Subsystems

### Public Entry And Bootstrap

- `src/index.ts`
- Owns the public `Core` callable and stable exports.
- Queues `take()` calls until initialization.
- Initializes DOM-specific infrastructure once:
  - global event tracking patch
  - HTMLElement extension registration
  - subtree disconnection observer

### Component Runtime

- `src/component.ts`
- Registers custom elements and owns the connect, render, update, and disconnect lifecycle.
- Resolves parent relationships, props, modules, plugins, lifecycle hooks, and style injection.
- Distinguishes two controller execution modes:
  - `options`: creates `userContext` by composing methods and state and binds `this`
  - `composite`: keeps state and methods separate and avoids implicit `this` binding

### Component Tree Readiness

- `src/component-tree-readiness.ts`
- Records first-mount outcomes by connected host inside Core, starting before dependencies.
- Exposes an abortable, one-shot wait for mounted Core hosts in a connected light-DOM tree.
  The tree wait traverses below a Core host only after its local mount completes; it does not
  control rendering or alter `ComponentInstance.readyPromise`.

### Reactive Model

- `src/model.ts`
- Provides proxy-based reactivity, observer batching, watch subscriptions, and state versioning.
- Preserves object and array references through in-place updates where required by the runtime.
- Maintains slot-sidecar identity metadata for reactive arrays used in loop rendering.

### Template Processing

- `src/template-processor.ts`
- Evaluates template expressions and directives such as interpolation, `loop`, `if`, `else`, `ref`, and slot-aware rendering.
- Produces a processed fragment for reconciliation.

### Event Binding And Cleanup

- `src/event-handler.ts`
- Binds declarative native DOM handlers and structured event definitions.
- Supports selector targets, `window`, and `$refs`-based targets.
- Resolves structured targets against the processed template before reconciliation, then binds to
  the committed nodes through reconciliation callbacks before their DOM mutations. This preserves template selector
  scope instead of querying into child-owned rendered templates.
- Binds new nodes before insertion and transfers structured and declarative native bindings onto
  preserved HTML/SVG elements before attribute changes or moves, removing obsolete bindings.
  Synchronous custom-element connection events remain observable. Refs are remapped to the
  same committed identity before `updated` or `mounted`.

- `src/global-event-cleaner.ts`
- Tracks native listener identity (type, callback, capture) and cleans listeners from removed DOM subtrees.
- Synchronizes the same registry with explicit removal, once dispatch and AbortSignal removal;
  failed or pre-aborted registrations never retain callbacks. Internal abort observation is
  detached on every removal path and uses weak target/entry references. A private dependent
  signal shields observation from source-event suppression where `AbortSignal.any` is available.
- Uses one global patch and one global mutation observer, both browser-guarded and idempotent.
- The exact lifetime and compatibility guarantees live in `docs/specs/global-event-tracking-contract.md`.

### DOM Identity And Reconciliation

- `src/utils/reconcile.ts`
- Updates host DOM without replacing preserved custom element instances.
- Matches custom elements by structural identity and optional slot identity.

- `src/utils/identity.ts`
- Owns non-enumerable node identity markers used by reconciliation.

### Script Execution Boundary

- `src/utils/script.ts`
- The explicit runtime boundary for executing controller code emitted by the plugin.
- Injects `$refs`, `$parent`, `$emit`, `$take`, module variables, and resolved dependency bindings.
- `src/component.ts` can instead invoke `ComponentSource.compiledScript` with that same live
  context and resolved dependencies, without calling `compileCode`. Both entries feed the
  existing lifecycle and rendering pipeline; no second runtime engine is introduced.
- Static templates and structured function handlers support a CSP without `unsafe-eval` on
  the precompiled path. Dynamic template expressions remain outside this guarantee.

### Types And Ambient Contracts

- `src/types.ts`
- Public type anchor for the package and the core/plugin contract.
- Hosts public runtime types, lifecycle names, extension interfaces, and ambient declarations.

- `src/globals.d.ts` and `src/kpa.d.ts`
- Public ambient type surface for HTMLElement helpers and `.kpa` module handling.

## Important Contracts

### `ComponentSource`

The `ComponentSource` contract is the critical boundary between this package and the KoppaJS Vite
plugin. At minimum the runtime expects:

- `template`
- `script`
- `style`

All three required fields remain strings. Optional `compiledScript?: CompiledScript` is a
synchronous `(context: ComponentContext, resolvedDeps?: Record<string, unknown>) => ComponentController`
factory. `CompiledScript` is a public type export. A supplied factory takes precedence over
`script`, and failures or invalid results never fall back to runtime compilation. With no
dependency map, its second argument is `undefined`. Producers should use `script: ''`
to avoid duplicate controller code in bundles. Context refs and module properties stay live.

Other optional fields such as `type`, `deps`, `scriptMap`, and `structAttr` are interpreted by
the core. Any breaking change to this contract requires coordinated documentation and an ADR.
See ADR 0008 and `docs/specs/component-runtime-contract.md` for the additive factory contract.

### Extensions

- Plugins install once at the `Core` level and expose per-component setup behavior.
- Modules install once at the `Core` level and attach per-host-element behavior.
- Both are stored in `ExtensionRegistry`.

### Render Scheduling

- The model batches observer notifications with `queueMicrotask`.
- Component renders are scheduled with `requestAnimationFrame`.
- Ancestor renders suppress redundant child self-renders.
- `watchList` can filter updates so components only re-render for relevant path prefixes.

## Architectural Invariants

- `Core()` and DOM setup are idempotent.
- DOM globals must be guarded so importing the package outside the browser stays safe.
- DOM nodes, `Window`, and `Document` are never proxied by the reactive model.
- Full array replacement preserves the live array reference and refreshes slot identities.
- Loop identity must remain stable across structural array mutations.
- Reconciliation must preserve custom element instances whenever identity or position allows it.
- `mounted` is a first-mount lifecycle event, not a reconnect event.
- Canonical slot identity survives model teardown without retaining the destroyed controller.
- Native declarative binding metadata follows node identity; reconnect binds the new context once.
  Parent binding traversal stops below nested custom-element hosts to preserve child ownership.
- Event listeners added during rendering must be removable during disconnect or subtree cleanup.
- Style injection is per component tag and should disappear when the last instance disappears.

## Repository Boundaries

- `src/` is the runtime package. It must not depend on `test/`, `scripts/`, or generated output.
- Root config files own TypeScript, Vite, Vitest, ESLint, Prettier, lint-staged, and commitlint configuration.
- `test/` mirrors runtime concerns and validates behavior under JSDOM using Vitest.
- `scripts/` contains maintenance tooling, including the `.ai/` dump generator.
- `.github/workflows/` owns CI and release automation.
- `.ai/` is generated analysis output and is not authoritative architecture documentation.

## Related Documents

- `docs/architecture/runtime-flow.md`
- `docs/meta/repository-map.md`
- `docs/adr/README.md`
- `docs/specs/component-runtime-contract.md`
