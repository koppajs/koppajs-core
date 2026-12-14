# Change Log

All notable changes to **@koppajs/koppajs-core** are documented in this file.

This project uses a **manual, tag-driven release process**.
Only tagged versions represent official releases.

This changelog documents **intentional milestones and guarantees**,
not every internal refactor.

---

## [Unreleased]

This section is intentionally empty.

---

## [3.1.0] — Component Tree Readiness

**2026-12-14**

### Added

- `whenComponentTreeReady(root, signal?)` waits for first mounts in a connected Core
  light-DOM subtree and supports cancellation, without changing instance `readyPromise`.

---

## [3.0.14] — Precompiled Controller Entry

**2026-11-23**

### Added

- Official optional `ComponentSource.compiledScript` support and public `CompiledScript`
  type export for synchronous controller factories. Factories receive the live context and
  resolved dependencies and take precedence without runtime compilation or error fallback.
  The required `script` string can be empty to avoid duplicate controller code in bundles.
- Real-browser CSP verification for the precompiled path with static templates and
  structured function handlers. Dynamic template expressions remain outside the
  no-`unsafe-eval` guarantee; lifecycle and string-script behavior remain unchanged.

---

## [3.0.13] — Reconciled Events And Listener Lifetimes

**2026-11-23**

Patch release to keep event bindings on live reconciled DOM nodes and release
central listener-tracking references when native listeners expire or abort.
No public API or published runtime engine requirement changes.

### Fixed

- Keep declarative and structured event listeners on live reconciled DOM targets,
  refresh refs, and remove obsolete bindings across updates and remounts. Preserve
  SVG targets, child-owned handlers, and synchronous custom-element connection events.
- Release central listener-registry entries on AbortSignal cancellation and native once
  dispatch; do not retain pre-aborted or failed registrations. Match native duplicate
  and capture identity, and detach internal abort observers on every removal path.

---

## [3.0.12]

### Changed

- Translate runtime comments into English without changing behavior; preserve
  historical external website labels in validation evidence.

---

## [3.0.11] — Canonical Slots And Reconnect Rendering

**2026-10-31**

Patch release to preserve caller slot identity and restore rendering and native
event bindings across reconnects. Includes development-toolchain and security
updates without changing the public API or published runtime engine requirement.

### Fixed

- Preserve original caller slot nodes across reactive updates and completed teardown/
  reinitialization instead of projecting generated template wrappers as new slot content.
- Resume an interrupted first render on reconnect, wait for created hooks on every
  render path, and reject obsolete commits without duplicating mounted hooks.
- Rebind declarative native events on retained slot nodes to the current controller
  after teardown without duplicate listeners or stale controller bindings.

### Changed

- Override vulnerable development-only glob and minimatch versions with patched
  releases for the rimraf and ESLint/typescript-eslint dependency paths.
- Update the development toolchain to Vite 8, Vitest 5, ESLint 10, JSDOM 30 and
  TypeScript 6, with matching declaration-output and coverage configuration.
- Require Node.js 22.22.2+ or 24.15.0+ on the supported development lines; the
  published runtime package engine remains `>=22`.

---

## [3.0.10] — Local First-Presentation Protection

**2026-10-16**

Patch release to prevent raw slot content from painting outside its unfinished
first template. Navigation remains immediate; no router readiness barrier or new
public API is introduced.

### Fixed

- Protect original slot content locally during asynchronous first rendering so it is
  not painted outside the finished template. Preserve connected nodes and author
  presentation declarations without delaying router replacement or waiting for children.
- Emit first mount and resolve readiness only after a successful render, including
  replacement renders after an aborted first attempt.
- Preserve tracked listeners when synchronous slot transfers reconnect original nodes
  before the global removal observer runs.

---

## [3.0.9] — Native CommonJS Package Entrypoint

**2026-10-16**

Patch release to correct native CommonJS loading of the published package.
ESM imports and the named runtime API remain unchanged.

### Fixed

- Correct the CommonJS bundle extension to `dist/index.cjs` and align `main` and
  `exports.require` so native Node consumers receive the named `Core` function
  under the existing `"type": "module"` package scope. Keep the ESM path unchanged.

### Changed

- Rebuild ordinary pack/publish output through `prepack` and validate actual
  tarballs with native ESM, CommonJS and legacy-main consumers before release.
- Add the packed-package consumer gate to CI on Node 22 and 24 and to local
  `pnpm validate`.

---

## [3.0.8] — Connected Styles And Slot Preservation

**2026-10-16**

Patch release to prevent unstyled component content on connection and preserve
live slot content during asynchronous rendering. No new public API is introduced.
Atomic router transitions still require the separate Router ready/commit contract.

### Fixed

- Insert component CSS synchronously on connection before dependency imports, while still
  removing it when the last connected host disappears.
- Keep live slot content in place during asynchronous template processing and mount hooks;
  preserve original nodes, refs, and listeners when committing the processed template.
- Prevent disconnected or superseded initialization from committing stale DOM or mounting.

---

## [3.0.7] — Release Workflow and Repository Baseline Cleanup

**2026-03-27**

Patch release to finish the repository-side cleanup around the Node.js baseline
update and align release automation with the maintainer default runtime. No
intentional runtime or public API changes.

### Changed

- Removed obsolete tracked `.vscode` defaults from the repository baseline and
  simplified `.gitignore` to ignore editor-local settings consistently
- Normalized `package.json.repository.url` to the npm-compatible
  `git+https://...git` form
- Switched the release workflow to read its Node.js version from `.nvmrc`

---

## [3.0.6] — Node Baseline Relaxation

**2026-03-27**

Patch release to relax the declared Node.js baseline for package consumers,
expand CI coverage to newer supported majors, and align repository workflow
docs with the updated minimum. No intentional runtime or public API changes.

