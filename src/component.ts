import {
  bindNativeEvents,
  bindNativeEventsForComposite,
  prepareEvents,
  reconcileNativeEvents,
} from './event-handler'
import {
  beginComponentConnection,
  setComponentConnectionOutcome,
} from './component-tree-readiness'
import { cleanupSubtree } from './global-event-cleaner'
import { createModel } from './model'
import { processTemplate } from './template-processor'
import {
  bindMethods,
  compileCode,
  createHookRegistry,
  ExtensionRegistry,
  evaluateExpression,
  getExpectedPropTypeName,
  getValueByPath,
  hasComponentInstance,
  hookEmit,
  hookOn,
  isSimplePathExpression,
  kebabToCamel,
  setValueByPath,
  bindOnce,
  logger,
  reconcileDOM,
} from './utils'

import { Core } from '.'
import {
  lifecycleHooks,
  type AnyFn,
  type ComponentInstance,
  type ComponentSource,
  type ComponentContext,
  type State,
  type Events,
  type HTMLElementWithInstance,
  type Props,
  type Refs,
} from './types'
import { composeBySource } from './compose'

/**
 * Internal type extending ComponentInstance with runtime-only properties.
 * These properties are not part of the public API but are used internally
 * for rendering coordination and state tracking.
 */
interface ComponentInstanceInternal extends ComponentInstance {
  /** Flag indicating if the component is currently rendering */
  isRendering?: boolean
  /** Last rendered state version for change detection */
  _lastRenderedStateVersion?: number
}

/**
 * Internal type extending State with runtime metadata.
 * Used during lifecycle hooks to pass changed paths information.
 */
interface StateWithMetadata extends State {
  /** Paths that changed since last render, available in lifecycle hooks */
  changedPaths?: Set<string>
}

/**
 * Gets the parent component instance for an element.
 * @param el - Element to find parent for
 * @returns Parent component instance or undefined
 */
function getParentInstance(el: Element): ComponentInstance | undefined {
  const rootNode = el.getRootNode()
  const parent =
    el.parentElement ?? (rootNode instanceof ShadowRoot ? rootNode.host : undefined)

  if (hasComponentInstance(parent)) {
    return parent.instance
  }

  return undefined
}

/**
 * Processes slot elements in component template.
 * Replaces <slot> elements with content from host element.
 * @param container - Template fragment containing slot elements
 * @param host - Host element containing slot content
 */
export function processSlots({
  container,
  host,
}: {
  container: DocumentFragment
  host: HTMLElement
}): void {
  const slotContent = Array.from(host.childNodes).filter(
    (node) => node.nodeType === Node.ELEMENT_NODE || node.nodeType === Node.TEXT_NODE,
  )

  const slotMap: Record<string, Node[]> = {}

  for (const node of slotContent) {
    const slotName =
      node instanceof HTMLElement && node.hasAttribute('slot')
        ? node.getAttribute('slot')!
        : 'default'

    if (!slotMap[slotName]) {
      slotMap[slotName] = []
    }

    slotMap[slotName].push(node)
  }

  container.querySelectorAll('slot').forEach((slotElement) => {
    const slotName = slotElement.getAttribute('name') || 'default'
    const replacementNodes = slotMap[slotName]

    if (replacementNodes && replacementNodes.length > 0) {
      replacementNodes.forEach((node) => {
        slotElement.parentNode!.insertBefore(node, slotElement)
      })
    }

    slotElement.remove()
  })
}

