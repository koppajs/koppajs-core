# ADR-0009: Track First-Mount Readiness Across a Component Tree

- Status: Accepted
- Date: 2026-12-14

## Context

A consumer such as the router needs to know when a newly inserted route has mounted its
initial component tree. An instance-local promise is unavailable while dependencies resolve,
does not identify children that are created by the first render, and has no failure path.

## Decision

Expose `whenComponentTreeReady(root, signal?)` as an additive package-root export. Track
connection outcomes inside Core, starting before initialization and ending first-mount waiting
after the existing `mounted` hook dispatch. Discover connected light-DOM children below each
ready host, crossing non-Core wrappers without requiring the wrappers to become ready.

## Consequences

- Consumers need neither private instance fields nor assumptions about dependency timing.
- Cancellation detaches tree observers without changing the runtime connection; existing
  `readyPromise`, local first-paint protection, and lifecycle hook error handling remain intact.
- Tree readiness reports terminal initialization and initial-render errors and disconnection,
  not already-handled hook errors, reactive quiescence, shadow content, or paint timing.

## Alternatives considered

- Extend or poll `instance.readyPromise`: no pre-instance signal, and rejecting the existing
  promise would change its semantics for all consumers.
- Wait for every custom-element definition or a fixed number of frames: neither represents
  Core first-mount completion, and unknown or third-party elements could block navigation.
