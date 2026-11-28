window.__ModuleLoader__.load({
  id: '@local/dsh-session-subagent-models',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useEffect, useState } = React

    const dictionaries = {
      zh: {
        button: '子代理模型',
        title: '本会话可用的子代理模型',
        intro: '勾选本会话允许子代理使用的模型，应用后写入会话策略。每个会话只能设置一次。',
        lockedIntro: '本会话已经选择过子代理模型，不能修改。如需更换，请新建会话。',
        chosen: '本会话已选模型',
        selectOne: '请至少选择一个模型。',
        apply: '应用',
        applying: '应用中…',
        saved: '已保存本会话的子代理模型策略。',
        close: '关闭',
        noModels: '没有可用的模型。',
        catalogFailed: '读取模型目录失败。',
        policyFailed: '读取当前策略失败。',
        errAlreadySet: '本会话已经设置过子代理模型，不能修改。',
        errNoRoutes: '请至少选择一个模型。',
        errInvalidRoute: '模型路由格式无效。',
        errUnknownProvider: '所选模型提供商不可用。',
        errInternal: '保存失败，请稍后重试。',
      },
      en: {
        button: 'Subagent models',
        title: 'Subagent models for this session',
        intro: 'Pick the models subagents may use in this session. Applied once per session.',
        lockedIntro: 'This session already has a subagent model policy. Start a new session to change it.',
        chosen: 'Selected models for this session',
        selectOne: 'Select at least one model.',
        apply: 'Apply',
        applying: 'Applying…',
        saved: 'Subagent model policy saved for this session.',
        close: 'Close',
        noModels: 'No models are available.',
        catalogFailed: 'Could not load the model catalog.',
        policyFailed: 'Could not read the current policy.',
        errAlreadySet: 'This session already has a subagent model policy.',
        errNoRoutes: 'Select at least one model.',
        errInvalidRoute: 'Invalid model route.',
        errUnknownProvider: 'The selected provider is unavailable.',
        errInternal: 'Could not save the policy. Try again.',
      },
    }

    function routeKey(route) {
      return route.provider + '/' + route.model
    }

    function parseJson(text) {
      try {
        return JSON.parse(text)
      } catch {
        return undefined
      }
    }

    return {
      inject: ['slots', 'remote', 'remote.session', 'remote.commands', 'locale'],
      apply(ctx) {
        const translate = () => {
          try {
            const snapshot = ctx.locale.getLocale()
            const id = (snapshot && snapshot.active) || ''
            return id.indexOf('zh') === 0 ? dictionaries.zh : dictionaries.en
          } catch {
            return dictionaries.en
          }
        }
        ctx.effect(
          () => ctx.locale.register('session-subagent-models', dictionaries),
          'subagent models locale',
        )

        // Continuous copy refresh: switching language does not remount the
        // slot factories, so listeners bump a nonce in every mounted view.
        const localeListeners = new Set()
        ctx.effect(
          () => ctx.on('locale/change', () => {
            for (const listener of localeListeners) listener()
          }),
          'subagent models locale change',
        )
        ctx.effect(() => () => { localeListeners.clear() }, 'subagent models locale listeners cleanup')

        function useTranslations() {
          const [, setRevision] = useState(0)
          useEffect(() => {
            const listener = () => setRevision(value => value + 1)
            localeListeners.add(listener)
            return () => localeListeners.delete(listener)
          }, [])
          return translate()
        }

        const ERROR_KEYS = {
          already_set: 'errAlreadySet',
          no_routes: 'errNoRoutes',
          invalid_route: 'errInvalidRoute',
          unknown_provider: 'errUnknownProvider',
        }

        // The dialog lives in the shell.overlay slot, not in document.body.
        let overlay = { open: false, sessionId: null }
        const overlayListeners = new Set()
        const publishOverlay = (patch) => {
          overlay = { ...overlay, ...patch }
          for (const listener of overlayListeners) listener(overlay)
        }
        const subscribeOverlay = (listener) => {
          overlayListeners.add(listener)
          return () => overlayListeners.delete(listener)
        }
        const closeOverlay = () => publishOverlay({ open: false })

        ctx.effect(() => () => {
          overlayListeners.clear()
          overlay = { open: false, sessionId: null }
        }, 'subagent models overlay cleanup')

        function Panel({ sessionId, close }) {
          const t = useTranslations()
          const [checked, setChecked] = useState({})
          const [catalog, setCatalog] = useState(null)
          const [existing, setExisting] = useState(undefined)
          const [policyError, setPolicyError] = useState(false)
          const [busy, setBusy] = useState(false)
          const [notice, setNotice] = useState('')
          const [error, setError] = useState('')
          const dialogRef = React.useRef(null)

          // Modal behaviour: focus the dialog, trap Tab, close on Escape,
          // and restore focus to the opener on unmount.
          useEffect(() => {
            const previousFocus = document.activeElement
            const node = dialogRef.current
            if (node && typeof node.focus === 'function') node.focus()
            const onKey = (event) => {
              if (event.key === 'Escape') {
                event.preventDefault()
                closeOverlay()
                return
              }
              if (event.key !== 'Tab' || node === null) return
              const focusable = Array.from(node.querySelectorAll(
                'button:not([disabled]), input:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])',
              ))
              if (focusable.length === 0) return
              const first = focusable[0]
              const last = focusable[focusable.length - 1]
              if (event.shiftKey && document.activeElement === first) {
                event.preventDefault()
                last.focus()
              } else if (!event.shiftKey && document.activeElement === last) {
                event.preventDefault()
                first.focus()
              }
            }
            window.addEventListener('keydown', onKey)
            return () => {
              window.removeEventListener('keydown', onKey)
              if (previousFocus && typeof previousFocus.focus === 'function') previousFocus.focus()
            }
          }, [])

          useEffect(() => {
            let live = true
            ctx.remote.session.modelCatalog()
              .then(result => { if (live) setCatalog(result) })
              .catch(() => { if (live) setCatalog({ ok: false }) })
            ctx.remote.commands.execute(sessionId, '/subagent-models --json', [])
              .then(result => {
                if (!live) return
                if (!result || !result.ok || !result.value || result.value.result?.kind === 'error') {
                  setPolicyError(true)
                  return
                }
                const parsed = parseJson(result.value.result?.text)
                if (parsed && Array.isArray(parsed.allowedModels)) setExisting(parsed.allowedModels)
                else setPolicyError(true)
              })
              .catch(() => { if (live) setPolicyError(true) })
            return () => { live = false }
          }, [sessionId])

          const locked = Array.isArray(existing) && existing.length > 0
          const lockedKeys = locked ? new Set(existing.map(routeKey)) : new Set()
          const allGroups = catalog && catalog.ok && catalog.value && Array.isArray(catalog.value.groups)
            ? catalog.value.groups
            : []
          const groups = locked
            ? allGroups.map(group => ({
                ...group,
                models: (group.models || []).filter(model => lockedKeys.has(routeKey({ provider: group.id, model: model.id }))),
              })).filter(group => group.models.length > 0)
            : allGroups

          function toggle(key) {
            if (locked) return
            setChecked(previous => ({ ...previous, [key]: !previous[key] }))
          }

          async function onApply() {
            const routes = Object.keys(checked).filter(key => checked[key]).map(key => {
              const cut = key.indexOf('/')
              return { provider: key.slice(0, cut), model: key.slice(cut + 1) }
            })
            if (routes.length === 0) {
              setError('selectOne')
              setNotice('')
              return
            }
            setBusy(true)
            setError('')
            setNotice('')
            try {
              const line = '/subagent-models --json ' + routes.map(routeKey).join(' ')
              const result = await ctx.remote.commands.execute(sessionId, line, [])
              if (!result || !result.ok) {
                setError('errInternal')
                return
              }
              const commandResult = result.value && result.value.result
              if (commandResult && commandResult.kind === 'error') {
                const parsed = parseJson(commandResult.text)
                const code = parsed && parsed.code
                setError(ERROR_KEYS[code] || 'errInternal')
                return
              }
              const parsed = parseJson(commandResult && commandResult.text)
              if (parsed && Array.isArray(parsed.allowedModels)) setExisting(parsed.allowedModels)
              setNotice('saved')
            } catch {
              setError('errInternal')
            } finally {
              setBusy(false)
            }
          }

          return h('div', {
            role: 'presentation',
            onMouseDown: event => { if (event.target === event.currentTarget) close() },
            style: {
              position: 'absolute', inset: 0,
              background: 'var(--dsw-alias-bg-mask-1)',
              display: 'flex', alignItems: 'center', justifyContent: 'center',
            },
          },
            h('div', {
              ref: dialogRef,
              tabIndex: -1,
              role: 'dialog',
              'aria-modal': 'true',
              'aria-label': t.title,
              style: {
                width: 'min(440px, calc(100vw - 32px))',
                maxHeight: '70vh',
                overflowY: 'auto',
                padding: 16,
                borderRadius: 12,
                background: 'var(--dsw-alias-bg-layer-1)',
                color: 'var(--dsw-alias-label-primary)',
                border: '1px solid var(--dsw-alias-border-l2)',
              },
            },
              h('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 } },
                h('strong', null, t.title),
                h('button', { type: 'button', onClick: close, 'aria-label': t.close, style: { background: 'transparent', border: 0, color: 'var(--dsw-alias-label-secondary)', cursor: 'pointer' } }, '×'),
              ),
              h('p', { style: { margin: '0 0 12px', fontSize: 12, color: 'var(--dsw-alias-label-secondary)' } }, locked ? t.lockedIntro : t.intro),
              locked ? h('div', { style: { fontWeight: 600, marginBottom: 8 } }, t.chosen) : null,
              policyError ? h('p', { style: { color: 'var(--dsw-alias-state-error-primary)', fontSize: 12 } }, t.policyFailed) : null,
              groups.length === 0 && !locked
                ? h('p', { style: { color: 'var(--dsw-alias-label-secondary)' } }, catalog && catalog.ok === false ? t.catalogFailed : t.noModels)
                : groups.map(group => h('div', { key: group.id || 'provider', style: { marginBottom: 12 } },
                    h('div', { style: { fontWeight: 600, marginBottom: 4 } }, group.name || group.id || 'Provider'),
                    (group.models || []).map(model => {
                      const key = routeKey({ provider: group.id, model: model.id })
                      return h('label', {
                        key: model.id || key,
                        style: {
                          display: 'flex', alignItems: 'center', gap: 8, padding: '4px 0',
                          cursor: locked ? 'default' : 'pointer',
                          opacity: locked ? 0.55 : 1,
                        },
                      },
                        h('input', {
                          type: 'checkbox',
                          checked: locked ? true : Boolean(checked[key]),
                          disabled: locked,
                          onChange: () => toggle(key),
                        }),
                        h('span', null, model.name || model.id),
                        h('span', { style: { fontSize: 11, color: 'var(--dsw-alias-label-secondary)' } }, model.id),
                      )
                    }),
                  )),
              error ? h('p', { style: { color: 'var(--dsw-alias-state-error-primary)', fontSize: 12 } }, t[error] || t.errInternal) : null,
              notice ? h('p', { style: { color: 'var(--dsw-alias-state-success-primary)', fontSize: 12 } }, t[notice] || t.saved) : null,
              h('div', { style: { display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 16 } },
                h('button', { type: 'button', onClick: close, style: { padding: '6px 12px', borderRadius: 8, border: '1px solid var(--dsw-alias-border-l2)', background: 'transparent', color: 'var(--dsw-alias-label-primary)', cursor: 'pointer' } }, t.close),
                locked ? null : h('button', {
                  type: 'button', onClick: onApply, disabled: busy,
                  style: { padding: '6px 12px', borderRadius: 8, border: '1px solid var(--dsw-alias-brand-primary)', background: 'var(--dsw-alias-brand-primary)', color: 'var(--dsw-alias-bg-base)', cursor: busy ? 'default' : 'pointer', opacity: busy ? 0.6 : 1 },
                }, busy ? t.applying : t.apply),
              ),
            ),
          )
        }

        function Picker({ sessionId }) {
          const t = useTranslations()
          return h('button', {
            type: 'button',
            title: t.title,
            onClick: () => publishOverlay({ open: true, sessionId }),
            style: {
              padding: '4px 8px', fontSize: 12, borderRadius: 8,
              border: '1px solid var(--dsw-alias-border-l1)',
              background: 'var(--dsw-alias-bg-layer-2)',
              color: 'var(--dsw-alias-label-secondary)', cursor: 'pointer',
            },
          }, t.button)
        }

        function Overlay() {
          const [snapshot, setSnapshot] = useState(overlay)
          useEffect(() => subscribeOverlay(setSnapshot), [])
          if (!snapshot.open) return null
          return h(Panel, { sessionId: snapshot.sessionId, close: closeOverlay })
        }

        ctx.effect(
          () => ctx.slots.inject('conversation.input.right', () => ctx.slots.register({
            name: 'conversation.input.right',
            id: 'session-subagent-models',
            order: 90,
          }, Picker)),
          'subagent models picker slot',
        )
        ctx.effect(
          () => ctx.slots.inject('shell.overlay', () => ctx.slots.register({
            name: 'shell.overlay',
            id: 'session-subagent-models',
            order: 90,
          }, Overlay)),
          'subagent models overlay slot',
        )
      },
    }
  },
})