/** Stage slot processing off-DOM; move the original nodes only at commit time. */
function prepareSlots(container: DocumentFragment, slotContent: Node[], refs: Refs) {
  const originals = new Map<Node, Node>()
  const snapshots = new Map<
    Node,
    { attributes: Map<string, string>; children: Node[]; value: string | null }
  >()
  const remapRefs = () => {
    for (const key of Object.keys(refs)) {
      const original = originals.get(refs[key])
      if (original instanceof HTMLElement) refs[key] = original
    }
  }
  if (!container.querySelector('slot')) return { commit: () => {}, remapRefs }
  const stagedHost = document.createElement('div')
  const stage = (node: Node): Node => {
    const clone = node.cloneNode(false)
    originals.set(clone, node)
    if (!(node instanceof HTMLElement && node.tagName.includes('-'))) {
      for (const child of node.childNodes) clone.appendChild(stage(child))
    }
    snapshots.set(clone, {
      attributes: new Map(
        node instanceof HTMLElement
          ? Array.from(node.attributes, (attr) => [attr.name, attr.value])
          : [],
      ),
      children: Array.from(clone.childNodes),
      value: clone.nodeValue,
    })
    return clone
  }
  for (const node of slotContent) stagedHost.appendChild(stage(node))
  processSlots({ container, host: stagedHost })

  const commit = () => {
    const restore = (node: Node): Node => {
      const original = originals.get(node)
      const snapshot = snapshots.get(node)
      const children = Array.from(node.childNodes)
      const restoredChildren = children.map(restore)
      if (!original || !snapshot) {
        children.forEach((child, i) => {
          if (restoredChildren[i] !== child) child.replaceWith(restoredChildren[i])
        })
        return node
      }
      if (original instanceof HTMLElement && node instanceof HTMLElement) {
        // Apply processing changes only; keep modifications made through live refs in hooks.
        for (const name of snapshot.attributes.keys()) {
          if (!node.hasAttribute(name)) original.removeAttribute(name)
        }
        for (const attr of Array.from(node.attributes)) {
          if (snapshot.attributes.get(attr.name) !== attr.value) {
            original.setAttribute(attr.name, attr.value)
          }
        }
        if (
          !original.tagName.includes('-') &&
          (children.length !== snapshot.children.length ||
            children.some((child, i) => child !== snapshot.children[i]))
        ) {
          original.replaceChildren(...restoredChildren)
        }
      } else if (node.nodeValue !== snapshot.value) {
        original.nodeValue = node.nodeValue
      }
      return original
    }
    for (const child of Array.from(container.childNodes)) {
      const restored = restore(child)
      if (restored !== child) child.replaceWith(restored)
    }
    remapRefs()
  }
  return { commit, remapRefs }
}

/** Keep live slots measurable without painting them outside their first template. */
function protectFirstPresentation(host: HTMLElement): () => void {
  const properties = ['opacity', 'transition-property'] as const
  const saved = properties.map((name) => ({
    name,
    value: host.style.getPropertyValue(name),
    priority: host.style.getPropertyPriority(name),
  }))
  // Transitions outrank !important opacity and could otherwise animate raw slots.
  host.style.setProperty('transition-property', 'none', 'important')
  host.style.setProperty('opacity', '0', 'important')
  const protectedPriorities = properties.map((name) =>
    host.style.getPropertyPriority(name),
  )
  return () => {
    for (const [index, { name, value, priority }] of saved.entries()) {
      const protectedValue = name === 'opacity' ? '0' : 'none'
      if (
        host.style.getPropertyValue(name) !== protectedValue ||
        host.style.getPropertyPriority(name) !== protectedPriorities[index]
      )
        continue
      if (value) host.style.setProperty(name, value, priority)
      else host.style.removeProperty(name)
    }
  }
}

/**
 * Validates a prop value against its definition.
 * @param propName - Name of the prop
 * @param propValue - Value to validate
 * @param props - Props definition object
 * @returns True if prop is valid, false otherwise
 */
