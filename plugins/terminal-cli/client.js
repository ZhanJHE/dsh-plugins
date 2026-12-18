/**
 * Desktop half of terminal-cli.
 *
 * It announces which conversation is currently open in this browser tab,
 * receives the Host's real-time lease stream, and replaces the native
 * composer with a read-only lock notice while the terminal owns the Session.
 * The CLI bearer token is never sent to the browser.
 */
window.__ModuleLoader__.load({
  id: '@local/terminal-cli',
  factory(require) {
    const React = require('react')
    const { useCallback, useEffect, useRef, useState, useSyncExternalStore } = React
    const h = React.createElement

    const NS = 'terminal-cli'
    const STREAM = '/ck-suite/terminal-cli/stream'
    const LEASE = '/ck-suite/terminal-cli/lease'
    const TAKEOVER = '/ck-suite/terminal-cli/takeover'
    const DICT = {
      en: {
        title: 'This conversation is open in the terminal',
        body: 'The terminal currently has exclusive control. Sending, stopping, approvals, questions and plan review are disabled here until you continue in the desktop app.',
        resume: 'Continue in desktop',
        waiting: 'Waiting for the terminal to finish a pending decision. It will transfer automatically.',
        pending: 'The terminal is answering an approval or question. Takeover will continue automatically after it finishes.',
        badge: 'Terminal',
        failed: 'Could not request control. Try again.',
      },
      zh: {
        title: '此对话正在命令行终端中使用',
        body: '终端当前拥有独占控制权。在你单击「在桌面端继续」之前，这里不能发送、停止、审批、回答或审核计划。',
        resume: '在桌面端继续',
        waiting: '正在等待终端处理当前审批或提问，完成后会自动移交。',
        pending: '终端正在等待你回答审批或提问；处理完成后会自动移交到桌面端。',
        badge: '命令行使用中',
        failed: '申请控制权失败，请重试。',
      },
    }

    function makeClientId() {
      try {
        if (globalThis.crypto?.randomUUID) return `ui-${globalThis.crypto.randomUUID()}`
      } catch { /* fall back */ }
      return `ui-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`
    }

    function createLockStore(clientId) {
      const locks = new Map()
      const listeners = new Set()
      let version = 0
      let active = false

      const notify = () => {
        version += 1
        for (const listener of [...listeners]) {
          try { listener() } catch { /* one render listener cannot stop others */ }
        }
      }
      const put = lease => {
        if (!lease || typeof lease.sessionId !== 'string') return
        if (!lease.ownerKind) locks.delete(lease.sessionId)
        else locks.set(lease.sessionId, lease)
        notify()
      }
      return {
        clientId,
        locks,
        onLease(lease) { put(lease) },
        snapshot(leases) {
          locks.clear()
          for (const lease of leases ?? []) if (lease?.ownerKind) locks.set(lease.sessionId, lease)
          notify()
        },
        owns(sessionId) {
          const value = locks.get(sessionId)
          return value?.ownerKind === 'ui' && value.ownerIds?.includes(clientId)
        },
        isTerminalOwned(sessionId) {
          return locks.get(sessionId)?.ownerKind === 'cli'
        },
        hasTerminalLock() {
          for (const value of locks.values()) if (value.ownerKind === 'cli') return true
          return false
        },
        subscribe(listener) {
          listeners.add(listener)
          return () => listeners.delete(listener)
        },
        getVersion() { return version },
        setActive(value) { active = value },
        isActive() { return active },
      }
    }

    async function post(url, body) {
      const response = await fetch(url, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      })
      let data
      try { data = await response.json() } catch { data = null }
      if (!response.ok || data?.ok !== true) throw new Error(data?.message || `HTTP ${response.status}`)
      return data
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, { zh: DICT.zh, en: DICT.en }), 'terminal-cli: dictionaries')
        const t = ctx.locale.bind(NS)
        const clientId = makeClientId()
        const store = createLockStore(clientId)
        let slotDisposer = null

        const LockedPanel = props => {
          const version = useSyncExternalStore(
            useCallback(listener => store.subscribe(listener), []),
            useCallback(() => store.getVersion(), []),
            useCallback(() => store.getVersion(), []),
          )
          const [message, setMessage] = useState('')
          const sessionId = props.sessionId || ''
          const lease = store.locks.get(sessionId)
          useEffect(() => { setMessage('') }, [version])
          const resume = async () => {
            try {
              const data = await post(TAKEOVER, { clientId, sessionId })
              if (data.lease) store.onLease(data.lease)
              setMessage(data.pending ? t('pending') : data.granted ? '' : t('pending'))
            } catch (error) {
              setMessage(error?.message || t('failed'))
            }
          }
          const waiting = lease?.waiters?.some(item => item.kind === 'ui' && item.id === clientId)
          return h('section', {
            role: 'status',
            'aria-live': 'polite',
            'data-terminal-cli-lock': sessionId,
            style: {
              margin: '12px auto', maxWidth: '760px', width: 'calc(100% - 32px)', boxSizing: 'border-box',
              padding: '16px 18px', border: '1px solid var(--dsw-alias-border-1, rgba(127,127,127,.28))',
              borderRadius: '12px', background: 'var(--dsw-alias-bg-layer-1, transparent)',
              color: 'var(--dsw-alias-label-primary, inherit)', font: 'inherit',
            },
          }, [
            h('div', { key: 'title', style: { fontWeight: 600, fontSize: '14px', marginBottom: '6px' } }, t('title')),
            h('div', { key: 'body', style: { fontSize: '13px', lineHeight: 1.65, color: 'var(--dsw-alias-label-secondary, inherit)' } }, t('body')),
            (message || waiting) ? h('div', { key: 'waiting', role: 'note', style: { marginTop: '8px', fontSize: '12px', color: 'var(--dsw-alias-label-secondary, inherit)' } }, message || t('waiting')) : null,
            h('button', {
              key: 'resume', type: 'button', onClick: resume, disabled: Boolean(waiting),
              style: {
                marginTop: '10px', padding: '5px 12px', borderRadius: '6px', cursor: waiting ? 'default' : 'pointer',
                border: '0', font: 'inherit', fontSize: '12px', color: 'var(--dsw-alias-bg-base, white)',
                background: 'var(--dsw-alias-brand-primary, #4d6bfe)', opacity: waiting ? 0.55 : 1,
              },
            }, t('resume')),
          ])
        }

        const Badge = props => {
          useSyncExternalStore(
            useCallback(listener => store.subscribe(listener), []),
            useCallback(() => store.getVersion(), []),
            useCallback(() => store.getVersion(), []),
          )
          const sessionId = props.sessionId || ''
          if (!store.isTerminalOwned(sessionId)) return null
          return h('span', {
            title: t('title'),
            'data-terminal-cli-badge': sessionId,
            style: {
              display: 'inline-flex', alignItems: 'center', padding: '1px 6px', borderRadius: '999px',
              border: '1px solid var(--dsw-alias-border-1, rgba(127,127,127,.28))',
              fontSize: '11px', lineHeight: '16px', whiteSpace: 'nowrap',
              color: 'var(--dsw-alias-label-secondary, inherit)',
            },
          }, t('badge'))
        }

        // Report which conversation this tab actually has mounted. The call is
        // made on mount and after a session switch, never on lease broadcasts,
        // so a displaced tab cannot steal control back from itself.
        const Reporter = props => {
          const sessionId = props.sessionId || ''
          const acquired = useRef('')
          useEffect(() => {
            if (!sessionId) return undefined
            let cancelled = false
            acquired.current = sessionId
            store.setActive(true)
            post(LEASE, { clientId, sessionId, action: 'acquire' }).then(data => {
              if (!cancelled && data.lease) store.onLease(data.lease)
            }).catch(() => { /* lock panel remains read-only */ })
            return () => {
              cancelled = true
              acquired.current = ''
              post(LEASE, { clientId, sessionId, action: 'release' }).catch(() => {})
            }
          }, [sessionId])
          return null
        }

        const syncSlot = () => {
          if (slotDisposer) {
            try { slotDisposer() } catch { /* already collapsed */ }
            slotDisposer = null
          }
          if (!store.hasTerminalLock()) return
          slotDisposer = ctx.slots.inject('conversation.composer', () => ctx.slots.register({
            name: 'conversation.composer',
            priority: -100,
            select: ({ sessionId }) => store.isTerminalOwned(sessionId) ? { locked: true } : null,
            locale: NS,
            inject: () => ({ translate: t }),
          }, LockedPanel))
        }

        ctx.effect(() => {
          const unsubscribe = store.subscribe(syncSlot)
          const source = new EventSource(`${STREAM}?clientId=${encodeURIComponent(clientId)}`)
          let closed = false
          source.onmessage = event => {
            if (closed) return
            let message
            try { message = JSON.parse(event.data) } catch { return }
            if (message.type === 'snapshot') store.snapshot(message.leases)
            else if (message.type === 'lease') store.onLease(message.lease)
          }
          source.onerror = () => { /* EventSource reconnects; leases are re-reported on mount. */ }
          store.setActive(true)
          return () => {
            closed = true
            unsubscribe()
            source.close()
            store.setActive(false)
            if (slotDisposer) {
              try { slotDisposer() } catch { /* already disposed */ }
              slotDisposer = null
            }
          }
        }, 'terminal-cli: lease stream')

        ctx.slots.inject('conversation.composer.dock', () => ctx.slots.register({
          name: 'conversation.composer.dock', id: 'terminal-cli.open-reporter', order: -100, locale: NS,
        }, Reporter))
        ctx.slots.inject('conversation.session.header.actions', () => ctx.slots.register({
          name: 'conversation.session.header.actions', id: 'terminal-cli.badge', order: 50, locale: NS,
        }, Badge))
        ctx.slots.inject('sidebar.session.row.trailing', () => ctx.slots.register({
          name: 'sidebar.session.row.trailing', id: 'terminal-cli.badge', order: 50, locale: NS,
        }, Badge))
      },
    }
  },
})
