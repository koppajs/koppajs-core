import { afterEach, describe, expect, it, vi } from 'vitest'
import { Core, whenComponentTreeReady, type ComponentSource } from '../src'
import type { HTMLElementWithInstance } from '../src/types'
import { logger } from '../src/utils/logger'

let nextId = 0

function register(source: Partial<ComponentSource> = {}) {
  const name = `tree-ready-${++nextId}`
  Core.take(
    {
      template: '<p>Ready</p>',
      script: '',
      style: '',
      compiledScript: () => ({}),
      ...source,
    },
    name,
  )
  Core()
  return name
}

function deferred() {
  let resolve!: () => void
  let reject!: (reason: unknown) => void
  const promise = new Promise<void>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

function nextFrame(): Promise<void> {
  return new Promise((resolve) => requestAnimationFrame(() => resolve()))
}

afterEach(() => {
  document.body.replaceChildren()
  vi.restoreAllMocks()
})

describe('public component tree readiness', () => {
  it('starts before instance creation and discovers children after each first mount', async () => {
    const rootDependency = deferred()
    const rootMount = deferred()
    const childMount = deferred()
    const leafMount = deferred()
    const rootEntered = deferred()
    const childEntered = deferred()
    const leafEntered = deferred()
    const never = deferred()
    const discardedName = register({ deps: { pending: () => never.promise } })
    const leafName = register({
      compiledScript: () => ({
        mounted: async () => {
          leafEntered.resolve()
          await leafMount.promise
        },
      }),
    })
    const childName = register({
      compiledScript: () => ({
        mounted: async () => {
          childEntered.resolve()
          await childMount.promise
          root.querySelector(childName)!.append(document.createElement(leafName))
        },
      }),
    })
    customElements.define('tree-unrelated-wrapper', class extends HTMLElement {})
    const rootName = register({
      deps: { pending: () => rootDependency.promise },
      template: `<main><tree-unknown-wrapper><tree-unrelated-wrapper><${childName}></${childName}></tree-unrelated-wrapper></tree-unknown-wrapper></main>`,
      compiledScript: () => ({
        mounted: async () => {
          rootEntered.resolve()
          await rootMount.promise
        },
      }),
    })
    const root = document.createElement(rootName) as HTMLElementWithInstance
    root.append(document.createElement(discardedName))
    document.body.append(root)
    const completed = vi.fn()
    const readiness = whenComponentTreeReady(root).then(completed)
    expect(root.instance).toBeUndefined()
    expect(completed).not.toHaveBeenCalled()

    rootDependency.resolve()
    await Promise.all([rootEntered.promise, childEntered.promise])
    await nextFrame()
    expect(root.querySelector(discardedName)).toBeNull()
    expect(completed).not.toHaveBeenCalled()

    rootMount.resolve()
    await root.instance!.readyPromise
    expect(completed).not.toHaveBeenCalled()

    childMount.resolve()
    await leafEntered.promise
    await nextFrame()
    expect(completed).not.toHaveBeenCalled()
    leafMount.resolve()
    await readiness
    expect(completed).toHaveBeenCalledOnce()
    await expect(whenComponentTreeReady(root)).resolves.toBeUndefined()
  })

  it('ignores unknown elements and shadow content, but traverses native wrappers', async () => {
    const pending = deferred()
    const name = register({ deps: { pending: () => pending.promise } })
    const root = document.createElement('main')
    root.innerHTML = '<div><tree-never-defined></tree-never-defined></div>'
    root
      .firstElementChild!.attachShadow({ mode: 'open' })
      .append(document.createElement(name))
    document.body.append(root)
    await expect(whenComponentTreeReady(root)).resolves.toBeUndefined()
  })

  it('rejects with the dependency error for both active and later observers', async () => {
    const dependency = deferred()
    const name = register({ deps: { pending: () => dependency.promise } })
    const root = document.createElement(name)
    document.body.append(root)
    const error = new Error('Cannot load controller dependency')
    const readiness = expect(whenComponentTreeReady(root)).rejects.toBe(error)
    dependency.reject(error)
    await readiness
    await expect(whenComponentTreeReady(root)).rejects.toBe(error)
  })

  it('handles a dependency rejection even when another loader throws synchronously', async () => {
    const dependency = deferred()
    const error = new Error('Synchronous loader failure')
    const name = register({
      deps: {
        pending: () => dependency.promise,
        broken: () => {
          throw error
        },
      },
    })
    const root = document.createElement(name)
    document.body.append(root)
    await expect(whenComponentTreeReady(root)).rejects.toBe(error)
    dependency.reject(new Error('Other loader failed later'))
    await nextFrame()
  })

  it('rejects for initial template failures without changing instance-level recovery', async () => {
    const name = register({
      template: '<p loop="broken">{{ item }}</p>',
      compiledScript: () => ({ state: { items: ['Ready'] } }),
    })
    const root = document.createElement(name) as HTMLElementWithInstance
    document.body.append(root)
    const instance = root.instance!
    const instanceReady = vi.fn()
    void instance.readyPromise.then(instanceReady)
    await expect(whenComponentTreeReady(root)).rejects.toThrow('Invalid loop binding')
    expect(instanceReady).not.toHaveBeenCalled()

    instance.template.content.querySelector('p')!.setAttribute('loop', 'item in items')
    instance.state!.items = ['Recovered']
    await instance.readyPromise
    expect(root.textContent).toBe('Recovered')
    await expect(whenComponentTreeReady(root)).rejects.toThrow('Invalid loop binding')
  })

  it('preserves the log-and-continue policy for thrown lifecycle callbacks', async () => {
    const error = new Error('User mounted hook failed')
    const logged = vi.spyOn(logger, 'errorWithContext')
    const name = register({
      compiledScript: () => ({
        mounted: async () => {
          throw error
        },
      }),
    })
    const root = document.createElement(name) as HTMLElementWithInstance
    document.body.append(root)
    await expect(whenComponentTreeReady(root)).resolves.toBeUndefined()
    await expect(root.instance!.readyPromise).resolves.toBeUndefined()
    expect(logged).toHaveBeenCalledWith(
      'Hook "mounted" callback failed',
      { hook: 'mounted' },
      error,
    )
  })

  it('rejects when a discovered pending child disconnects, even if it reconnects immediately', async () => {
    const dependency = deferred()
    const name = register({ deps: { pending: () => dependency.promise } })
    const root = document.createElement('section')
    const child = document.createElement(name)
    root.append(child)
    document.body.append(root)
    const readiness = expect(whenComponentTreeReady(root)).rejects.toThrow(
      `<${name}> disconnected`,
    )
    child.remove()
    root.append(child)
    await readiness
    const reconnected = whenComponentTreeReady(root)
    dependency.resolve()
    await expect(reconnected).resolves.toBeUndefined()
  })

  it('rejects a detached or removed plain root without a component callback on the root', async () => {
    const dependency = deferred()
    const name = register({ deps: { pending: () => dependency.promise } })
    const root = document.createElement('section')
    const parent = document.createElement('div')
    await expect(whenComponentTreeReady(root)).rejects.toThrow('<section> disconnected')
    root.append(document.createElement(name))
    parent.append(root)
    document.body.append(parent)
    const readiness = expect(whenComponentTreeReady(root)).rejects.toThrow(
      '<section> disconnected',
    )
    parent.remove()
    await readiness
  })

  it('does not re-run mounted on a reconnect while the previous dispatch is pending', async () => {
    const mount = deferred()
    const mounted = vi.fn(() => mount.promise)
    const name = register({ compiledScript: () => ({ mounted }) })
    const root = document.createElement(name) as HTMLElementWithInstance
    document.body.append(root)
    const first = expect(whenComponentTreeReady(root)).rejects.toThrow('disconnected')
    await nextFrame()
    expect(mounted).toHaveBeenCalledOnce()
    const instance = root.instance
    root.remove()
    document.body.append(root)
    await first
    expect(root.instance).toBe(instance)
    const completed = vi.fn()
    const second = whenComponentTreeReady(root).then(completed)
    await nextFrame()
    expect(completed).not.toHaveBeenCalled()
    mount.resolve()
    await second
    expect(mounted).toHaveBeenCalledOnce()
    expect(completed).toHaveBeenCalledOnce()
  })

  it('aborts only its own wait, removes observation and preserves the exact reason', async () => {
    const dependency = deferred()
    const name = register({ deps: { pending: () => dependency.promise } })
    const root = document.createElement(name)
    document.body.append(root)
    const controller = new AbortController()
    controller.signal.addEventListener('abort', (event) =>
      event.stopImmediatePropagation(),
    )
    const reason = new Error('Navigation superseded')
    const disconnect = vi.spyOn(MutationObserver.prototype, 'disconnect')
    const aborted = expect(whenComponentTreeReady(root, controller.signal)).rejects.toBe(
      reason,
    )
    const disconnected = disconnect.mock.calls.length
    controller.abort(reason)
    await aborted
    expect(disconnect).toHaveBeenCalledTimes(disconnected + 1)
    await expect(whenComponentTreeReady(root, controller.signal)).rejects.toBe(reason)

    const readiness = whenComponentTreeReady(root)
    dependency.resolve()
    await expect(readiness).resolves.toBeUndefined()
  })
})