export function validateProp({
  propName,
  propValue,
  props,
}: {
  propName: string
  propValue: unknown
  props: Props
}): boolean {
  const propOptions = props[propName]
  const pValue = propValue ?? propOptions?.default

  if (!propOptions) return true

  const expectedType = getExpectedPropTypeName(propOptions.type)
  const actualType = Array.isArray(pValue) ? 'array' : typeof pValue

  const typeChecks: Record<string, boolean> = {
    string: actualType === 'string',
    number: actualType === 'number',
    boolean: actualType === 'boolean',
    array: Array.isArray(pValue),
    object: actualType === 'object' && pValue !== null && !Array.isArray(pValue),
    function: actualType === 'function',
  }

  // If expected type is unknown, skip runtime type validation
  const typeMatches =
    expectedType === 'unknown' ? true : (typeChecks[expectedType] ?? false)

  if (!typeMatches) {
    logger.error(
      `Prop "${propName}" should be of type "${expectedType}", but got "${actualType}".`,
      pValue,
    )
    return false
  }

  if (
    propOptions.regex &&
    typeof pValue === 'string' &&
    !new RegExp(propOptions.regex).test(pValue)
  ) {
    logger.error(`Prop "${propName}" does not match regex "${propOptions.regex}".`)
    return false
  }

  return true
}

/**
 * Processes component props from element attributes.
 * Handles static props, dynamic props, and two-way bindings.
 * @param ele - Component element
 * @param parent - Parent component instance
 * @param props - Props definition
 * @param state - Component state to populate
 */
function processProps({
  ele,
  parent,
  props,
  state,
}: {
  ele: HTMLElement
  parent: ComponentInstance | undefined
  props: Props
  state: State
}) {
  const hasDefinedProps = Object.keys(props).length > 0

  const defineBoundProp = (propName: string, parentPath: string) => {
    Object.defineProperty(state, propName, {
      enumerable: true,
      configurable: true,
      get() {
        if (!parent) return undefined
        return getValueByPath(parent.state, parentPath)
      },
      set(next) {
        if (!parent || !parent.state) return

        try {
          setValueByPath(parent.state, parentPath, next)
        } catch (error) {
          logger.errorWithContext(
            `Failed to set bound prop "${propName}" → "${parentPath}"`,
            { propName, parentPath },
            error,
          )
        }
      },
    })
  }

  for (const attr of ele.attributes) {
    const isDynamic = attr.name.startsWith(':')
    const propName = kebabToCamel(attr.name.substring(isDynamic ? 1 : 0))

    // ignore ":" without parent (SSR, standalone, etc.)
    if (isDynamic && !parent) continue

    // If component declares props, validate against it (as far as possible)
    const isAllowed =
      !hasDefinedProps || (props[propName] && props[propName] !== undefined)

    if (!isAllowed) continue

    // STATIC
    if (!isDynamic) {
      const value = attr.value !== '' ? attr.value : true

      if (!hasDefinedProps || validateProp({ propName, propValue: value, props })) {
        state[propName] = value
      }

      continue
    }

    // DYNAMIC
    const expr = attr.value?.trim() ?? ''

    // If it's a simple path, create a true binding (two-way)
    if (expr && isSimplePathExpression(expr)) {
      // validate based on current value (read)
      const currentValue = getValueByPath(parent!.state, expr)

      if (
        !hasDefinedProps ||
        validateProp({ propName, propValue: currentValue, props })
      ) {
        defineBoundProp(propName, expr)
      }

      continue
    }

    // Otherwise: evaluate expression one-way (read-only)
    const evaluated = expr ? evaluateExpression(expr, parent!.state) : undefined

    if (!hasDefinedProps || validateProp({ propName, propValue: evaluated, props })) {
      state[propName] = evaluated
    }
  }

  // Defaults / required
  for (const [propName, propOptions] of Object.entries(props)) {
    if (!(propName in state)) {
      if (propOptions.default !== undefined) {
        state[propName] = propOptions.default
      } else if (propOptions.required) {
        logger.error(`Required prop "${propName}" is missing.`)
      }
    }
  }
}

/**
 * Registers a component with the custom elements registry.
 * @param componentName - Custom element tag name
 * @param source - Component source with template, script, and style
 */
