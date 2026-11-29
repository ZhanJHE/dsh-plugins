/**
 * Client half of `@local/dsh-reasoning-effort`: one compact chip in the
 * composer tool row that switches the current Session's thinking level.
 *
 * The chip borrows the composer's sibling-chip material (28px row, 13/20 text,
 * radius `--dsw-radius-sm`, hover fill) and the dropdown borrows the DSH menu
 * material: `--dsw-menu-surface-fill` over `--dsw-elevation-prominent` (whose
 * hairline comes from `--dsw-elevation-stroke-color`), 4px padding, 34px rows,
 * a trailing check on the current level.
 *
 * Nothing about the level vocabulary is hard-coded: the Host asks the exact
 * model's adapter what efforts it declares, so a model that declares none
 * renders a dimmed chip reading the provider default instead of hiding the
 * control.
 *
 * Both the chip and its dropdown are React components. The dropdown registers
 * into the root `shell.overlay` slot, so the shell owns stacking and no DOM is
 * written outside a component. State follows the Session's official model
 * selection projection (`ctx.modelDirectories`); the HTTP state route is only
 * a fallback for profiles without that projection.
 */
window.__ModuleLoader__.load({
  id: '@local/dsh-reasoning-effort',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    const NS = 'reasoning-effort'
    const ROUTE_STATE = '/dsh-reasoning/state'
    const ROUTE_SET = '/dsh-reasoning/set'
    const MENU_GAP = 8
    const MENU_MIN_WIDTH = 240
    const MENU_MAX_WIDTH = 320
    const MENU_MAX_HEIGHT = 360

    const DICT = {
      en: {
        label: 'Thinking',
        modelDefault: 'Default',
        tip: 'Thinking effort for this conversation; it applies from the next request.',
        unsupported: 'This model declares no thinking effort, so requests use the provider default.',
        changeFailed: 'The thinking level could not be changed. Please retry.',
      },
      zh: {
        label: '推理',
        modelDefault: '默认',
        tip: '本会话的推理强度，从下一次请求开始生效。',
        unsupported: '当前模型没有声明推理强度，请求使用服务商默认值。',
        changeFailed: '切换失败，请重试。',
      },
    }

    const CSS = `
.dre-chip {
  display: inline-flex;
  flex: 0 0 auto;
  align-items: center;
  gap: 4px;
  max-width: 240px;
  height: 28px;
  padding: 0 4px 0 8px;
  border: none;
  border-radius: var(--dsw-radius-sm);
  background: transparent;
  color: var(--dsw-alias-label-secondary);
  font-family: inherit;
  font-size: 13px;
  font-weight: 400;
  line-height: 20px;
  cursor: pointer;
  outline: none;
}
@media (hover: hover) {
  .dre-chip:not(.is-static):hover { background: var(--dsw-alias-interactive-bg-hover); }
}
.dre-chip:focus-visible {
  box-shadow: 0 0 0 2px var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary));
}
.dre-chip.is-static { color: var(--dsw-alias-label-dimmed); cursor: default; }
.dre-chip .dre-chip-label {
  flex: 0 0 auto;
  color: var(--dsw-alias-label-caption);
}
.dre-chip.is-static .dre-chip-label { color: inherit; }
.dre-chip .dre-chip-value {
  flex: 0 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dre-chip .dre-chip-caret {
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  color: var(--dsw-alias-label-caption);
}
.dre-chip.is-static .dre-chip-caret { color: inherit; }
.dre-chip .dre-chip-caret svg {
  display: block;
  width: 12px;
  height: 12px;
  transition: transform 120ms ease;
}
.dre-chip[aria-expanded="true"] .dre-chip-caret svg { transform: rotate(180deg); }
.dre-menu {
  position: fixed;
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  padding: 4px;
  border: 0;
  border-radius: var(--dsw-radius-md);
  background: var(--dsw-menu-surface-fill, var(--dsw-alias-bg-overlay));
  backdrop-filter: var(--dsw-menu-backdrop-filter, none);
  --dsw-elevation-stroke-color: var(--dsw-alias-border-l1);
  box-shadow: var(--dsw-elevation-prominent);
  color: var(--dsw-alias-label-primary);
  overflow: hidden;
  outline: none;
  --dsh-scrollbar-thumb: var(--dsw-alias-scrollbar-bg-l2);
  --dsh-scrollbar-thumb-hover: var(--dsw-alias-scrollbar-hover-l2);
}
.dre-list {
  display: flex;
  flex-direction: column;
  min-height: 0;
  overflow-x: hidden;
  overflow-y: auto;
}
.dre-row {
  box-sizing: border-box;
  display: flex;
  align-items: center;
  gap: 6px;
  width: auto;
  min-width: 100%;
  min-height: 34px;
  padding: 5px 7px;
  border: none;
  border-radius: var(--dsw-radius-md);
  background: transparent;
  color: inherit;
  font-family: inherit;
  font-size: 13px;
  font-weight: 400;
  line-height: 18px;
  text-align: left;
  cursor: pointer;
  outline: none;
}
.dre-row.is-active { background: var(--dsw-alias-interactive-bg-hover); }
.dre-row:focus-visible { background: var(--dsw-alias-interactive-bg-hover); }
.dre-row-label {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dre-row-check {
  flex: 0 0 14px;
  display: inline-flex;
  align-items: center;
  color: var(--dsw-alias-label-primary);
}
.dre-row-check svg { display: block; width: 14px; height: 14px; }
`

    const NOOP_SUBSCRIBE = () => () => {}

    function createSnapshotStore(initial) {
      let snapshot = initial
      const listeners = new Set()
      return {
        getSnapshot: () => snapshot,
        subscribe(fn) {
          listeners.add(fn)
          return () => { listeners.delete(fn) }
        },
        set(next) {
          if (snapshot === next) return
          snapshot = next
          for (const fn of [...listeners]) fn()
        },
      }
    }

    /**
     * Fold the official per-session directory projection into the small view
     * the chip needs. Effort names stay adapter-owned; nothing is translated.
     */
    function stateFromDirectory(snapshot, sessionId) {
      const current = snapshot && snapshot.current
      let model = null
      if (current) {
        for (const group of snapshot.groups || []) {
          for (const entry of group.models || []) {
            if (group.id === current.provider && entry.id === current.model) { model = entry; break }
          }
          if (model) break
        }
      }
      const reasoning = model && model.reasoning
      const efforts = reasoning && Array.isArray(reasoning.efforts) ? reasoning.efforts : []
      return {
        session: sessionId,
        supported: efforts.length > 0,
        efforts: efforts.map(effort => ({ id: String(effort.id), name: String(effort.name || effort.id) })),
        current: current && current.reasoningEffort !== undefined && current.reasoningEffort !== null
          ? String(current.reasoningEffort)
          : '',
        retainedEffort: snapshot && snapshot.retainedEffort,
        pending: !!(snapshot && snapshot.pending),
      }
    }

    /** Label for one effort id: the adapter's own name, untouched. */
    function levelName(level, fallback) {
      if (typeof fallback === 'string' && fallback) return fallback
      return String(level || '')
    }

    /** Icons drawn as inline SVG so no icon package needs the module table. */
    function chevron() {
      return h('svg', { viewBox: '0 0 12 12', 'aria-hidden': true }, h('path', {
        d: 'M2.6 4.4 6 7.8 9.4 4.4',
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 1.3,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
      }))
    }

    function checkIcon() {
      return h('svg', { viewBox: '0 0 16 16', 'aria-hidden': true }, h('path', {
        d: 'M3.4 8.4 6.6 11.5 12.7 4.9',
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 1.5,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
      }))
    }

    function clamp(value, min, max) {
      return Math.max(min, Math.min(value, max))
    }

    /** Root overlay entry: the dropdown, present only while the chip opened it. */
    function MenuOverlay(props) {
      const { getMenu, subscribeMenu, t } = props
      const menu = React.useSyncExternalStore(subscribeMenu, getMenu)
      const menuRef = React.useRef(null)
      const listRef = React.useRef(null)
      const [activeIndex, setActiveIndex] = React.useState(0)

      // Focus the current level on open; keep the selection highlighted.
      React.useEffect(() => {
        if (!menu) return undefined
        const index = Math.max(0, menu.rows.findIndex(row => row.selected))
        setActiveIndex(index)
        const timer = setTimeout(() => {
          const node = listRef.current && listRef.current.children[index]
          if (node && typeof node.focus === 'function') node.focus({ preventScroll: true })
          else if (menuRef.current) menuRef.current.focus({ preventScroll: true })
        }, 0)
        return () => clearTimeout(timer)
      }, [menu])

      React.useEffect(() => {
        if (!menu || !listRef.current) return
        const node = listRef.current.children[activeIndex]
        if (node && typeof node.focus === 'function') node.focus({ preventScroll: true })
      }, [activeIndex, menu])

      // Escape, outside click, scroll away, resize and blur close the menu.
      React.useEffect(() => {
        if (!menu) return undefined
        const onKeyDown = (event) => {
          if (event.key === 'Escape') {
            event.preventDefault()
            event.stopPropagation()
            menu.close(true)
          }
        }
        const onPointerDown = (event) => {
          if (menuRef.current && menuRef.current.contains(event.target)) return
          menu.close(false)
        }
        const onScroll = (event) => {
          if (menuRef.current && menuRef.current.contains(event.target)) return
          menu.close(false)
        }
        const onResize = () => menu.close(false)
        document.addEventListener('keydown', onKeyDown, true)
        document.addEventListener('mousedown', onPointerDown, true)
        document.addEventListener('touchstart', onPointerDown, true)
        window.addEventListener('scroll', onScroll, true)
        window.addEventListener('resize', onResize)
        window.addEventListener('blur', onResize)
        return () => {
          document.removeEventListener('keydown', onKeyDown, true)
          document.removeEventListener('mousedown', onPointerDown, true)
          document.removeEventListener('touchstart', onPointerDown, true)
          window.removeEventListener('scroll', onScroll, true)
          window.removeEventListener('resize', onResize)
          window.removeEventListener('blur', onResize)
        }
      }, [menu])

      if (!menu) return null

      const anchor = menu.anchorRect || { left: 0, top: 0, width: 0 }
      const width = clamp(Math.round(anchor.width), MENU_MIN_WIDTH, MENU_MAX_WIDTH)
      const left = clamp(Math.round(anchor.left), 8, Math.max(8, window.innerWidth - width - 8))
      // Keep the whole menu inside the viewport. Prefer upward when that side
      // has at least as much room as below or fits the whole menu; otherwise
      // flip below the trigger.
      const EDGE = 8
      const anchorBottom = typeof anchor.bottom === 'number' ? anchor.bottom : anchor.top + 28
      const roomAbove = Math.max(0, Math.round(anchor.top - MENU_GAP - EDGE))
      const roomBelow = Math.max(0, Math.round(window.innerHeight - anchorBottom - MENU_GAP - EDGE))
      const naturalHeight = 8 + menu.rows.length * 34 + 8
      const wanted = Math.min(MENU_MAX_HEIGHT, naturalHeight)
      const openAbove = roomAbove >= roomBelow || roomAbove >= wanted
      const height = Math.min(wanted, openAbove ? roomAbove : roomBelow)
      const style = openAbove
        ? {
          left: `${left}px`, bottom: `${Math.round(window.innerHeight - anchor.top + MENU_GAP)}px`,
          width: `${width}px`, maxHeight: `${height}px`,
        }
        : {
          left: `${left}px`, top: `${Math.round(anchorBottom + MENU_GAP)}px`,
          width: `${width}px`, maxHeight: `${height}px`,
        }

      const onKeyDown = (event) => {
        if (menu.rows.length === 0) return
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
          event.preventDefault()
          const step = event.key === 'ArrowDown' ? 1 : -1
          setActiveIndex(previous => (previous + step + menu.rows.length) % menu.rows.length)
          return
        }
        if (event.key === 'Home' || event.key === 'End') {
          event.preventDefault()
          setActiveIndex(event.key === 'Home' ? 0 : menu.rows.length - 1)
          return
        }
        if (event.key === 'Enter' || event.key === ' ') {
          const row = menu.rows[activeIndex]
          if (!row) return
          event.preventDefault()
          event.stopPropagation()
          menu.onPick(row.id)
          return
        }
        if (event.key === 'Tab') menu.close(true)
      }

      return h(React.Fragment, null,
        h('style', null, CSS),
        h('div', {
          ref: menuRef, className: 'dre-menu', role: 'menu',
          'aria-label': t('label'), tabIndex: -1, style, onKeyDown,
        },
          h('div', { className: 'dre-list', ref: listRef }, menu.rows.map((row, index) => h('button', {
            key: row.id || '__default',
            type: 'button',
            className: index === activeIndex ? 'dre-row is-active' : 'dre-row',
            role: 'menuitemradio',
            'aria-checked': row.selected ? 'true' : 'false',
            onMouseEnter: () => setActiveIndex(index),
            onClick: (event) => {
              event.preventDefault()
              event.stopPropagation()
              menu.onPick(row.id)
            },
          },
            h('span', { className: 'dre-row-label' }, row.label),
            row.selected ? h('span', { className: 'dre-row-check' }, checkIcon()) : null,
          ))),
        ),
      )
    }

    function createControl() {
      return function ReasoningEffortControl(props) {
        const {
          sessionId, t, getMenu, subscribeMenu, setMenu,
          getDirectories, subscribeDirectories,
        } = props
        const [busy, setBusy] = React.useState(false)
        const [notice, setNotice] = React.useState('')
        const [httpState, setHttpState] = React.useState(null)
        const triggerRef = React.useRef(null)
        const openingRef = React.useRef(false)
        const mountedRef = React.useRef(true)

        const directories = React.useSyncExternalStore(subscribeDirectories, getDirectories)
        const directory = sessionId && directories && typeof directories.directoryFor === 'function'
          ? directories.directoryFor(sessionId)
          : null
        const subscribeDirectory = React.useCallback(
          fn => directory && directory.store ? directory.store.subscribe(fn) : NOOP_SUBSCRIBE,
          [directory],
        )
        const getDirectory = React.useCallback(
          () => directory && directory.store ? directory.store.getSnapshot() : null,
          [directory],
        )
        const directoryState = React.useSyncExternalStore(subscribeDirectory, getDirectory)
        const isMenuOpen = React.useCallback(() => getMenu() !== null, [getMenu])
        const menuOpen = React.useSyncExternalStore(subscribeMenu, isMenuOpen)

        // Keep the menu from outliving the control that asked for it.
        React.useEffect(() => {
          mountedRef.current = true
          return () => {
            mountedRef.current = false
            setMenu(null)
          }
        }, [setMenu])

        React.useEffect(() => () => { setMenu(null) }, [sessionId, setMenu])

        // Fallback for profiles without the model-directory projection: one
        // read on mount. visibilitychange below is a best-effort fallback only.
        const refresh = React.useCallback(async () => {
          if (!sessionId) return null
          try {
            const response = await fetch(`${ROUTE_STATE}?session=${encodeURIComponent(sessionId)}`, { cache: 'no-store' })
            if (!response.ok) return null
            const body = await response.json()
            if (body && typeof body === 'object' && !body.error) {
              setHttpState(body)
              return body
            }
          } catch { /* the chip keeps its last state */ }
          return null
        }, [sessionId])

        React.useEffect(() => {
          if (directory) return
          void refresh()
        }, [directory, refresh])

        React.useEffect(() => {
          if (!sessionId || directory) return undefined
          const onVisible = () => {
            if (document.visibilityState === 'visible') void refresh()
          }
          document.addEventListener('visibilitychange', onVisible)
          return () => document.removeEventListener('visibilitychange', onVisible)
        }, [directory, refresh, sessionId])

        const state = directory && directoryState
          ? stateFromDirectory(directoryState, sessionId)
          : httpState

        const closeMenu = React.useCallback((restoreFocus) => {
          setMenu(null)
          if (!restoreFocus) return
          const trigger = triggerRef.current
          if (trigger && typeof trigger.focus === 'function') trigger.focus({ preventScroll: true })
        }, [setMenu])

        const pick = React.useCallback(async (id) => {
          closeMenu(false)
          setBusy(true)
          try {
            const response = await fetch(ROUTE_SET, {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ session: sessionId, effort: id === '' ? null : id }),
            })
            await response.json().catch(() => null)
            if (response.ok) setNotice('')
            else {
              setNotice(t('changeFailed'))
              void refresh()
            }
          } catch {
            setNotice(t('changeFailed'))
            void refresh()
          } finally {
            setBusy(false)
            const trigger = triggerRef.current
            if (trigger && typeof trigger.focus === 'function') trigger.focus({ preventScroll: true })
          }
        }, [closeMenu, refresh, sessionId, t])

        const openMenu = React.useCallback(async () => {
          const anchor = triggerRef.current
          if (!anchor || busy || openingRef.current || menuOpen) return
          let source = state
          if (!directory) {
            openingRef.current = true
            source = await refresh()
            openingRef.current = false
          }
          if (!mountedRef.current || !anchor.isConnected) return
          if (!source || !Array.isArray(source.efforts) || source.efforts.length === 0) return
          const current = source.current === undefined || source.current === null ? '' : String(source.current)
          const rows = [{ id: '', label: t('modelDefault'), selected: current === '' }].concat(
            source.efforts.map((effort) => {
              const id = String(effort.id)
              return { id, label: levelName(id, effort.name), selected: current === id }
            }),
          )
          const rect = anchor.getBoundingClientRect()
          setMenu({
            rows,
            anchorRect: { left: rect.left, top: rect.top, bottom: rect.bottom, width: rect.width },
            onPick: (id) => void pick(id),
            close: closeMenu,
          })
        }, [busy, closeMenu, directory, menuOpen, pick, refresh, setMenu, state, t])

        if (!state || !sessionId) return null

        const supported = state.supported === true && Array.isArray(state.efforts) && state.efforts.length > 0
        const efforts = supported ? state.efforts : []
        const current = state.current === undefined || state.current === null ? '' : String(state.current)
        const currentLabel = current === ''
          ? t('modelDefault')
          : levelName(current, efforts.find((effort) => String(effort.id) === current)?.name)
        const levelList = efforts.map((effort) => levelName(String(effort.id), effort.name)).join(' / ')
        const title = notice
          ? notice
          : (supported
            ? `${t('tip')}${levelList ? ` (${levelList})` : ''}`
            : t('unsupported'))

        return h(React.Fragment, null,
          h('style', null, CSS),
          h('button', {
            ref: triggerRef,
            type: 'button',
            className: supported ? 'dre-chip' : 'dre-chip is-static',
            title,
            'aria-disabled': supported ? undefined : 'true',
            'aria-haspopup': supported ? 'menu' : undefined,
            'aria-expanded': supported ? (menuOpen ? 'true' : 'false') : undefined,
            'aria-busy': busy ? 'true' : undefined,
            onClick: () => {
              if (supported) void openMenu()
            },
            onKeyDown: (event) => {
              if (!supported) return
              if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                event.preventDefault()
                void openMenu()
              }
            },
          }, [
            h('span', { key: 'label', className: 'dre-chip-label' }, t('label')),
            h('span', { key: 'value', className: 'dre-chip-value' }, currentLabel),
            h('span', { key: 'caret', className: 'dre-chip-caret', 'aria-hidden': true }, chevron()),
          ]),
        )
      }
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, { en: DICT.en, zh: DICT.zh }))

        const t = ctx.locale.bind(NS)
        const menuStore = createSnapshotStore(null)
        const directoriesStore = createSnapshotStore(null)

        ctx.inject(['modelDirectories'], (scope) => {
          directoriesStore.set(scope.modelDirectories)
          return () => directoriesStore.set(null)
        })

        const Control = createControl()

        ctx.slots.inject('conversation.input.left', () => ctx.slots.register({
          name: 'conversation.input.left',
          id: 'reasoning-effort',
          order: 5,
          label: () => t('label'),
          locale: NS,
          inject: (sessionId) => ({
            sessionId: String(sessionId || ''),
            getMenu: menuStore.getSnapshot,
            subscribeMenu: menuStore.subscribe,
            setMenu: menuStore.set,
            getDirectories: directoriesStore.getSnapshot,
            subscribeDirectories: directoriesStore.subscribe,
          }),
        }, Control))

        ctx.slots.inject('shell.overlay', () => ctx.slots.register({
          name: 'shell.overlay',
          id: 'reasoning-effort.menu',
          locale: NS,
          inject: () => ({ getMenu: menuStore.getSnapshot, subscribeMenu: menuStore.subscribe }),
        }, MenuOverlay))
      },
    }
  },
})
