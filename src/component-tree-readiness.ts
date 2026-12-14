type ConnectionOutcome =
  { status: 'pending' | 'ready' | 'disconnected' } | { status: 'failed'; error: unknown }

interface ComponentConnection {
  outcome: ConnectionOutcome
  listeners: Set<() => void>
}

const connections = new WeakMap<Element, ComponentConnection>()

export function beginComponentConnection(host: HTMLElement): void {
  connections.set(host, { outcome: { status: 'pending' }, listeners: new Set() })
}

export function setComponentConnectionOutcome(
  host: HTMLElement,
  outcome: ConnectionOutcome,
): void {
  const connection = connections.get(host)
  if (!connection) return
  // Disconnect invalidates even a ready connection observed by a still-pending tree wait.
  if (outcome.status !== 'disconnected' && connection.outcome.status !== 'pending') return

  connection.outcome = outcome
  for (const listener of connection.listeners) listener()
}

function disconnectedError(element: Element): Error {
  return new Error(
    `<${element.localName}> disconnected while waiting for component tree readiness`,
  )
}

/**
 * Waits for the first mounts of Core components in an already-connected light-DOM subtree.
 * Aborting stops observation; it does not cancel the underlying component lifecycle.
 * @public
 */
export function whenComponentTreeReady(
  root: HTMLElement,
  signal?: AbortSignal,
): Promise<void> {
  if (signal?.aborted) return Promise.reject(signal.reason)
  if (!root.isConnected) return Promise.reject(disconnectedError(root))

  return new Promise<void>((resolve, reject) => {
    const watched = new Map<Element, ComponentConnection>()
    const rootAncestry = new Set<Node>([root])
    const view = root.ownerDocument.defaultView
    const Observer = view?.MutationObserver ?? MutationObserver
    // A dependent signal still observes abort if another source listener stops propagation.
    const abortSignal =
      signal && typeof AbortSignal.any === 'function' ? AbortSignal.any([signal]) : signal
    const observer = new Observer((records) => {
      if (!checkRoot(records)) return
      scheduleCheck()
    })
    let settled = false
    let checkScheduled = false

    function cleanup(): void {
      settled = true
      observer.disconnect()
      abortSignal?.removeEventListener('abort', onAbort)
      for (const connection of watched.values())
        connection.listeners.delete(scheduleCheck)
      watched.clear()
    }

    function fail(error: unknown): void {
      cleanup()
      reject(error)
    }

    function onAbort(): void {
      fail(abortSignal?.reason)
    }

    function checkRoot(records: MutationRecord[]): boolean {
      if (
        !root.isConnected ||
        records.some(({ removedNodes }) =>
          Array.from(removedNodes).some((node) => rootAncestry.has(node)),
        )
      ) {
        fail(disconnectedError(root))
        return false
      }
      return true
    }

    function scheduleCheck(): void {
      if (settled || checkScheduled) return
      checkScheduled = true
      queueMicrotask(() => {
        checkScheduled = false
        if (!settled) checkTree()
      })
    }

    function checkTree(): void {
      if (abortSignal?.aborted) return onAbort()
      if (!checkRoot(observer.takeRecords())) return
      for (const [element, connection] of watched) {
        if (connection.outcome.status === 'failed') return fail(connection.outcome.error)
        if (connection.outcome.status === 'disconnected' || !root.contains(element)) {
          return fail(disconnectedError(element))
        }
      }

      let pending = false
      const elements: Element[] = [root]
      while (elements.length > 0) {
        const element = elements.pop()!
        const connection = connections.get(element)
        if (connection) {
          const { outcome } = connection
          if (outcome.status === 'failed') return fail(outcome.error)
          if (outcome.status === 'disconnected') return fail(disconnectedError(element))
          if (!watched.has(element)) {
            watched.set(element, connection)
            connection.listeners.add(scheduleCheck)
          }
          if (outcome.status === 'pending') {
            pending = true
            continue
          }
        }
        // Do not inspect caller content that a pending Core ancestor may still replace.
        for (
          let child = element.lastElementChild;
          child;
          child = child.previousElementSibling
        ) {
          elements.push(child)
        }
      }

      if (!pending) {
        cleanup()
        resolve()
      }
    }

    observer.observe(root, { subtree: true, childList: true })
    // Observe the root's removal route without subscribing to unrelated document subtrees.
    for (let node: Node | null = root; node;) {
      const parent: Node | null = node.parentNode ?? (node as ShadowRoot).host ?? null
      if (!parent) break
      rootAncestry.add(parent)
      observer.observe(parent, { childList: true })
      node = parent
    }
    abortSignal?.addEventListener('abort', onAbort, { once: true })
    checkTree()
  })
}