export function registerComponent(componentName: string, source: ComponentSource): void {
  const connectedHosts = new Set<HTMLElement>()

  customElements.define(
    componentName,
    class extends HTMLElement {
      private template: HTMLTemplateElement

      /**
       * Public instance property for type compatibility with HTMLElementWithInstance.
       */
      public instance?: ComponentInstance

      // Cleanup state for deterministic teardown
      private _connectionVersion = 0
      private _isDisconnected = false
      private _hasRendered = false
      private _slotContent?: Node[]
      private _resumeRender?: () => Promise<void>
      private _mountCompletion?: Promise<void>
      private _releaseFirstPresentation?: () => void
      private _model?: ReturnType<typeof createModel>
      private _observerFn?: () => void
      private _renderAborted = false
      private _pendingRender: (() => Promise<void>) | null = null
      private _eventCleanup: (() => void) | null = null // Cleanup for setupEvents listeners (including window)

      constructor() {
        super()
        this.template = document.createElement('template')
        this.template.innerHTML = source.template
      }

      async connectedCallback() {
        const host = this as HTMLElementWithInstance
        const connectionVersion = ++this._connectionVersion
        this._isDisconnected = false
        this._renderAborted = false
        this._pendingRender = null
        beginComponentConnection(this)
        try {
          if (!this._hasRendered && !this._releaseFirstPresentation) {
            this._releaseFirstPresentation = protectFirstPresentation(this)
          }
          await this.initializeConnection(host, connectionVersion)
        } catch (error) {
          if (connectionVersion !== this._connectionVersion || this._isDisconnected)
            return
          this.releaseFirstPresentation()
          setComponentConnectionOutcome(this, { status: 'failed', error })
          logger.errorWithContext('Error during initialization', { componentName }, error)
        }
      }

      private async initializeConnection(
        host: HTMLElementWithInstance,
        connectionVersion: number,
      ) {
        connectedHosts.add(this)
        if (!document.head.querySelector(`style#style-${componentName}`)) {
          const style = document.createElement('style')
          style.id = `style-${componentName}`
          style.textContent = source.style
          document.head.appendChild(style)
        }

        // ============================================================
        // SCENARIO 1: RERENDER/RECONNECT - Reuse existing instance
        // ============================================================
        // Reuse an existing instance after disconnect/connect
        // instead of creating a new one
        if (host.instance && this._model && this._observerFn) {
          const existingInstance = host.instance
          const parent = getParentInstance(host)

          // Update the parent reference, which may have changed
          existingInstance.$parent = parent

          // Reset disconnected state for reconnect
          this._isDisconnected = false
          this._renderAborted = false
          this._pendingRender = null

          // Re-add observer in case disconnectedCallback already removed it
          this._model.addObserver(this._observerFn)

          // Reprocess props, which may have changed
          if (existingInstance.props && existingInstance.state) {
            processProps({
              ele: host,
              parent,
              props: existingInstance.props,
              state: existingInstance.state,
            })
          }

          if (!this._hasRendered && this._resumeRender) {
            await this._resumeRender()
          } else if (this._mountCompletion) {
            await this._mountCompletion
            if (connectionVersion === this._connectionVersion && !this._isDisconnected) {
              setComponentConnectionOutcome(this, { status: 'ready' })
            }
          }

          // IMPORTANT: Do not fire mounted() again on reconnect
          // mounted() runs only once, on the first creation/render
          // The observer automatically triggers renders when needed
          return
        }

        // ============================================================
        // SCENARIO 2: CREATE - Create a new instance
        // ============================================================
        // Only when no instance exists yet

        // Determine the component type (default: "options")
        const componentType = source.type || 'options'
        const useUserContext = componentType === 'options'

        // Resolve the parent early, before replaceChildren connects children
        const parent = getParentInstance(host)

        const clonedTemplate = this.template.cloneNode(true) as HTMLTemplateElement

        // Resolve deps BEFORE compiling the controller script
        // This allows imports from [ts] block to be injected as local variables
        let resolvedDeps: Record<string, unknown> | undefined
        if (source.deps) {
          resolvedDeps = {}
          const depEntries = Object.entries(source.deps)
          const resolvedValues = await Promise.all(
            depEntries.map(async ([, importFn]) => importFn()),
          )
          for (let i = 0; i < depEntries.length; i++) {
            resolvedDeps[depEntries[i][0]] = resolvedValues[i]
          }
        }

        if (connectionVersion !== this._connectionVersion || this._isDisconnected) return

        const precompiled = source.compiledScript
        if (precompiled !== undefined && typeof precompiled !== 'function') {
          throw new TypeError('compiledScript must be a function')
        }
        const instantiateController =
          precompiled !== undefined
            ? (context: ComponentContext) => precompiled(context, resolvedDeps)
            : compileCode(source.script, resolvedDeps)

        const refs: Refs = {}
        let isRendering = false
        let lastRenderedStateVersion = -1 // Track state version instead of serialized data
        let mountPromise: Promise<void> | undefined
        let createdPromise: Promise<void> | undefined

        // Reset disconnected state for new connection
        this._isDisconnected = false
        this._renderAborted = false
        this._pendingRender = null

        const lifecycleRegistry = createHookRegistry()

        // Ready promise setup
        const ready: { promise: Promise<void>; resolve: () => void } = (() => {
          let resolve!: () => void
          const promise = new Promise<void>((res) => {
            resolve = res
          })
          return { promise, resolve }
        })()

        let state!: State
        let userContext!: State

        const take = (pluginName: string) => {
          const plugin = ExtensionRegistry.plugins[pluginName]

          if (!plugin || typeof plugin.setup !== 'function') {
            logger.warnWithContext(
              `Plugin "${pluginName}" not found or has no setup method`,
              { pluginName },
            )
            return undefined
          }

          try {
            // Use userContext if available and type is "options", otherwise use state
            const context = useUserContext && userContext ? userContext : state
            return plugin.setup.call(context)
          } catch (error) {
            logger.errorWithContext(
              `Plugin "${pluginName}" setup failed`,
              { pluginName },
              error,
            )
            return undefined
          }
        }

        // Modules attach
        const attachedModules: Record<string, unknown> = {}
        for (const [moduleName, module] of Object.entries(ExtensionRegistry.modules)) {
          if (typeof module.attach === 'function') {
            const attached = module.attach.call({
              element: host,
              parent,
              core: { take: Core.take },
            })

            if (attached) {
              attachedModules[`$${moduleName}`] = attached
            }
          }
        }

        // $emit Funktion with caching
        const handlerNameCache = new Map<string, string>()
        const getHandlerName = (eventName: string): string => {
          let cached = handlerNameCache.get(eventName)
          if (!cached) {
            cached = `on${eventName.charAt(0).toUpperCase()}${eventName.slice(1)}`
            handlerNameCache.set(eventName, cached)
          }
          return cached
        }

        const $emit = (eventName: string, ...args: unknown[]) => {
          const handlerName = getHandlerName(eventName)
          let current = parent

          while (current) {
            // Only use userContext if it exists (options type)
            const cb = current.userContext
            if (cb) {
              const handler = cb[handlerName]
              if (typeof handler === 'function') {
                // Handler is already bound via bindMethods, use directly
                ;(handler as AnyFn)(...args)
              }
            } else if (current.methods) {
              // For composite type, use methods directly without binding
              const handler = current.methods[handlerName]
              if (typeof handler === 'function') {
                handler(...args)
              }
            }

            current = current.$parent
          }
        }

        // Build component context with all $*-prefixed variables
        const componentContext = {
          $refs: refs,
          $parent: parent,
          $emit,
          $take: take,
          ...attachedModules,
        }

        // Execute the script
        const controller = instantiateController(componentContext)
        if (
          precompiled !== undefined &&
          (controller === null ||
            typeof controller !== 'object' ||
            Array.isArray(controller) ||
            typeof (controller as { then?: unknown }).then === 'function')
        ) {
          throw new TypeError(
            'compiledScript must return a synchronous ComponentController object',
          )
        }

        // Model setup
        const model = createModel(controller.state ?? {})
        state = model.state

        // Controller Bits
        const methods = controller.methods || {}
        const props = controller.props || {}
        const events = (controller.events || []) satisfies Events

        let watchList = controller.watchList || []

        // Create userContext only for "options" type
        // IMPORTANT: Do NOT include $*-prefixed variables in userContext
        // They must only be available as closure variables
        if (useUserContext) {
          userContext = composeBySource([methods, state])
        }

        processProps({
          ele: host,
          parent,
          props,
          state,
        })

        // Bind methods only if userContext exists
        if (useUserContext && userContext) {
          bindMethods(methods, userContext)
        }

        // Hooks registrieren
        for (const hook of lifecycleHooks) {
          const fn = controller[hook]
          if (typeof fn === 'function') {
            // Bind hook only if userContext exists
            const boundFn = useUserContext && userContext ? bindOnce(fn, userContext) : fn
            hookOn(lifecycleRegistry, hook, async () => {
              const result = boundFn()
              if (result instanceof Promise) await result
            })
          }
        }

        // Store model reference for cleanup in disconnectedCallback
        this._model = model

        /**
         * Define render first to avoid the temporal dead zone when the observer fires
         */
        const render = async () => {
          await createdPromise
          // Exit early if component has been disconnected
          if (this._isDisconnected) {
            return
          }

          // RENDERING GUARD: Do not start another render while rendering
          // Schedule a new render after the current one instead
          if (isRendering) {
            this._renderAborted = true
            this._pendingRender = render
            return
          }

          // State-version check: Render only when state has changed
          const currentStateVersion = model.getStateVersion()
          if (lastRenderedStateVersion === currentStateVersion) {
            return
          }

          const isFirstRender = !this._hasRendered
          isRendering = true
          const renderConnectionVersion = this._connectionVersion
          this._renderAborted = false
          // Set flag on instance so child components can check
          if (host.instance) {
            ;(host.instance as ComponentInstanceInternal).isRendering = true
          }

          try {
            if (isFirstRender && !this._releaseFirstPresentation) {
              this._releaseFirstPresentation = protectFirstPresentation(this)
            }
            const container = clonedTemplate.content.cloneNode(true) as DocumentFragment

            // Generated template wrappers must never become new caller slot content.
            const slotContent = container.querySelector('slot')
              ? (this._slotContent ??= Array.from(host.childNodes))
              : []
            const slots = prepareSlots(container, slotContent, refs)

            // Use userContext (which includes methods) for template processing
            // This allows template expressions to call component methods
            const templateContext = useUserContext && userContext ? userContext : state
            await processTemplate(container, templateContext, refs)
            slots.remapRefs()

            // Check if render was aborted during template processing
            if (
              this._renderAborted ||
              this._isDisconnected ||
              renderConnectionVersion !== this._connectionVersion ||
              this._model !== model
            ) {
              // Schedule new render with latest state
              if (!this._isDisconnected && this._model === model) {
                this._pendingRender = render
              }
              return
            }

            const hookContext = useUserContext && userContext ? userContext : state
            await hookEmit('global', 'processed', hookContext)
            await hookEmit(lifecycleRegistry, 'processed')

            // Check again if render was aborted
            if (
              this._renderAborted ||
              this._isDisconnected ||
              renderConnectionVersion !== this._connectionVersion ||
              this._model !== model
            ) {
              if (!this._isDisconnected && this._model === model) {
                this._pendingRender = render
              }
              return
            }

            // Flush changes and get changed paths for lifecycle hooks
            const changedPaths = model.flushChanges()

            // Extend hook context with changedPaths metadata
            // Use Object.defineProperty to avoid triggering the reactive proxy
            Object.defineProperty(hookContext, 'changedPaths', {
              value: changedPaths,
              writable: true,
              configurable: true,
              enumerable: false,
            })

            await hookEmit(
              'global',
              isFirstRender ? 'beforeMount' : 'beforeUpdate',
              hookContext,
            )
            await hookEmit(
              lifecycleRegistry,
              isFirstRender ? 'beforeMount' : 'beforeUpdate',
              hookContext,
            )

            // Final check before DOM update
            if (
              this._renderAborted ||
              this._isDisconnected ||
              renderConnectionVersion !== this._connectionVersion ||
              this._model !== model
            ) {
              // Clean up ephemeral metadata before aborting
              delete (hookContext as StateWithMetadata).changedPaths
              if (!this._isDisconnected && this._model === model) {
                this._pendingRender = render
              }
              return
            }

            slots.commit()

            const preparedEvents = prepareEvents(
              useUserContext && userContext ? userContext : state,
              events,
              container,
              refs,
            )
            if (useUserContext && userContext) {
              bindNativeEvents(userContext, container)
            } else {
              bindNativeEventsForComposite(methods, container)
            }

            // Reconciliation retains native nodes as well as custom-element hosts.
            // Keep template target selection, but bind listeners to committed identity.
            if (this._eventCleanup) this._eventCleanup()
            preparedEvents.bind()
            this._eventCleanup = preparedEvents.cleanup
            const reconciledElements = reconcileDOM(
              host,
              container,
              isFirstRender,
              source.structAttr,
              (existing, updated) => {
                reconcileNativeEvents(existing, updated)
                preparedEvents.reconcile(existing, updated)
              },
            )
            for (const key of Object.keys(refs)) {
              refs[key] = (reconciledElements.get(refs[key]) ?? refs[key]) as HTMLElement
            }
            this._hasRendered = true
            this.releaseFirstPresentation()

            // changedPaths is already set via defineProperty, no need to set again

            // Update hook: Only after mounting, not on the first render
            if (!isFirstRender) {
              await hookEmit('global', 'updated', hookContext)
              await hookEmit(lifecycleRegistry, 'updated', hookContext)
            }

            // Remove ephemeral metadata after hooks complete
            delete (hookContext as StateWithMetadata).changedPaths

            // Update last rendered state version
            lastRenderedStateVersion = currentStateVersion
            // Store in instance for reuse
            if (host.instance) {
              ;(host.instance as ComponentInstanceInternal)._lastRenderedStateVersion =
                lastRenderedStateVersion
            }
          } catch (error) {
            if (
              isFirstRender &&
              this._model === model &&
              renderConnectionVersion === this._connectionVersion &&
              !this._isDisconnected
            ) {
              setComponentConnectionOutcome(this, { status: 'failed', error })
            }
            if (this._model === model) this.releaseFirstPresentation()
            logger.errorWithContext('Error during render', { componentName }, error)
            return
          } finally {
            // Ensure ephemeral metadata is cleaned up even on error
            const hookContext = useUserContext && userContext ? userContext : state
            delete (hookContext as StateWithMetadata).changedPaths

            isRendering = false
            // Reset flag on instance
            if (host.instance) {
              ;(host.instance as ComponentInstanceInternal).isRendering = false
            }

            // Execute pending render if one was scheduled (only if still connected)
            if (this._pendingRender && !this._isDisconnected) {
              const nextRender = this._pendingRender
              this._pendingRender = null
              // Use requestAnimationFrame to ensure DOM is ready
              requestAnimationFrame(() => {
                // Double-check disconnection state in RAF callback
                if (this._isDisconnected) return
                void nextRender().catch((error) => {
                  logger.errorWithContext(
                    'Error during pending render',
                    { componentName },
                    error,
                  )
                })
              })
            }
          }

          // Mount hooks may await reactive DOM updates, so never hold the render lock here.
          if (this._isDisconnected || this._model !== model) return
          if (!mountPromise) {
            mountPromise = (async () => {
              const hookContext = useUserContext && userContext ? userContext : state
              await hookEmit('global', 'mounted', hookContext)
              if (this._isDisconnected || this._model !== model) return
              await hookEmit(lifecycleRegistry, 'mounted')
            })()
            this._mountCompletion = mountPromise
          }
          await mountPromise
          if (this._isDisconnected || this._model !== model) return
          ready.resolve()
          setComponentConnectionOutcome(this, { status: 'ready' })
        }

        /**
         * Parent/Child Fix: instance VOR initial render setzen
         */
        host.instance = {
          element: host,
          template: clonedTemplate,
          state,
          userContext: useUserContext ? userContext : undefined,
          props,
          methods,
          events,
          watchList,
          $refs: refs,
          $parent: parent,
          $emit,
          $take: take,
          readyPromise: ready.promise,
          lifecycleRegistry,
          ...attachedModules,
          isRendering: false,
        } as ComponentInstanceInternal

        // Observer function stored in variable for later removal
        this._observerFn = () => {
          // Exit early if component has been disconnected
          if (this._isDisconnected) return

          // If watchList is defined, skip renders for irrelevant state changes
          if (watchList && watchList.length > 0) {
            if (!model.hasPendingChangesFor(watchList)) return
          }

          // Prevent child self-rendering if any ancestor is currently rendering
          // Ancestor render will update child props automatically through processTemplate
          // Check entire parent chain to see if any ancestor is rendering
          let currentParent: ComponentInstance | undefined = parent
          while (currentParent) {
            if ((currentParent as ComponentInstanceInternal).isRendering) {
              // An ancestor is rendering, so this child should not self-render
              // The ancestor's render will update this child's props automatically
              return
            }
            currentParent = currentParent.$parent
          }

          requestAnimationFrame(() => {
            // Double-check disconnection state in RAF callback
            if (this._isDisconnected) return
            void render().catch((error) => {
              logger.errorWithContext(
                'Error during render (observer)',
                { componentName },
                error,
              )
            })
          })
        }

        // Register observer (render is already defined)
        model.addObserver(this._observerFn)

        // Every render, including observer and reconnect work, waits for created hooks.
        const hookContext = useUserContext && userContext ? userContext : state
        createdPromise = (async () => {
          await hookEmit('global', 'created', hookContext)
          await hookEmit(lifecycleRegistry, 'created')
        })()
        this._resumeRender = render
        await render()
      }

      private releaseFirstPresentation() {
        this._releaseFirstPresentation?.()
        this._releaseFirstPresentation = undefined
      }

      async disconnectedCallback() {
        const host = this as HTMLElementWithInstance
        const connectionVersion = ++this._connectionVersion
        this._isDisconnected = true
        this._renderAborted = true
        this._pendingRender = null
        setComponentConnectionOutcome(this, { status: 'disconnected' })
        this.releaseFirstPresentation()
        connectedHosts.delete(this)
        if (connectedHosts.size === 0) {
          document.head.querySelector(`style#style-${componentName}`)?.remove()
        }
        if (!host.instance) return

        const instance = host.instance

        // 1. Set disconnected flag to prevent pending/scheduled renders
        this._isDisconnected = true
        this._renderAborted = true
        this._pendingRender = null

        // 2. Remove model observer to stop reactive updates
        if (this._model && this._observerFn) {
          this._model.removeObserver(this._observerFn)
        }

        // 3. Emit beforeDestroy hooks
        const destroyContext = instance.userContext || instance.state
        await hookEmit('global', 'beforeDestroy', destroyContext)
        await hookEmit(instance.lifecycleRegistry, 'beforeDestroy')

        // Race guard: if reconnected during async hooks, abort teardown
        if (!this._isDisconnected || connectionVersion !== this._connectionVersion) return

        // 5. Cleanup DOM event listeners for this component subtree
        cleanupSubtree(this)

        // 5b. Cleanup setupEvents listeners (including window listeners)
        if (this._eventCleanup) {
          this._eventCleanup()
          this._eventCleanup = null
        }

        // 7. Emit destroyed hooks
        await hookEmit('global', 'destroyed', destroyContext)
        await hookEmit(instance.lifecycleRegistry, 'destroyed')

        // Race guard: if reconnected during async hooks, abort teardown
        if (!this._isDisconnected || connectionVersion !== this._connectionVersion) return

        // 8. Release strong references for GC
        this._hasRendered = false
        this._model = undefined
        this._observerFn = undefined
        this._resumeRender = undefined
        this._mountCompletion = undefined
        this._eventCleanup = null
        host.instance = undefined
      }
    },
  )
}