### Changed

- Relaxed the published package Node.js engine to `>=22`
- Expanded CI coverage from only Node 22 to Node 22 and Node 24
- Relaxed repository-local Node.js guidance to a repo-wide minimum of Node.js 22

---

## [3.0.5] — Root Tooling Consolidation And Node 22 Baseline

**2026-03-27**

Patch release to consolidate repository tooling at the root, simplify local
tool invocation, and standardize maintainer workflows on Node.js 22. No
intentional runtime or public API changes.

### Changed

- Moved TypeScript, Vite, Vitest, ESLint, Prettier, lint-staged, and
  commitlint configuration to root-level entry points
- Simplified package scripts and Husky hooks to use the root configuration
  directly
- Pinned repository validation and contributor workflow documentation to
  Node.js 22
- Removed obsolete repository-only maintenance artifacts that no longer match
  the current workflow

---

## [3.0.4] — Documentation Contract And Release Guardrails

**2026-03-27**

Patch release to formalize governed repository-document contracts, strengthen
local release validation, and tighten contributor workflow guidance. No
intentional runtime or public API changes.

### Added

- Added an explicit repository documentation contract spec and a local validator
  for governed root documents

### Changed

- Added `check:docs` to the main quality gate and local pre-commit flow
- Tightened README and contributor governance docs around documentation shape
  and release expectations
- Updated GitHub Actions workflow action runtimes for CI and release automation

---

## [3.0.3] — Tooling Baseline And Ecosystem Cleanup

**2026-03-26**

Patch release to tighten repository quality workflow, align ecosystem-facing
docs, and harden a small helper type contract. No intentional breaking runtime
changes.

### Added

- Added repository meta-layer documents, ADR/spec directories, and explicit
  contributor workflow guidance

### Changed

- Tightened `setValueByPath(...)` typing without widening runtime behavior
- Split source and test TypeScript checks and hardened coverage thresholds
- Simplified lint, format, hook, and CI workflow configuration around the
  current repository baseline
- Updated README ecosystem links to point at the released starter/tooling
  surface

---

## [3.0.2] — Public API Cleanup

**2026-03-11**

Patch release to tighten the public root API surface.
Runtime initialization behavior remains unchanged.

### Changed

- Removed the unintended root export `initDomEnvironment`
- DOM environment initialization continues to happen through `Core()`

---

## [3.0.1] — Badge & CI Fixes

**2026-03-01**

Patch release to fix README badges and CI configuration.
No runtime or API changes.

### Fixed

- License badge now uses static shield (avoids Shields.io cache issues)
- Bundle size badge replaced with static gzip size (removes Bundlephobia dependency)
- CI workflow now runs on push to `main` (enables build status badge)
- ESLint Prettier rule now passes explicit options (prevents formatting drift in CI)
- Added `.editorconfig` with `root = true`

---

## [3.0.0] — Baseline Runtime Release

**2026-03-01**

This release establishes the **stable runtime foundation of KoppaJS**.

It defines the final component model, lifecycle semantics, reactivity rules,
and architectural boundaries that KoppaJS is built upon.

From this version onward, the core runtime is considered **intentionally
defined and stable**, with changes happening only through explicit,
well-justified releases.

---

### Architecture

- Fully **class-free, factory-free, and virtual-DOM-free** runtime design
- Component system built directly on **native Web Components**
- No hidden lifecycle phases or implicit execution paths
- Clear separation of responsibilities across runtime modules
- Explicit teardown and cleanup semantics

---

### Component Model & Lifecycle

- Deterministic lifecycle with explicit hooks:
  - `created`
  - `processed`
  - `beforeMount`
  - `mounted`
  - `beforeUpdate`
  - `updated`
  - `beforeDestroy`
  - `destroyed`
- No implicit lifecycle execution
- Guaranteed cleanup of:
  - watchers
  - reactive effects
  - event listeners
- Predictable registration and destruction flow

---

### Reactivity & Data Flow

- Proxy-based reactive state model
- Referential prop binding (`:prop="state.value"`)
  - Parent and child share the same reference
  - Updates propagate through explicit observation
- No deep or implicit reactivity magic
- Rendering is triggered only by intentional, observable state changes

---

### Template & Rendering

- Inline template directives:
  - `loop`
  - `if` / `else`
  - `ref`
  - `slot`
- Text and attribute interpolation via `{{ expression }}`
- Declarative slot system for composition
- Direct DOM reconciliation (no virtual DOM diffing)

---

### Event System

- Custom event handling with:
  - bubbling support
  - scoped delegation
- Automatic listener cleanup on component destruction
- No global event leakage

---

### Typing & Contracts

- Strong typing throughout the runtime
- `satisfies`-based validation for internal structures
- Dedicated TypeScript configuration for public type generation
- Global type declarations (`globals.d.ts`, `kpa.d.ts`) intentionally provided
  for editor integration and DX
- Clear separation between public API contracts and internal implementation types

---

### Tooling & Quality

- pnpm-based project setup
- Deterministic dependency resolution via committed lockfile
- Vite-based build pipeline:
  - typecheck
  - bundle
  - type generation
- ESLint (flat config) and Prettier enforced
- Vitest test suite following the **KoppaJS “Three Test Rule”**

---

### Guarantees

Starting with `3.0.0`, the following guarantees apply:

- **Explicit runtime behavior**
- **No hidden global state**
- **Deterministic lifecycle execution**
- **Predictable reactivity and rendering**
- **Stability over feature velocity**

---

### Non-Goals

- No virtual DOM
- No implicit runtime magic
- No auto-registration side effects
- No framework-level convenience abstractions
- No hidden global mutations

---

## [0.0.0] — Initial Development Phase

Experimental and exploratory development phase.
No stability or API guarantees.
