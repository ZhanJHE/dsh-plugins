/**
 * Client half of `@local/remote-relay`.
 *
 * A permanent sidebar entry ("Dot"-like assistant presence) shows whether a
 * remote terminal CLI is connected. Its main panel is a read-only mirror of
 * the dedicated relay Agent's current exchange: CLI prompts, Agent replies
 * and target-session completion notices. All data is read through the
 * authenticated DSH route; the CLI bearer token never reaches the browser.
 */
window.__ModuleLoader__.load({
  id: '@local/remote-relay',
  factory(require) {
    const React = require('react')
    const { useCallback, useEffect, useRef, useState } = React
    const h = React.createElement

    const NS = 'remote-relay'
    const PANEL_KEY = 'remote-relay'
    const API = '/ck-suite/remote-relay'
    const FEED_INTERVAL = 1200

    // DSH 0.3 exposes the timer service as `timer`, DSH 0.4 as `std:timer`.
    // Resolve it through optional ctx.get() only: the 0.4 dynamic Client guard
    // rejects direct ctx.timer/ctx.interval reads when std:timer was not
    // declared in inject. A missing service fails closed to a no-op interval
    // instead of falling back to the browser global setInterval.
    function resolveTimer(ctx) {
      if (!ctx || typeof ctx.get !== 'function') return null
      for (const name of ['std:timer', 'timer']) {
        try {
          const service = ctx.get(name)
          if (service && typeof service.interval === 'function') return service
        } catch {
          // Optional lookup: keep trying the other service name.
        }
      }
      return null
    }

    function disposeTimerHandle(handle) {
      let cleanup
      if (typeof handle === 'function') cleanup = () => handle()
      else if (handle && typeof handle.dispose === 'function') cleanup = () => handle.dispose()
      else if (handle && typeof handle[Symbol.dispose] === 'function') cleanup = () => handle[Symbol.dispose]()
      if (!cleanup) return () => {}
      let disposed = false
      return () => {
        if (disposed) return
        disposed = true
        try {
          cleanup()
        } catch {
          // Timer cancellation is best effort during view/fiber disposal.
        }
      }
    }

    const DICT = {
      en: {
        'sidebar.label': 'Remote relay',
        'sidebar.connected': 'Remote relay: remote terminal connected',
        'sidebar.disconnected': 'Remote relay: no remote terminal connection',
        title: 'Remote relay',
        subtitle: 'The dedicated relay Agent and the conversation from the remote terminal.',
        connected: 'Remote terminal connected',
        disconnected: 'Remote terminal not connected',
        lastSeen: 'Last activity',
        loading: 'Loading exchange…',
        loadError: 'Could not read the exchange. Retrying automatically.',
        refresh: 'Refresh',
        empty: 'No remote terminal exchange yet. Start dsh-remote in the UU remote terminal and the conversation will appear here.',
        launchTitle: 'Run in a UU remote terminal',
        launchHint: 'Open the terminal in UU远程 and run this launcher. It is generated when the feature is enabled.',
        copy: 'Copy path',
        copied: 'Copied',
        fromCli: 'Remote terminal',
        fromAssistant: 'Relay assistant',
        workDone: 'Work completed',
        workEnded: 'Work ended',
        feedGap: 'Some older relay messages have expired and cannot be restored.',
        readOnly: 'This page is a read-only mirror. Continue the conversation in the UU remote terminal.',
      },
      zh: {
        'sidebar.label': '远程中转',
        'sidebar.connected': '远程中转：远程终端已连接',
        'sidebar.disconnected': '远程中转：未连接远程终端',
        title: '远程中转',
        subtitle: '专用中转助理与远程终端里的交流；本机可以直接查看。',
        connected: '远程终端已连接',
        disconnected: '远程终端未连接',
        lastSeen: '最近活动',
        loading: '正在读取交流…',
        loadError: '读取交流失败，稍后会自动重试。',
        refresh: '刷新',
        empty: '还没有远程终端交流。在 UU远程终端中运行 dsh-remote 并发起对话后，交流会显示在这里。',
        launchTitle: '在 UU远程终端中运行',
        launchHint: '打开 UU远程的「终端」，在 PowerShell 中运行下面的启动器（启用本功能后生成）。',
        copy: '复制路径',
        copied: '已复制',
        fromCli: '远程终端',
        fromAssistant: '远程中转助理',
        workDone: '工作已完成',
        workEnded: '工作已结束',
        feedGap: '部分较早的远程中转消息已过期，无法补全。',
        readOnly: '本页是只读镜像；继续对话请在 UU远程终端中进行。',
      },
    }

    const S = {
      root: {
        display: 'flex', flexDirection: 'column', gap: '12px', padding: '16px 20px 28px',
        height: '100%', minHeight: 0, boxSizing: 'border-box', overflowY: 'auto',
        color: 'var(--dsw-alias-label-primary, #e6e6e6)',
      },
      head: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px', flexWrap: 'wrap' },
      title: { margin: 0, fontSize: '16px', fontWeight: 600 },
      hint: { margin: 0, fontSize: '12px', lineHeight: 1.65, color: 'var(--dsw-alias-label-secondary, #9aa0aa)' },
      badge: {
        display: 'inline-flex', alignItems: 'center', gap: '7px', fontSize: '12px', fontWeight: 600,
        padding: '5px 10px', borderRadius: '999px',
        border: '1px solid var(--dsw-alias-border-l1, rgba(255,255,255,.12))',
        background: 'var(--dsw-alias-bg-layer-1, rgba(255,255,255,.04))',
      },
      dot: { width: '8px', height: '8px', borderRadius: '50%', flex: '0 0 auto' },
      button: {
        padding: '5px 10px', border: '1px solid var(--dsw-alias-border-l1, rgba(255,255,255,.12))',
        borderRadius: '6px', background: 'transparent', color: 'var(--dsw-alias-label-primary, #e6e6e6)',
        fontSize: '12px', cursor: 'pointer', fontFamily: 'inherit',
      },
      launch: {
        padding: '12px', borderRadius: '10px',
        border: '1px solid var(--dsw-alias-border-l1, rgba(255,255,255,.12))',
        background: 'var(--dsw-alias-bg-layer-1, rgba(255,255,255,.04))',
      },
      launchLabel: { fontSize: '12px', fontWeight: 600, marginBottom: '6px' },
      codeRow: { display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' },
      code: {
        padding: '3px 6px', borderRadius: '5px', fontSize: '11px', wordBreak: 'break-all',
        background: 'var(--dsw-alias-bg-code, rgba(127,127,127,.18))',
      },
      error: { margin: 0, fontSize: '12px', color: 'var(--dsw-alias-state-error-primary, #ff8b8b)' },
      list: { display: 'flex', flexDirection: 'column', gap: '8px' },
      event: {
        padding: '10px 12px', borderRadius: '10px',
        border: '1px solid var(--dsw-alias-border-l1, rgba(255,255,255,.12))',
        background: 'var(--dsw-alias-bg-layer-1, rgba(255,255,255,.04))',
      },
      eventUser: {
        borderColor: 'var(--dsw-alias-brand-primary, #4f7cff)',
        background: 'var(--dsw-alias-bg-layer-1, rgba(79,124,255,.08))',
      },
      eventCompletion: {
        borderColor: 'var(--dsw-alias-state-success-primary, #38c172)',
      },
      meta: { display: 'flex', justifyContent: 'space-between', gap: '10px', marginBottom: '5px' },
      who: { fontSize: '12px', fontWeight: 600 },
      time: { fontSize: '11px', color: 'var(--dsw-alias-label-secondary, #9aa0aa)' },
      text: { fontSize: '13px', lineHeight: 1.65, whiteSpace: 'pre-wrap', wordBreak: 'break-word' },
      empty: {
        padding: '22px', borderRadius: '10px', textAlign: 'center', fontSize: '12px', lineHeight: 1.7,
        color: 'var(--dsw-alias-label-secondary, #9aa0aa)',
        border: '1px dashed var(--dsw-alias-border-l1, rgba(255,255,255,.12))',
      },
    }

    async function fetchJson(path) {
      const response = await fetch(path, { credentials: 'same-origin' })
      let payload
      try { payload = await response.json() } catch { throw new Error('bad response') }
      if (!response.ok || !payload || payload.ok !== true) throw new Error('request failed')
      return payload
    }

    function formatTime(value) {
      const date = new Date(value)
      if (Number.isNaN(date.getTime())) return ''
      try { return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }) }
      catch { return date.toISOString() }
    }

    function useRelayStatus(intervalMs, registerInterval) {
      const [connected, setConnected] = useState(false)
      useEffect(() => {
        let alive = true
        let busy = false
        const tick = async () => {
          if (busy) return
          busy = true
          try {
            const payload = await fetchJson(`${API}?status=1`)
            if (alive) setConnected(payload.connected === true)
          } catch {
            if (alive) setConnected(false)
          } finally {
            busy = false
          }
        }
        void tick()
        const disposeTimer = registerInterval(tick, intervalMs || 2500)
        return () => { alive = false; disposeTimer?.() }
      }, [intervalMs, registerInterval])
      return connected
    }

    function useRelayFeed(registerInterval) {
      const [state, setState] = useState({
        events: [], cursor: 0, connected: false, lastCliSeenAt: null,
        relaySessionId: null, launcherPath: '', gap: false, lostCount: 0,
      })
      const [error, setError] = useState(false)
      const [loading, setLoading] = useState(true)
      const cursorRef = useRef(0)
      const epochRef = useRef('')
      const load = useCallback(async () => {
        const after = cursorRef.current
        const query = new URLSearchParams({ after: String(after) })
        if (epochRef.current !== '') query.set('epoch', epochRef.current)
        const payload = await fetchJson(`${API}?${query.toString()}`)
        const incoming = Array.isArray(payload.events) ? payload.events : []
        const epoch = typeof payload.epoch === 'string' ? payload.epoch : ''
        const replace = payload.reset === true || payload.gap === true ||
          (Number.isInteger(payload.cursor) && payload.cursor < after) ||
          (epochRef.current !== '' && epoch !== '' && epoch !== epochRef.current)
        const deliveredMax = incoming.reduce((max, event) =>
          Number.isInteger(event?.id) ? Math.max(max, event.id) : max, 0)
        let cursor = payload.reset === true || payload.gap === true
          ? (incoming.length > 0 ? deliveredMax : 0)
          : Math.max(after, deliveredMax)
        // Adopt the server tail only when this response's events cover it.
        if (Number.isInteger(payload.cursor) && payload.cursor > cursor && deliveredMax === payload.cursor) {
          cursor = payload.cursor
        }
        epochRef.current = epoch
        cursorRef.current = cursor
        setState(previous => {
          let events
          if (replace) {
            events = incoming
          } else {
            const merged = new Map(previous.events.map(event => [event.id, event]))
            for (const event of incoming) merged.set(event.id, event)
            events = [...merged.values()].sort((a, b) => a.id - b.id).slice(-200)
          }
          return {
            ...previous,
            events,
            cursor,
            connected: payload.connected === true,
            lastCliSeenAt: Number.isFinite(payload.lastCliSeenAt) ? payload.lastCliSeenAt : null,
            relaySessionId: typeof payload.relaySessionId === 'string' ? payload.relaySessionId : null,
            launcherPath: typeof payload.launcherPath === 'string' ? payload.launcherPath : '',
            gap: payload.gap === true,
            lostCount: Number.isFinite(payload.lost?.count) ? payload.lost.count : 0,
          }
        })
        setError(false)
        setLoading(false)
      }, [])
      const safeLoad = useCallback(async () => {
        try {
          await load()
        } catch {
          setError(true)
          setLoading(false)
          setState(previous => ({ ...previous, connected: false }))
        }
      }, [load])
      useEffect(() => {
        let alive = true
        const tick = () => {
          if (!alive) return
          if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return
          void safeLoad()
        }
        tick()
        const disposeTimer = registerInterval(tick, FEED_INTERVAL)
        return () => { alive = false; disposeTimer?.() }
      }, [safeLoad, registerInterval])
      return { state, error, loading, refresh: safeLoad }
    }

    function PanelIcon({ size, active, connectedLabel, disconnectedLabel, registerInterval }) {
      const connected = useRelayStatus(2500, registerInterval)
      const edge = Math.round(Number(size) || 18)
      const color = active ? 'var(--dsw-alias-label-primary)' : 'var(--dsw-alias-label-secondary)'
      return h('svg', {
        viewBox: '0 0 64 64', width: edge, height: edge,
        style: { display: 'block' }, 'aria-hidden': true,
      }, [
        h('title', { key: 'title' }, connected ? connectedLabel : disconnectedLabel),
        h('rect', {
          key: 'bubble', x: 8, y: 12, width: 48, height: 34, rx: 13,
          fill: 'none', stroke: color, 'stroke-width': 4,
        }),
        h('path', {
          key: 'tail', d: 'M21 46 L17 57 L32 46',
          fill: 'none', stroke: color, 'stroke-width': 4, 'stroke-linejoin': 'round', 'stroke-linecap': 'round',
        }),
        h('circle', { key: 'd1', cx: 23, cy: 29, r: 3, fill: color }),
        h('circle', { key: 'd2', cx: 32, cy: 29, r: 3, fill: color }),
        h('circle', { key: 'd3', cx: 41, cy: 29, r: 3, fill: color }),
        connected ? h('circle', {
          key: 'online-ring', cx: 52, cy: 12, r: 10, fill: 'var(--dsw-alias-state-success-primary, #38c172)', opacity: 0.25,
        }) : null,
        connected ? h('circle', {
          key: 'online', cx: 52, cy: 12, r: 6, fill: 'var(--dsw-alias-state-success-primary, #38c172)',
        }) : null,
      ])
    }

    function createView(t, registerInterval) {
      function RelayView() {
        const { state, error, loading, refresh } = useRelayFeed(registerInterval)
        const [copied, setCopied] = useState(false)
        const connected = state.connected
        const statusText = connected ? t('connected') : t('disconnected')
        const copyPath = async () => {
          try {
            if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
              await navigator.clipboard.writeText(state.launcherPath)
              setCopied(true)
              setTimeout(() => setCopied(false), 1500)
            }
          } catch { /* Clipboard may be unavailable on a local page. */ }
        }
        const renderEvent = (event, index) => {
          const kind = event.kind
          let who = t('fromAssistant')
          let style = S.event
          if (kind === 'user') { who = t('fromCli'); style = { ...S.event, ...S.eventUser } }
          else if (kind === 'completion') {
            who = `${event.status === 'completed' ? t('workDone') : t('workEnded')}${event.title ? ` · 《${event.title}》` : ''}`
            style = { ...S.event, ...S.eventCompletion, ...(event.status === 'completed' ? null : { borderColor: 'var(--dsw-alias-state-error-primary, #ff8b8b)' }) }
          }
          const text = typeof event.text === 'string' ? event.text : ''
          return h('div', { key: event.id ?? index, style }, [
            h('div', { key: 'meta', style: S.meta }, [
              h('span', { key: 'who', style: S.who }, who),
              h('span', { key: 'time', style: S.time }, formatTime(event.at)),
            ]),
            h('div', { key: 'text', style: S.text }, text),
          ])
        }
        const events = state.events
        return h('div', { style: S.root }, [
          h('div', { key: 'head', style: S.head }, [
            h('h2', { key: 'title', style: S.title }, t('title')),
            h('div', { key: 'actions', style: { display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' } }, [
              h('span', {
                key: 'badge',
                style: { ...S.badge, color: connected ? 'var(--dsw-alias-state-success-primary, #38c172)' : 'var(--dsw-alias-label-secondary, #9aa0aa)' },
              }, [
                h('span', { key: 'dot', style: { ...S.dot, background: connected ? 'var(--dsw-alias-state-success-primary, #38c172)' : 'var(--dsw-alias-label-tertiary, #707986)' } }),
                statusText,
              ]),
              h('button', { key: 'refresh', type: 'button', style: S.button, onClick: () => { void refresh() } }, t('refresh')),
            ]),
          ]),
          h('p', { key: 'subtitle', style: S.hint }, t('subtitle')),
          state.lastCliSeenAt && connected
            ? h('p', { key: 'seen', style: S.hint }, `${t('lastSeen')}: ${formatTime(state.lastCliSeenAt)}`)
            : null,
          state.gap === true
            ? h('p', { key: 'gap', style: S.error }, state.lostCount > 0 ? `${t('feedGap')} (${state.lostCount})` : t('feedGap'))
            : null,
          error ? h('p', { key: 'error', style: S.error }, t('loadError')) : null,
          h('div', { key: 'launch', style: S.launch }, [
            h('div', { key: 'launch-label', style: S.launchLabel }, t('launchTitle')),
            h('p', { key: 'launch-hint', style: { ...S.hint, marginBottom: '8px' } }, t('launchHint')),
            h('div', { key: 'launch-row', style: S.codeRow }, [
              h('code', { key: 'path', style: S.code }, state.launcherPath || '…dsh-remote.cmd'),
              state.launcherPath
                ? h('button', { key: 'copy', type: 'button', style: S.button, onClick: () => { void copyPath() } }, copied ? t('copied') : t('copy'))
                : null,
            ]),
          ]),
          loading && events.length === 0
            ? h('div', { key: 'loading', style: S.empty }, t('loading'))
            : events.length === 0
              ? h('div', { key: 'empty', style: S.empty }, t('empty'))
              : h('div', { key: 'feed', style: S.list }, events.map(renderEvent)),
          h('p', { key: 'readonly', style: S.hint }, t('readOnly')),
        ])
      }
      return RelayView
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, { en: DICT.en, zh: DICT.zh }), 'remote-relay: dictionaries')
        const t = ctx.locale.bind(NS)
        const registerInterval = (callback, delay) => {
          const timer = resolveTimer(ctx)
          if (!timer) return () => {}
          try {
            return disposeTimerHandle(timer.interval(callback, delay))
          } catch {
            return () => {}
          }
        }
        const View = createView(t, registerInterval)
        const Icon = props => h(PanelIcon, {
          ...props,
          registerInterval,
          connectedLabel: t('sidebar.connected'),
          disconnectedLabel: t('sidebar.disconnected'),
        })
        ctx.slots.inject('main', () => ctx.slots.register({
          name: 'main', key: PANEL_KEY, locale: NS,
        }, View))
        ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
          name: 'sidebar.panellist', id: PANEL_KEY, order: 26,
          label: () => t('sidebar.label'), locale: NS,
        }, Icon))
      },
    }
  },
})
