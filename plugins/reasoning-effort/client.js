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
 * The dropdown is a plain DOM overlay on `document.body` because the docked
 * composer clips its own row (the slot contract says fixed overlays must
 * portal out), and a dynamic client half can only require `react`.
 */
window.__ModuleLoader__.load({
  id: '@local/dsh-reasoning-effort',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    const NS = 'reasoning-effort'
    const ROUTE_STATE = '/dsh-reasoning/state'
    const ROUTE_SET = '/dsh-reasoning/set'
    const POLL_MS = 10000
    const MENU_GAP = 8
    const MENU_MIN_WIDTH = 240
    const MENU_MAX_WIDTH = 320
    const MENU_MAX_HEIGHT = 360
    const STYLE_MARK = 'data-dre-styles'

    const DICT = {
      en: {
        label: 'Thinking',
        modelDefault: 'Default',
        tip: 'Thinking effort for this conversation; it applies from the next request.',
        unsupported: 'This model declares no thinking effort, so requests use the provider default.',
        changeFailed: 'The thinking level was not changed: ',
      },
      zh: {
        label: '思考',
        modelDefault: '默认',
        tip: '本会话的思考强度，从下一次请求开始生效。',
        unsupported: '当前模型没有声明思考强度，请求使用服务商默认值。',
        changeFailed: '思考强度没有改成功：',
      },
    }

    const FALLBACK = DICT.zh

    /**
     * One package-owned stylesheet, inserted once on materialization and removed
     * with the Client run. Every colour is a theme alias, so light and dark
     * themes follow the host instead of a hard-coded palette.
     */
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
  z-index: 1100;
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

    /** Localized generic text, resolved once per Client run. */
    let localeText = (key) => FALLBACK[key]

    function resolveText(localeId, translate) {
      const dict = localeId === 'en' ? DICT.en : DICT.zh
      localeText = (key) => {
        if (typeof translate === 'function') {
          const live = translate(key)
          if (typeof live === 'string' && live !== key) return live
        }
        return dict[key] ?? FALLBACK[key]
      }
    }

    function resolveLocaleId(snapshot) {
      const candidates = [snapshot && snapshot.active, snapshot && snapshot.locale, snapshot && snapshot.language]
      for (const candidate of candidates) {
        if (typeof candidate === 'string' && candidate.toLowerCase().startsWith('en')) return 'en'
        if (typeof candidate === 'string' && candidate) return 'zh'
      }
      return 'zh'
    }

    /**
     * Label for one effort id: the adapter's own name, untouched. The level
     * vocabulary belongs to the upstream API, so it is never translated here —
     * a level the adapter names `High` reads `High` in every locale.
     */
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

    function ensureStyles() {
      if (document.querySelector(`style[${STYLE_MARK}]`)) return () => {}
      const style = document.createElement('style')
      style.setAttribute(STYLE_MARK, '')
      style.textContent = CSS
      document.head.appendChild(style)
      return () => style.remove()
    }

    function clamp(value, min, max) {
      return Math.max(min, Math.min(value, max))
    }

    /**
     * Build the dropdown overlay for one open gesture.
     *
     * Owns its DOM so the popup can live on `document.body` (escaping the
     * composer's clipped row) without `react-dom`; the returned close function
     * removes it together with every listener it registered.
     */
    function openOverlay(anchor, rows, onPick, onDismiss) {
      const anchorRect = anchor.getBoundingClientRect()
      const width = clamp(Math.round(anchorRect.width), MENU_MIN_WIDTH, MENU_MAX_WIDTH)
      const left = clamp(Math.round(anchorRect.left), 8, Math.max(8, window.innerWidth - width - 8))
      const roomAbove = Math.max(120, Math.min(window.innerHeight - 24, Math.round(anchorRect.top - MENU_GAP)))
      const naturalHeight = 8 + rows.length * 34 + 8
      const height = Math.min(MENU_MAX_HEIGHT, naturalHeight, roomAbove)
      const bottom = Math.round(window.innerHeight - anchorRect.top + MENU_GAP)

      const menu = document.createElement('div')
      menu.className = 'dre-menu'
      menu.style.left = `${left}px`
      menu.style.bottom = `${bottom}px`
      menu.style.width = `${width}px`
      menu.style.maxHeight = `${height}px`
      menu.setAttribute('role', 'menu')
      menu.setAttribute('aria-label', localeText('label'))
      menu.tabIndex = -1

      const list = document.createElement('div')
      list.className = 'dre-list'
      menu.appendChild(list)

      let activeIndex = Math.max(0, rows.findIndex((row) => row.selected))
      const rowNodes = []

      const paintActive = () => {
        rowNodes.forEach((node, index) => {
          node.classList.toggle('is-active', index === activeIndex)
        })
      }

      rows.forEach((row, index) => {
        const node = document.createElement('button')
        node.type = 'button'
        node.className = 'dre-row'
        node.setAttribute('role', 'menuitemradio')
        node.setAttribute('aria-checked', row.selected ? 'true' : 'false')

        const label = document.createElement('span')
        label.className = 'dre-row-label'
        label.textContent = row.label
        node.appendChild(label)

        if (row.selected) {
          const slot = document.createElement('span')
          slot.className = 'dre-row-check'
          const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
          svg.setAttribute('viewBox', '0 0 16 16')
          svg.setAttribute('aria-hidden', 'true')
          const path = document.createElementNS('http://www.w3.org/2000/svg', 'path')
          path.setAttribute('d', 'M3.4 8.4 6.6 11.5 12.7 4.9')
          path.setAttribute('fill', 'none')
          path.setAttribute('stroke', 'currentColor')
          path.setAttribute('stroke-width', '1.5')
          path.setAttribute('stroke-linecap', 'round')
          path.setAttribute('stroke-linejoin', 'round')
          svg.appendChild(path)
          slot.appendChild(svg)
          node.appendChild(slot)
        }

        node.addEventListener('mouseenter', () => {
          activeIndex = index
          paintActive()
        })
        node.addEventListener('click', (event) => {
          event.preventDefault()
          event.stopPropagation()
          onPick(row.id)
        })
        list.appendChild(node)
        rowNodes.push(node)
      })

      document.body.appendChild(menu)
      paintActive()
      menu.focus({ preventScroll: true })

      const onKeyDown = (event) => {
        if (event.key === 'Escape') {
          event.preventDefault()
          event.stopPropagation()
          onDismiss(true)
          return
        }
        if (rowNodes.length === 0) return
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
          event.preventDefault()
          const step = event.key === 'ArrowDown' ? 1 : -1
          activeIndex = (activeIndex + step + rowNodes.length) % rowNodes.length
          paintActive()
          rowNodes[activeIndex].focus({ preventScroll: true })
          return
        }
        if (event.key === 'Home' || event.key === 'End') {
          event.preventDefault()
          activeIndex = event.key === 'Home' ? 0 : rowNodes.length - 1
          paintActive()
          rowNodes[activeIndex].focus({ preventScroll: true })
          return
        }
        if (event.key === 'Enter' || event.key === ' ') {
          const row = rows[activeIndex]
          if (!row) return
          event.preventDefault()
          event.stopPropagation()
          onPick(row.id)
          return
        }
        if (event.key === 'Tab') onDismiss(true)
      }

      const onPointerDown = (event) => {
        const target = event.target
        if (menu.contains(target) || anchor.contains(target)) return
        onDismiss(false)
      }

      // Scrolling inside the menu's own list is not a reason to close it.
      const onScroll = (event) => {
        if (menu.contains(event.target)) return
        onDismiss(false)
      }
      const onResize = () => onDismiss(false)

      menu.addEventListener('keydown', onKeyDown)
      document.addEventListener('mousedown', onPointerDown, true)
      document.addEventListener('touchstart', onPointerDown, true)
      window.addEventListener('scroll', onScroll, true)
      window.addEventListener('resize', onResize)
      window.addEventListener('blur', onResize)

      return () => {
        menu.removeEventListener('keydown', onKeyDown)
        document.removeEventListener('mousedown', onPointerDown, true)
        document.removeEventListener('touchstart', onPointerDown, true)
        window.removeEventListener('scroll', onScroll, true)
        window.removeEventListener('resize', onResize)
        window.removeEventListener('blur', onResize)
        menu.remove()
      }
    }

    function createControl() {
      return function ReasoningEffortControl(props) {
        const sessionId = props && props.sessionId ? String(props.sessionId) : ''
        const [state, setState] = React.useState(null)
        const [busy, setBusy] = React.useState(false)
        const [open, setOpen] = React.useState(false)
        const [notice, setNotice] = React.useState('')
        const triggerRef = React.useRef(null)
        const closeRef = React.useRef(null)
        const stateRef = React.useRef(null)
        const openingRef = React.useRef(false)
        const mountedRef = React.useRef(true)

        stateRef.current = state

        // The overlay lives on document.body, so a late async open must not
        // outlive the control that asked for it.
        React.useEffect(() => {
          mountedRef.current = true
          return () => {
            mountedRef.current = false
          }
        }, [])

        const adopt = React.useCallback((body) => {
          if (body && typeof body === 'object' && !body.error) setState(body)
        }, [])

        const refresh = React.useCallback(async () => {
          if (!sessionId) return null
          try {
            const response = await fetch(`${ROUTE_STATE}?session=${encodeURIComponent(sessionId)}`, { cache: 'no-store' })
            if (!response.ok) return null
            const body = await response.json()
            adopt(body)
            setNotice('')
            return body
          } catch {
            return null
          }
        }, [adopt, sessionId])

        React.useEffect(() => {
          if (!sessionId) return undefined
          void refresh()
          const timer = window.setInterval(() => void refresh(), POLL_MS)
          const onVisible = () => {
            if (document.visibilityState === 'visible') void refresh()
          }
          document.addEventListener('visibilitychange', onVisible)
          return () => {
            window.clearInterval(timer)
            document.removeEventListener('visibilitychange', onVisible)
          }
        }, [refresh, sessionId])

        const closeOverlay = React.useCallback(() => {
          const teardown = closeRef.current
          closeRef.current = null
          if (typeof teardown === 'function') teardown()
        }, [])

        // Leaving this Session must not leave its overlay on the document body.
        React.useEffect(() => () => {
          const teardown = closeRef.current
          closeRef.current = null
          if (typeof teardown === 'function') teardown()
        }, [sessionId])

        const close = React.useCallback((restoreFocus) => {
          closeOverlay()
          setOpen(false)
          if (!restoreFocus) return
          const trigger = triggerRef.current
          if (trigger && typeof trigger.focus === 'function') trigger.focus({ preventScroll: true })
        }, [closeOverlay])

        const pick = React.useCallback(async (id) => {
          closeOverlay()
          setOpen(false)
          setBusy(true)
          try {
            const response = await fetch(ROUTE_SET, {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ session: sessionId, effort: id === '' ? null : id }),
            })
            const body = await response.json().catch(() => null)
            if (response.ok) {
              adopt(body)
              setNotice('')
            } else {
              setNotice(localeText('changeFailed') + ((body && body.error) || `HTTP ${response.status}`))
              void refresh()
            }
          } catch {
            setNotice(localeText('changeFailed') + 'network')
            void refresh()
          } finally {
            setBusy(false)
            const trigger = triggerRef.current
            if (trigger && typeof trigger.focus === 'function') trigger.focus({ preventScroll: true })
          }
        }, [adopt, closeOverlay, refresh, sessionId])

        const openMenu = React.useCallback(async () => {
          const anchor = triggerRef.current
          if (!anchor || busy || openingRef.current) return
          if (closeRef.current) {
            closeOverlay()
            setOpen(false)
            return
          }
          openingRef.current = true
          try {
            const fresh = (await refresh()) || stateRef.current
            if (!mountedRef.current || !anchor.isConnected) return
            if (!fresh || !Array.isArray(fresh.efforts) || fresh.efforts.length === 0) return
            const current = fresh.current === undefined || fresh.current === null ? '' : String(fresh.current)
            const rows = [{ id: '', label: localeText('modelDefault'), selected: current === '' }].concat(
              fresh.efforts.map((effort) => {
                const id = String(effort.id)
                return {
                  id,
                  label: levelName(id, effort.name),
                  selected: current === id,
                }
              }),
            )
            closeRef.current = openOverlay(anchor, rows, (id) => void pick(id), (restoreFocus) => close(restoreFocus))
            setOpen(true)
          } finally {
            openingRef.current = false
          }
        }, [busy, close, closeOverlay, pick, refresh])

        if (!state || !sessionId) return null

        const supported = state.supported === true && Array.isArray(state.efforts) && state.efforts.length > 0
        const efforts = supported ? state.efforts : []
        const current = state.current === undefined || state.current === null ? '' : String(state.current)
        const currentLabel = current === ''
          ? localeText('modelDefault')
          : levelName(current, efforts.find((effort) => String(effort.id) === current)?.name)
        const levelList = efforts.map((effort) => levelName(String(effort.id), effort.name)).join(' / ')
        const title = notice
          ? notice
          : (supported
            ? `${localeText('tip')}${levelList ? ` (${levelList})` : ''}`
            : localeText('unsupported'))

        return h('button', {
          ref: triggerRef,
          type: 'button',
          className: supported ? 'dre-chip' : 'dre-chip is-static',
          title,
          'aria-disabled': supported ? undefined : 'true',
          'aria-haspopup': supported ? 'menu' : undefined,
          'aria-expanded': supported ? (open ? 'true' : 'false') : undefined,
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
          h('span', { key: 'label', className: 'dre-chip-label' }, localeText('label')),
          h('span', { key: 'value', className: 'dre-chip-value' }, currentLabel),
          h('span', { key: 'caret', className: 'dre-chip-caret', 'aria-hidden': true }, chevron()),
        ])
      }
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, 'en', DICT.en))
        ctx.effect(() => ctx.locale.register(NS, 'zh', DICT.zh))

        const t = ctx.locale.bind(NS)
        const resolve = () => resolveText(resolveLocaleId(ctx.locale.getLocale()), t)
        resolve()
        ctx.effect(() => ctx.locale.subscribe(resolve))
        ctx.effect(() => ensureStyles())

        const Control = createControl()

        ctx.slots.inject('conversation.input.left', () => ctx.slots.register({
          name: 'conversation.input.left',
          id: 'reasoning-effort',
          order: 5,
          label: () => t('label') === 'label' ? FALLBACK.label : t('label'),
        }, Control))
      },
    }
  },
})
