/**
 * Client half of the ZhanJH的插件包 control panel.
 *
 * Registers a sidebar entry at `sidebar.panellist` and its view at the `main`
 * keyed slot. Subpackages render as a responsive grid of cards; each card shows
 * its own switch and status, and expands to that package's options.
 *
 * Visible copy is owned by the Client locale namespace. Host responses carry
 * public, already-localized error text that is safe to display; local fallbacks
 * are generic localized messages, never internal error text.
 */
window.__ModuleLoader__.load({
  id: '@local/ck-control',
  factory(require) {
    const React = require('react')
    const { useEffect, useState, useCallback } = React
    const h = React.createElement

    const NS = 'ck-control'
    const PANEL_KEY = 'ck-control'
    const API = '/ck-suite/modules'

    const DICT = {
      en: {
        title: 'ZhanJH plugin suite',
        hint: 'Each subpackage has its own card. Expand a card to set its own options. Switches and settings are written to the current profile and survive a restart.',
        loadFailed: 'Subpackage status could not be loaded. Please retry.',
        applyFailed: 'The change was not applied. Please retry.',
        saveFailed: 'The setting was not saved. Please retry.',
        retry: 'Retry',
        restartRequired: '{name} will take effect after a restart.',
        saved: '{name} saved',
        loading: 'Loading subpackage status…',
        collapse: 'Collapse',
        expand: 'Expand',
        enabled: 'Enabled',
        disabled: 'Disabled',
        readOnly: 'Switch read-only',
        readOnlyManagement: 'Controlled by a higher-priority profile setting. Change it on the Plugins page.',
        readOnlyUnaddressable: 'This row cannot be switched from this panel.',
        readOnlyGeneric: 'This switch is locked in the current profile.',
        settings: 'Settings',
        disable: 'Turn off {name}',
        enable: 'Turn on {name}',
        noOptions: 'This subpackage has no independent settings.',
        saving: 'Saving',
        save: 'Save',
      },
      zh: {
        title: 'ZhanJH的插件包',
        hint: '每个子包一张卡片。展开卡片设置该子包自己的选项。开关与设置都会写入当前 profile，重启后保留。',
        loadFailed: '无法读取子包状态，请重试。',
        applyFailed: '开关未生效，请重试。',
        saveFailed: '设置未保存，请重试。',
        retry: '重试',
        restartRequired: '{name} 已修改，重启后生效。',
        saved: '{name} 已保存',
        loading: '正在读取子包状态…',
        collapse: '收起',
        expand: '展开',
        enabled: '已启用',
        disabled: '已停用',
        readOnly: '开关只读',
        readOnlyManagement: '由更高优先级的配置控制，请在插件管理页修改。',
        readOnlyUnaddressable: '这一行无法在本面板切换。',
        readOnlyGeneric: '当前配置锁定了这个开关。',
        settings: '设置',
        disable: '关闭{name}',
        enable: '启用{name}',
        noOptions: '这个子包没有独立设置项。',
        saving: '保存中',
        save: '保存',
      },
    }

    const READ_ONLY_KEY = {
      'management-required': 'readOnlyManagement',
      unaddressable: 'readOnlyUnaddressable',
    }

    function publicError(data, fallback) {
      return typeof data?.error === 'string' && data.error ? data.error : fallback
    }

    function readOnlyText(t, reason) {
      return t(READ_ONLY_KEY[reason] ?? 'readOnlyGeneric')
    }

    const CSS = `
.ckctl-root{display:flex;flex-direction:column;gap:14px;padding:20px 22px 32px;height:100%;box-sizing:border-box;overflow:auto;color:var(--dsw-alias-label-primary,#e6e6e6)}
.ckctl-head h1{margin:0 0 6px;font-size:18px;font-weight:600}
.ckctl-head p{margin:0;font-size:12px;line-height:1.6;color:var(--dsw-alias-label-secondary,#9aa0aa)}
.ckctl-status{margin:0;position:sticky;top:0;padding:6px 0;font-size:12px;color:var(--dsw-alias-state-error-primary,#ff8b8b);background:var(--dsw-alias-bg-base,transparent)}
.ckctl-ok{margin:0;position:sticky;top:0;padding:6px 0;font-size:12px;color:var(--dsw-alias-state-success-primary,#79d3a4);background:var(--dsw-alias-bg-base,transparent)}
.ckctl-empty{font-size:12px;color:var(--dsw-alias-label-secondary,#9aa0aa)}
.ckctl-retry{align-self:flex-start;padding:5px 10px;border:1px solid var(--dsw-alias-border-l2,rgba(255,255,255,.2));border-radius:4px;background:transparent;color:var(--dsw-alias-label-primary,#e6e6e6);cursor:pointer;font:inherit;font-size:11px}
.ckctl-list{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,268px),1fr));gap:12px;align-items:start}
.ckctl-section{display:flex;flex-direction:column;border:1px solid var(--dsw-alias-border-l1,rgba(255,255,255,.12));border-left:3px solid transparent;border-radius:8px;background:var(--dsw-alias-bg-layer-1,rgba(255,255,255,.04));overflow:hidden;transition:border-color .15s,box-shadow .15s}
.ckctl-section:hover{border-color:var(--dsw-alias-border-l2,rgba(255,255,255,.2));box-shadow:0 0 0 1px var(--dsw-alias-border-l2,rgba(255,255,255,.2))}
.ckctl-section[data-enabled="true"]{border-left-color:var(--dsw-alias-brand-primary,#4f7cff)}
.ckctl-card-top{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:12px 12px 0}
.ckctl-badge{font-size:10px;line-height:1;padding:4px 8px;border:1px solid var(--dsw-alias-border-l1,rgba(255,255,255,.12));border-radius:999px;color:var(--dsw-alias-label-secondary,#9aa0aa);background:var(--dsw-alias-bg-layer-2,rgba(128,128,128,.15));white-space:nowrap}
.ckctl-section[data-enabled="true"] .ckctl-badge{color:var(--dsw-alias-state-success-primary,#79d3a4);border-color:var(--dsw-alias-state-success-primary,#79d3a4)}
.ckctl-card-main{flex:1;padding:9px 12px 12px}
.ckctl-name{font-size:13px;font-weight:600;line-height:1.4}
.ckctl-desc{margin-top:6px;font-size:11px;line-height:1.5;min-height:33px;color:var(--dsw-alias-label-secondary,#9aa0aa)}
.ckctl-readonly{margin-top:6px;font-size:10px;line-height:1.5;color:var(--dsw-alias-state-warn-primary,#e0b75a)}
.ckctl-more{display:flex;align-items:center;gap:6px;width:100%;padding:8px 12px;border:0;border-top:1px solid var(--dsw-alias-border-l1,rgba(255,255,255,.08));background:transparent;color:var(--dsw-alias-label-secondary,#9aa0aa);cursor:pointer;font:inherit;font-size:11px;text-align:left}
.ckctl-more:hover{color:var(--dsw-alias-label-primary,#e6e6e6)}
.ckctl-more-caret{font-size:10px}
.ckctl-options{padding:10px 12px 12px;border-top:1px solid var(--dsw-alias-border-l1,rgba(255,255,255,.08));background:var(--dsw-alias-bg-layer-2,rgba(128,128,128,.15))}
.ckctl-option{padding:8px 0 0}
.ckctl-option-label{font-size:12px;font-weight:500}
.ckctl-option-desc{margin-top:3px;font-size:11px;line-height:1.5;color:var(--dsw-alias-label-secondary,#9aa0aa)}
.ckctl-option-row{display:flex;align-items:center;gap:8px;margin-top:8px}
.ckctl-input{width:86px;padding:5px 7px;border:1px solid var(--dsw-alias-border-l2,rgba(255,255,255,.2));border-radius:4px;background:var(--dsw-alias-bg-base,transparent);color:inherit;font:inherit;font-size:12px}
.ckctl-save{padding:5px 10px;border:0;border-radius:4px;background:var(--dsw-alias-brand-primary,#4f7cff);color:var(--dsw-alias-bg-base,#1f2024);cursor:pointer;font-size:11px}
.ckctl-save[disabled]{opacity:.5;cursor:default}
.ckctl-none{font-size:11px;color:var(--dsw-alias-label-secondary,#9aa0aa);padding-top:8px}
.ckctl-switch{position:relative;flex:0 0 auto;width:34px;height:20px;box-sizing:border-box;border:1px solid var(--dsw-alias-label-secondary,#9aa0aa);border-radius:999px;padding:0;cursor:pointer;background:var(--dsw-alias-bg-layer-2,rgba(128,128,128,.35));transition:background .15s}
.ckctl-switch[aria-checked="true"]{background:var(--dsw-alias-brand-primary,#4f7cff);border-color:var(--dsw-alias-brand-primary,#4f7cff)}
.ckctl-switch[disabled]{opacity:.5;cursor:default}
.ckctl-knob{position:absolute;top:3px;left:3px;width:14px;height:14px;border-radius:50%;background:var(--dsw-alias-label-secondary,#9aa0aa);transition:transform .15s,background .15s}
.ckctl-switch[aria-checked="true"] .ckctl-knob{transform:translateX(14px);background:var(--dsw-alias-bg-base,#1f2024)}
`

    function Switch({ checked, disabled, onChange, label }) {
      return h('button', {
        type: 'button',
        className: 'ckctl-switch',
        role: 'switch',
        'aria-checked': checked ? 'true' : 'false',
        'aria-label': label,
        disabled: !!disabled,
        onClick: onChange,
      }, h('span', { className: 'ckctl-knob' }))
    }

    function PanelIcon({ size, active }) {
      const edge = Math.round(Number(size) || 18)
      const color = active
        ? 'var(--dsw-alias-label-primary,#e6e6e6)'
        : 'var(--dsw-alias-label-secondary,#9aa0aa)'
      return h('svg', {
        viewBox: '0 0 64 64', width: edge, height: edge,
        style: { display: 'block' }, 'aria-hidden': true,
      }, [
        h('rect', { key: 'a', x: 8, y: 12, width: 48, height: 40, rx: 8, fill: 'none', stroke: color, 'stroke-width': 5 }),
        h('circle', { key: 'b', cx: 22, cy: 32, r: 6, fill: color }),
        h('path', { key: 'c', d: 'M34 32h14M34 24h14M34 40h9', stroke: color, 'stroke-width': 4, 'stroke-linecap': 'round' }),
      ])
    }

    function Panel({ t }) {
      const [modules, setModules] = useState([])
      const [loading, setLoading] = useState(true)
      const [error, setError] = useState('')
      const [loadError, setLoadError] = useState(false)
      const [notice, setNotice] = useState('')
      const [busy, setBusy] = useState(() => new Set())
      const [expanded, setExpanded] = useState(null)
      const [drafts, setDrafts] = useState({})

      const markBusy = key => setBusy(prev => new Set(prev).add(key))
      const clearBusy = key => setBusy(prev => {
        const next = new Set(prev)
        next.delete(key)
        return next
      })

      const load = useCallback(async () => {
        setLoading(true)
        setError('')
        setLoadError(false)
        try {
          const response = await fetch(API, { credentials: 'same-origin' })
          const data = await response.json()
          if (!data.ok) throw Object.assign(new Error('request rejected'), { data })
          const list = Array.isArray(data.modules) ? data.modules : []
          setModules(list)
          const next = {}
          for (const module of list) {
            for (const option of module.options ?? []) next[`${module.id}:${option.key}`] = String(option.value ?? option.default ?? '')
          }
          setDrafts(next)
        } catch (caught) {
          setLoadError(true)
          setError(publicError(caught?.data, t('loadFailed')))
        } finally {
          setLoading(false)
        }
      }, [t])

      useEffect(() => { void load() }, [load])

      const toggle = useCallback(async (module, next) => {
        markBusy(module.id)
        setError('')
        setLoadError(false)
        setNotice('')
        setModules(items => items.map(item => item.id === module.id ? { ...item, enabled: next } : item))
        const revert = () => setModules(items => items.map(item => item.id === module.id ? { ...item, enabled: !next } : item))
        try {
          const response = await fetch(API, {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ id: module.id, enabled: next }),
          })
          const data = await response.json()
          if (!data.ok) {
            revert()
            setError(publicError(data, t('applyFailed')))
          } else if (data.needsRestart) {
            setNotice(t('restartRequired', { name: module.name }))
          }
        } catch {
          revert()
          setError(t('applyFailed'))
        } finally {
          clearBusy(module.id)
        }
      }, [t])

      const saveOption = useCallback(async (module, option) => {
        const key = `${module.id}:${option.key}`
        const raw = drafts[key]
        markBusy(key)
        setError('')
        setLoadError(false)
        setNotice('')
        try {
          const response = await fetch(API, {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ id: module.id, option: option.key, value: option.type === 'number' ? Number(raw) : raw }),
          })
          const data = await response.json()
          if (!data.ok) throw Object.assign(new Error('request rejected'), { data })
          setModules(items => items.map(item => item.id === module.id
            ? { ...item, options: (item.options ?? []).map(o => o.key === option.key ? { ...o, value: data.value } : o) }
            : item))
          setDrafts(prev => ({ ...prev, [key]: String(data.value ?? raw) }))
          setNotice(t('saved', { name: option.label }))
        } catch (caught) {
          setError(publicError(caught?.data, t('saveFailed')))
        } finally {
          clearBusy(key)
        }
      }, [drafts, t])

      return h('div', { className: 'ckctl-root' }, [
        h('style', { key: 'css', dangerouslySetInnerHTML: { __html: CSS } }),
        h('header', { key: 'head', className: 'ckctl-head' }, [
          h('h1', { key: 'title' }, t('title')),
          h('p', { key: 'hint' }, t('hint')),
        ]),
        error ? h('p', { key: 'error', className: 'ckctl-status', role: 'alert' }, error) : null,
        loadError && !loading
          ? h('button', { key: 'retry', type: 'button', className: 'ckctl-retry', onClick: () => { void load() } }, t('retry'))
          : null,
        notice ? h('p', { key: 'notice', className: 'ckctl-ok', role: 'status' }, notice) : null,
        loading
          ? h('p', { key: 'loading', className: 'ckctl-empty' }, t('loading'))
          : h('div', { key: 'list', className: 'ckctl-list' }, modules.map(module => {
            const isOpen = expanded === module.id
            const options = module.options ?? []
            const nameId = `ckctl-name-${module.id}`
            return h('section', {
              key: module.id,
              className: 'ckctl-section',
              'data-enabled': module.enabled ? 'true' : 'false',
              'aria-labelledby': nameId,
            }, [
              h('div', { key: 'top', className: 'ckctl-card-top' }, [
                h('span', { key: 'badge', className: 'ckctl-badge' },
                  module.enabled ? t('enabled') : t('disabled')),
                h(Switch, {
                  key: 'switch',
                  checked: !!module.enabled,
                  disabled: busy.has(module.id) || !!module.readOnlyReason,
                  label: t(module.enabled ? 'disable' : 'enable', { name: module.name }),
                  onChange: () => { void toggle(module, !module.enabled) },
                }),
              ]),
              h('div', { key: 'main', className: 'ckctl-card-main' }, [
                h('div', { key: 'name', id: nameId, className: 'ckctl-name' }, module.name),
                h('div', { key: 'desc', className: 'ckctl-desc' }, module.description),
                module.readOnlyReason
                  ? h('div', { key: 'readonly', className: 'ckctl-readonly' },
                    `${t('readOnly')} · ${readOnlyText(t, module.readOnlyReason)}`)
                  : null,
              ]),
              h('button', {
                key: 'more',
                type: 'button',
                className: 'ckctl-more',
                'aria-expanded': isOpen ? 'true' : 'false',
                'aria-label': `${t('settings')} — ${isOpen ? t('collapse') : t('expand')}`,
                onClick: () => setExpanded(isOpen ? null : module.id),
              }, [
                h('span', { key: 'caret', className: 'ckctl-more-caret' }, isOpen ? '▾' : '▸'),
                h('span', { key: 'label' }, t('settings')),
              ]),
              isOpen
                ? h('div', { key: 'options', className: 'ckctl-options' }, options.length === 0
                  ? h('div', { key: 'none', className: 'ckctl-none' }, t('noOptions'))
                  : options.map(option => {
                    const draftKey = `${module.id}:${option.key}`
                    return h('div', { key: option.key, className: 'ckctl-option' }, [
                      h('div', { key: 'label', className: 'ckctl-option-label' }, option.label),
                      h('div', { key: 'desc', className: 'ckctl-option-desc' }, option.description || ''),
                      h('div', { key: 'row', className: 'ckctl-option-row' }, [
                        h('input', {
                          key: 'input',
                          className: 'ckctl-input',
                          type: option.type === 'number' ? 'number' : 'text',
                          min: option.min,
                          max: option.max,
                          step: option.step,
                          value: drafts[draftKey] ?? String(option.value ?? option.default ?? ''),
                          'aria-label': option.label,
                          onChange: event => setDrafts(prev => ({ ...prev, [draftKey]: event.target.value })),
                        }),
                        h('button', {
                          key: 'save',
                          type: 'button',
                          className: 'ckctl-save',
                          disabled: busy.has(draftKey),
                          onClick: () => { void saveOption(module, option) },
                        }, busy.has(draftKey) ? t('saving') : t('save')),
                      ]),
                    ])
                  }))
                : null,
            ])
          })),
      ])
    }

    return {
      inject: ['slots', 'layout', 'locale'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, { en: DICT.en, zh: DICT.zh }))

        const t = ctx.locale.bind(NS)
        const PanelView = () => h(Panel, { t })
        const label = () => t('title')

        ctx.slots.inject('main', () => ctx.slots.register({
          name: 'main',
          key: PANEL_KEY,
          locale: NS,
        }, PanelView))
        ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
          name: 'sidebar.panellist',
          id: PANEL_KEY,
          order: 25,
          label,
          locale: NS,
        }, PanelIcon))
      },
    }
  },
})
