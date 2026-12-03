/**
 * Model quick picks — Client half.
 *
 * One row of pinned "model + reasoning effort" chips above the composer, shown
 * only while the current Session is still blank (a New Session). A click
 * applies the combination immediately through the shared per-session model
 * directory, so the composer's own model seat shows the same value.
 *
 * The row lives in `conversation.input.dock`: the only slot that renders in the
 * hero (blank) phase and allocates space without writing outside it.
 *
 * The control panel edits the pinned list through the small bridge published on
 * `window.__CK_MODEL_QUICKPICKS__` (the same pattern as the merged factory's
 * feature flags), so the two Client modules never import each other.
 */
window.__ModuleLoader__.load({
  id: '@local/model-quickpick',
  factory(require) {
    const React = require('react')
    const { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } = React
    const h = React.createElement

    const NS = 'model-quickpick'
    const API = '/dsh-model-quickpick'
    const BRIDGE_KEY = '__CK_MODEL_QUICKPICKS__'
    const MAX_PINS = 6

    const DICT = {
      en: {
        group: 'Quick model picks',
        unavailable: 'This model is not available right now',
        selectFailed: 'The model could not be changed. Please retry.',
        sessionInUse: 'This session is held by another writer. Try again shortly.',
        busy: 'Switching…',
      },
      zh: {
        group: '快捷模型',
        unavailable: '该模型当前不可用',
        selectFailed: '切换失败，请重试。',
        sessionInUse: '会话正被其他写入方占用，请稍后再试。',
        busy: '切换中…',
      },
    }

    const CSS = `
.mqp-row{display:flex;flex-wrap:wrap;justify-content:center;align-items:center;gap:6px;width:100%;max-width:var(--dsh-composer-card-max-width,952px);margin:0 auto;padding:0 var(--dsh-composer-side-clearance,8px);box-sizing:border-box}
.mqp-chip{display:inline-flex;align-items:center;max-width:100%;height:26px;padding:0 10px;border:1px solid var(--dsw-alias-border-l1,currentColor);border-radius:999px;background:transparent;color:var(--dsw-alias-label-secondary,inherit);font:inherit;font-size:12px;line-height:1;cursor:pointer;transition:border-color .15s,color .15s,background .15s}
.mqp-chip:hover:not([disabled]){background:var(--dsw-alias-interactive-bg-hover,transparent);color:var(--dsw-alias-label-primary,inherit)}
.mqp-chip[data-active="true"]{border-color:var(--dsw-alias-brand-primary,currentColor);color:var(--dsw-alias-label-primary,inherit)}
.mqp-chip[data-missing="true"]{border-style:dashed}
.mqp-chip[disabled]{opacity:.45;cursor:default}
.mqp-chip-text{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.mqp-chip:focus-visible{outline:var(--dsw-focus-ring-width,2px) solid var(--dsw-focus-ring-color,currentColor);outline-offset:1px}
.mqp-note{margin:0;width:100%;text-align:center;font-size:11px;line-height:1.4;color:var(--dsw-alias-state-error-primary,currentColor)}
`

    function Styles() {
      return h('style', null, CSS)
    }

    /** One model route resolved from the live catalog, or null when it is gone. */
    function findModel(groups, pin) {
      for (const group of groups) {
        if (group.id !== pin.provider) continue
        for (const model of group.models) {
          if (model.id === pin.model) return { group, model }
        }
      }
      return null
    }

    /** The effort a click would apply, and the one the Session currently holds. */
    function effectiveEffort(reasoning, explicit) {
      return explicit === undefined ? reasoning?.defaultEffort : explicit
    }

    function effortName(reasoning, id) {
      if (id === undefined) return undefined
      const level = (reasoning?.efforts ?? []).find(item => item.id === id)
      return level === undefined ? id : level.name
    }

    /**
     * Pins bridge: the single owner of the pinned list on the Client.
     * Both the composer row and the control panel read this one snapshot, so a
     * save in the panel repaints the chips without a second fetch.
     */
    function createBridge(loadCatalog) {
      const listeners = new Set()
      let state = { status: 'idle', pins: [], revision: 0, error: null }
      let inflight = null

      const emit = () => {
        for (const listener of [...listeners]) {
          try {
            listener()
          } catch {
            // A subscriber must never break the store for the others.
          }
        }
      }
      const set = (patch) => {
        state = { ...state, ...patch }
        emit()
      }

      async function request(method, body) {
        const response = await fetch(API, {
          method,
          credentials: 'same-origin',
          ...(body === undefined
            ? {}
            : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
        })
        let data = null
        try {
          data = await response.json()
        } catch {
          data = null
        }
        if (data === null || data.ok !== true) {
          const failure = new Error(typeof data?.message === 'string' ? data.message : 'request failed')
          failure.code = typeof data?.code === 'string' ? data.code : `http_${response.status}`
          failure.publicMessage = typeof data?.message === 'string' ? data.message : undefined
          throw failure
        }
        return data
      }

      function refresh() {
        if (inflight !== null) return inflight
        set({ status: 'loading', error: null })
        inflight = request('GET')
          .then((data) => {
            set({ status: 'ready', pins: data.pins ?? [], revision: data.revision ?? 0, error: null })
            return state
          })
          .catch((failure) => {
            set({ status: 'error', error: failure?.code ?? 'internal' })
            return state
          })
          .finally(() => { inflight = null })
        return inflight
      }

      /** Load once; a failed previous attempt is retried. */
      function ensure() {
        if (state.status === 'ready' || state.status === 'loading') return Promise.resolve(state)
        return refresh()
      }

      async function save(pins, baseRevision) {
        const data = await request('POST', { action: 'replace', baseRevision, pins })
        set({ status: 'ready', pins: data.pins ?? [], revision: data.revision ?? baseRevision + 1, error: null })
        return state
      }

      return {
        subscribe(listener) {
          listeners.add(listener)
          return () => { listeners.delete(listener) }
        },
        getState() { return state },
        ensure,
        refresh,
        save,
        maxPins: MAX_PINS,
        catalog: loadCatalog,
      }
    }

    /** The global Host catalog, loaded once per Client activation. */
    function createCatalog(remote) {
      let groups = []
      let status = 'idle'
      let inflight = null

      async function load() {
        if (status === 'ready') return { groups }
        if (inflight !== null) return inflight
        status = 'loading'
        inflight = (async () => {
          try {
            if (remote === undefined) throw new Error('remote.session is not available')
            const response = await remote.modelCatalog()
            if (response === undefined || response.ok !== true) {
              throw new Error(typeof response?.error?.code === 'string' ? response.error.code : 'catalog-unavailable')
            }
            groups = response.value?.groups ?? []
            status = 'ready'
            return { groups }
          } catch (failure) {
            status = 'error'
            throw failure
          } finally {
            inflight = null
          }
        })()
        return inflight
      }

      return {
        load,
        reset() {
          groups = []
          status = 'idle'
          inflight = null
        },
      }
    }

    /**
     * Composer row: one chip per pinned combination, New Sessions only.
     * @param props owner zone values, standard Session props, and the seat's inject face.
     */
    function QuickPickRow(props) {
      const {
        session, sessionId, available, directory, select, load, bridge, t,
      } = props
      const subscribeDirectory = useCallback(fn => directory.subscribe(fn), [directory])
      const getDirectory = useCallback(() => directory.getSnapshot(), [directory])
      const directoryState = useSyncExternalStore(subscribeDirectory, getDirectory)
      const pinsState = useSyncExternalStore(bridge.subscribe, bridge.getState)
      const [notice, setNotice] = useState(null)
      const [busyId, setBusyId] = useState(null)
      const noticeTimer = useRef(null)

      // One catalog load and one pins load per Session; both share an in-flight
      // request, so a re-render never repeats the call.
      useEffect(() => {
        if (!available) return
        load()
        bridge.ensure()
      }, [available, sessionId, load, bridge])

      useEffect(() => () => {
        if (noticeTimer.current !== null) clearTimeout(noticeTimer.current)
      }, [])

      const showNotice = useCallback((text) => {
        setNotice(text)
        if (noticeTimer.current !== null) clearTimeout(noticeTimer.current)
        noticeTimer.current = setTimeout(() => { setNotice(null) }, 4000)
      }, [])

      const apply = useCallback((entry) => {
        if (entry.missing) return
        setNotice(null)
        setBusyId(entry.pin.id)
        const selection = {
          provider: entry.pin.provider,
          model: entry.pin.model,
          ...entry.pin.reasoningEffort === undefined
            ? {}
            : { reasoningEffort: entry.pin.reasoningEffort },
        }
        let pending
        try {
          pending = Promise.resolve(select(selection))
        } catch {
          // The directory refuses synchronously only for an unavailable Session,
          // which the row already hides; keep the failure local just in case.
          showNotice(t('selectFailed'))
          setBusyId(null)
          return
        }
        pending.then((result) => {
          if (result === undefined) return
          if (!result.ok) {
            showNotice(result.error.code === 'session/writer-held' ? t('sessionInUse') : t('selectFailed'))
          }
        }, () => { showNotice(t('selectFailed')) }).then(() => { setBusyId(null) })
      }, [select, showNotice, t])

      const blank = session !== undefined && session.blank === true
      const pins = pinsState.pins ?? []
      const current = directoryState.current ?? null
      const groups = directoryState.groups ?? []

      const entries = useMemo(() => pins.map((pin) => {
        const found = findModel(groups, pin)
        const missing = found === null
        const reasoning = found === null ? undefined : found.model.reasoning
        const pinEffort = effectiveEffort(reasoning, pin.reasoningEffort)
        const name = effortName(reasoning, pinEffort)
        const text = found === null
          ? (pin.label ?? `${pin.provider} / ${pin.model}`)
          : `${found.model.name}${name === undefined ? '' : ` · ${name}`}`
        const active = found !== null
          && current !== null
          && current.provider === pin.provider
          && current.model === pin.model
          && effectiveEffort(reasoning, current.reasoningEffort) === pinEffort
        const provider = found === null ? pin.provider : found.group.name
        return {
          pin,
          missing,
          active,
          text,
          title: missing ? t('unavailable') : `${provider} / ${found.model.name}`,
        }
      }), [pins, groups, current, t])

      // New Session only: the row disappears with the first message of the turn.
      if (!available || !blank || entries.length === 0) return null
      // Nothing resolves before the catalog lands; the model seat owns its own
      // loading and failure surfaces, so the row stays silent meanwhile.
      if (groups.length === 0 || directoryState.status === 'error') return null

      const locked = busyId !== null || directoryState.status === 'selecting'

      return h(React.Fragment, null,
        h(Styles),
        h('div', { className: 'mqp-row', role: 'group', 'aria-label': t('group') },
          entries.map(entry => h('button', {
            key: entry.pin.id,
            type: 'button',
            className: 'mqp-chip',
            'data-active': entry.active ? 'true' : 'false',
            'data-missing': entry.missing ? 'true' : 'false',
            'aria-pressed': entry.active ? 'true' : 'false',
            'aria-busy': busyId === entry.pin.id ? 'true' : undefined,
            disabled: locked || entry.missing,
            title: entry.title,
            onClick: () => { apply(entry) },
          }, h('span', { className: 'mqp-chip-text' }, busyId === entry.pin.id ? t('busy') : entry.text)))),
        notice === null
          ? null
          : h('p', { className: 'mqp-note', role: 'status' }, notice),
      )
    }

    return {
      inject: ['slots', 'locale', 'remote', 'remote.session'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, { zh: DICT.zh, en: DICT.en }))

        const catalog = createCatalog(ctx.remote?.session)
        const bridge = createBridge(() => catalog.load())

        ctx.inject(['slots', 'modelDirectories', 'sessions'], (scope) => {
          scope.effect(() => {
            window[BRIDGE_KEY] = bridge
            return () => {
              if (window[BRIDGE_KEY] === bridge) delete window[BRIDGE_KEY]
              catalog.reset()
            }
          }, 'model-quickpick: panel bridge')

          const models = scope.modelDirectories
          const sessions = scope.sessions
          scope.slots.inject('conversation.input.dock', () => scope.slots.register({
            name: 'conversation.input.dock',
            id: 'model-quickpick.chips',
            order: 10,
            locale: NS,
            inject: (sessionId) => {
              const directory = models.directoryFor(sessionId)
              const available = sessions.subagentAddress(sessionId) === undefined
              return {
                sessionId,
                available,
                directory: directory.store,
                load: () => {
                  if (available) directory.load().catch(() => { /* surfaced on the store */ })
                },
                select: selection => available
                  ? directory.select(selection)
                  : Promise.resolve(undefined),
                bridge,
              }
            },
          }, QuickPickRow))
        })
      },
    }
  },
})
