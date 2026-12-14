<a id="readme-top"></a>

<div align="center">
  <img src="https://public-assets-1b57ca06-687a-4142-a525-0635f7649a5c.s3.eu-central-1.amazonaws.com/koppajs/koppajs-logo-text-900x226.png" width="500" alt="KoppaJS Logo">
</div>

<br>

<div align="center">
  <a href="https://www.npmjs.com/package/@koppajs/koppajs-core"><img src="https://img.shields.io/npm/v/@koppajs/koppajs-core?style=flat-square" alt="npm version"></a>
  <a href="https://github.com/koppajs/koppajs-core/actions"><img src="https://img.shields.io/github/actions/workflow/status/koppajs/koppajs-core/ci.yml?branch=main&style=flat-square" alt="CI Status"></a>
  <a href="./LICENSE"><img src="https://img.shields.io/badge/license-Apache--2.0-blue?style=flat-square" alt="License"></a>
</div>

<br>

<div align="center">
  <h1 align="center">@koppajs/koppajs-core</h1>
  <h3 align="center">Core runtime and component model for KoppaJS</h3>
  <p align="center">
    <i>Reactive components, explicit lifecycle seams, and a small runtime without virtual DOM overhead.</i>
  </p>
</div>

<br>

<div align="center">
  <p align="center">
    <a href="https://github.com/koppajs/koppajs-documentation">Documentation</a>
    &middot;
    <a href="https://github.com/koppajs/create-koppajs">create-koppajs</a>
    &middot;
    <a href="https://github.com/koppajs/koppajs-vite-plugin">Vite Plugin</a>
    &middot;
    <a href="https://github.com/koppajs/koppajs-router">Router</a>
    &middot;
    <a href="https://github.com/koppajs/koppajs-core/issues">Issues</a>
  </p>
</div>

<br>

<details>
<summary>Table of Contents</summary>
  <ol>
    <li><a href="#what-is-koppajs-core">What is KoppaJS Core?</a></li>
    <li><a href="#features">Features</a></li>
    <li><a href="#installation">Installation</a></li>
    <li><a href="#requirements">Requirements</a></li>
    <li><a href="#getting-started">Getting Started</a></li>
    <li><a href="#runtime-model">Runtime Model</a></li>
    <li><a href="#roadmap">Roadmap</a></li>
    <li><a href="#architecture-governance">Architecture & Governance</a></li>
    <li><a href="#community-contribution">Community & Contribution</a></li>
    <li><a href="#license">License</a></li>
  </ol>
</details>

---

## What is KoppaJS Core?

`@koppajs/koppajs-core` is the runtime package at the center of the KoppaJS
stack.

It owns the public bootstrap surface, component registration, DOM runtime
setup, lifecycle coordination, and the stable contracts that other KoppaJS
packages build on top of.

In practice that means:

- applications register components through `Core.take(...)`
- the runtime boots once through `Core()`
- the Vite plugin handles `.kpa` transformation, while core stays focused on
  runtime behavior

---

## Features

- component registration via the stable `Core.take(...)` API
- one-time runtime bootstrap through `Core()`
- reactive component model with explicit methods, refs, props, and lifecycle
  hooks
- modular extension surface for plugins and modules
- no virtual DOM dependency
- published package with ESM, CommonJS, and TypeScript types

---

## Installation

```bash
pnpm add @koppajs/koppajs-core
pnpm add -D @koppajs/koppajs-vite-plugin vite typescript
```

```bash
npm install @koppajs/koppajs-core
npm install -D @koppajs/koppajs-vite-plugin vite typescript
```

The package supports Node.js >= 22 for loading its runtime exports without DOM
shims. Browser APIs are still required for component rendering. Both module
formats expose the named `Core` function:

```js
// ESM
import { Core } from '@koppajs/koppajs-core'
```

```js
// CommonJS
const { Core } = require('@koppajs/koppajs-core')
```

ESM keeps `dist/index.es.js`; CommonJS uses `dist/index.cjs` via `exports.require`
and legacy `main`. Import by package name; the old `dist/index.cjs.js` filename
is not retained or exposed as a package subpath.

The fastest path for most users is still the official starter:

```bash
pnpm create koppajs my-app
```

---

## Requirements

For package consumers:

- a browser-based application environment
- a build pipeline that can consume KoppaJS components, typically Vite plus
  `@koppajs/koppajs-vite-plugin`
- package installation supports Node.js >= 22

For local repository work:

- Node.js 22.22.2+ on the Node 22 line or 24.15.0+ on the Node 24 line
- pnpm >= 10.24.0

These development requirements do not change the published runtime engine (`>=22`).
Consumer build tools have their own requirements: `@koppajs/koppajs-vite-plugin@2.0.0`
accepts Vite 7 or 8 and requires Node.js >= 22.12.0; use a Node version supported by
all tools in your application.

---

## Getting Started

Recommended bootstrap path:

```bash
pnpm create koppajs my-app
cd my-app
pnpm install
pnpm dev
```

Manual registration with the public core API:

```ts
import { Core } from '@koppajs/koppajs-core'

import appView from './app-view.kpa'
import counterComponent from './counter-component.kpa'

Core.take(appView, 'app-view')
Core.take(counterComponent, 'counter-component')
Core()
```

This mirrors the bootstrap used in the official example project.

---

## Runtime Model

KoppaJS Core deliberately keeps its top-level contract small:

- `Core.take(componentSource, name)` registers a component definition
- `Core.take(pluginOrModule)` installs an extension definition
- `Core()` initializes the DOM environment and flushes queued registrations
- repeated `Core()` calls are safe and idempotent

The runtime does not own `.kpa` parsing. That stays in
`@koppajs/koppajs-vite-plugin`, which emits the component source objects that
core consumes at runtime.

### ComponentSource and precompiled controllers

`ComponentSource` requires `template`, `script`, and `style` strings. It also accepts
`compiledScript?: CompiledScript`. The public `CompiledScript` type is
`(context: ComponentContext, resolvedDeps?: Record<string, unknown>) => ComponentController`.
It must return the controller synchronously, not a Promise or thenable.

A supplied factory takes precedence over `script` without calling `compileCode`. Invalid
factories, invalid results, and factory errors fail initialization without string-script
fallback. Omit the factory to retain string-script execution. Dependencies resolve first;
the factory receives their values by key, or `undefined` when `deps` is absent or `null`.
It receives the same live context, including refs and module properties. Both entries use
the existing component modes, lifecycle, rendering, and teardown.

For example, a static template with a structured function handler needs no runtime
controller compilation:

```ts
import { Core, type CompiledScript, type ComponentSource } from '@koppajs/koppajs-core'

const compiledScript: CompiledScript = (context, resolvedDeps = {}) => ({
  state: { value: resolvedDeps.initialValue },
  events: [
    ['click', 'button', () => context.$emit('selected', resolvedDeps.initialValue)],
  ],
})

const confirmButton: ComponentSource = {
  template: '<button type="button">Confirm</button>',
  script: '',
  style: '',
  deps: { initialValue: async () => 42 },
  compiledScript,
}

Core.take(confirmButton, 'confirm-button')
Core()
```

Keep `script: ''` when emitting a precompiled factory to avoid shipping the same controller
as both function and string. The string field remains required. Static templates and
structured function handlers support a CSP without `unsafe-eval`; dynamic template
expressions are not covered. Application code and script/style policies remain the
consumer's responsibility. The core entry does not imply that an existing Vite plugin
version emits precompiled factories automatically.

### Component tree readiness

Use `whenComponentTreeReady` after inserting a view to wait for the first mounts of its
connected KoppaJS light-DOM subtree:

```ts
import { whenComponentTreeReady } from '@koppajs/koppajs-core'

outlet.append(routeRoot)
await whenComponentTreeReady(routeRoot, navigationSignal)
```

The wait includes asynchronous `mounted` hooks and discovered nested Core components. It
rejects on initialization or first-render failure, disconnection, or abort. Unknown and
non-Core wrappers do not block; shadow content, later updates, and paint are not awaited.

The normative contract lives in
[Component Runtime Contract](./docs/specs/component-runtime-contract.md).

---

## Roadmap

- continue hardening the stable runtime contracts
- keep the public bootstrap surface small and explicit
- deepen runtime specs and package-level governance documents
- support ecosystem packages such as the router, component library, and editor
  tooling without growing hidden runtime coupling

---

## Architecture & Governance

Project intent, contributor rules, and documentation contracts live in the local repo meta layer:

- [AI_CONSTITUTION.md](./AI_CONSTITUTION.md)
- [ARCHITECTURE.md](./ARCHITECTURE.md)
- [DECISION_HIERARCHY.md](./DECISION_HIERARCHY.md)
- [DEVELOPMENT_RULES.md](./DEVELOPMENT_RULES.md)
- [TESTING_STRATEGY.md](./TESTING_STRATEGY.md)
- [RELEASE.md](./RELEASE.md)
- [ROADMAP.md](./ROADMAP.md)
- [CHANGELOG.md](./CHANGELOG.md)
- [CONTRIBUTING.md](./CONTRIBUTING.md)
- [CODE_OF_CONDUCT.md](./CODE_OF_CONDUCT.md)
- [docs/specs/README.md](./docs/specs/README.md)
- [docs/specs/repository-documentation-contract.md](./docs/specs/repository-documentation-contract.md)
- [docs/meta/README.md](./docs/meta/README.md)

The file-shape contract for `README.md`, `CHANGELOG.md`, `CODE_OF_CONDUCT.md`, and `CONTRIBUTING.md` is defined in [docs/specs/repository-documentation-contract.md](./docs/specs/repository-documentation-contract.md).

Run the local document guard before committing:

```bash
pnpm run check:docs
```

---

## Community & Contribution

Issues and pull requests are welcome:

https://github.com/koppajs/koppajs-core/issues

Contributor workflow details live in [CONTRIBUTING.md](./CONTRIBUTING.md).

Community expectations live in [CODE_OF_CONDUCT.md](./CODE_OF_CONDUCT.md).

---

## License

Apache License 2.0 — © 2026 KoppaJS, Bastian Bensch
