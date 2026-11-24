/**
 * Client half of the ZhanJH的插件包 control panel.
 *
 * Registers a sidebar entry at `sidebar.panellist` and its view at the `main`
 * keyed slot. The view is hierarchical: one section per subpackage, with that
 * package's own options nested underneath its switch.
 */
window.__ModuleLoader__.load({
  id: '@local/ck-control',
  factory(require) {
    const React = require('react')
    const { useEffect, useState, useCallback } = React
    const h = React.createElement

    const PANEL_KEY = 'ck-control'
    const API = '/ck-suite/modules'

    const CSS = `
.ckctl-root{display:flex;flex-direction:column;gap:14px;padding:20px 22px 32px;height:100%;box-sizing:border-box;overflow:auto;color:var(--dsw-alias-label-primary,#e6e6e6)}
.ckctl-head h1{margin:0 0 6px;font-size:18px;font-weight:600}
.ckctl-head p{margin:0;font-size:12px;line-height:1.6;color:var(--dsw-alias-label-secondary,#9aa0aa)}
.ckctl-status{margin:0;font-size:12px;color:var(--dsw-alias-state-error-primary,#ff8b8b)}
.ckctl-ok{margin:0;font-size:12px;color:var(--dsw-alias-state-success-primary,#79d3a4)}
.ckctl-empty{font-size:12px;color:var(--dsw-alias-label-secondary,#9aa0aa)}
.ckctl-list{display:flex;flex-direction:column;gap:8px}
.ckctl-section{border:1px solid var(--dsw-alias-border-l1,rgba(255,255,255,.12));border-radius:var(--dsw-radius-md,6px);background:var(--dsw-alias-bg-layer-1,rgba(255,255,255,.04));overflow:hidden}
.ckctl-section-head{display:flex;align-items:center;gap:10px;padding:10px 12px}
.ckctl-caret{width:18px;height:18px;padding:0;border:0;background:transparent;color:var(--dsw-alias-label-secondary,#9aa0aa);cursor:pointer;font-size:12px}
.ckctl-meta{flex:1;min-width:0}
.ckctl-name{font-size:13px;font-weight:500}
.ckctl-desc{margin-top:3px;font-size:11px;line-height:1.5;color:var(--dsw-alias-label-secondary,#9aa0aa)}
.ckctl-options{padding:2px 12px 12px 40px;border-top:1px solid var(--dsw-alias-border-l1,rgba(255,255,255,.08))}
.ckctl-option{padding:10px 0 0}
.ckctl-option-label{font-size:12px;font-weight:500}
.ckctl-option-desc{margin-top:3px;font-size:11px;line-height:1.5;color:var(--dsw-alias-label-secondary,#9aa0aa)}
.ckctl-option-row{display:flex;align-items:center;gap:8px;margin-top:8px}
.ckctl-input{width:86px;padding:5px 7px;border:1px solid var(--dsw-alias-border-l2,rgba(255,255,255,.2));border-radius:var(--dsw-radius-sm,4px);background:var(--dsw-alias-bg-base,transparent);color:inherit;font:inherit;font-size:12px}
.ckctl-save{padding:5px 10px;border:0;border-radius:var(--dsw-radius-sm,4px);background:var(--dsw-alias-brand-primary,#4f7cff);color:#fff;cursor:pointer;font-size:11px}
.ckctl-save[disabled]{opacity:.5;cursor:default}
.ckctl-none{font-size:11px;color:var(--dsw-alias-label-secondary,#9aa0aa);padding-top:8px}
.ckctl-switch{position:relative;flex:0 0 auto;width:34px;height:20px;border:0;border-radius:999px;padding:0;cursor:pointer;background:var(--dsw-alias-border-l2,rgba(255,255,255,.2));transition:background .15s}
.ckctl-switch[aria-checked="true"]{background:var(--dsw-alias-brand-primary,#4f7cff)}
.ckctl-switch[disabled]{opacity:.5;cursor:default}
.ckctl-knob{position:absolute;top:3px;left:3px;width:14px;height:14px;border-radius:50%;background:#fff;transition:transform .15s}
.ckctl-switch[aria-checked="true"] .ckctl-knob{transform:translateX(14px)}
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
      const color = active ? 'var(--dsw-alias-label-primary)' : 'var(--dsw-alias-label-secondary)'
      return h('svg', {
        viewBox: '0 0 64 64', width: edge, height: edge,
        style: { display: 'block' }, 'aria-hidden': true,
      }, [
        h('rect', { key: 'a', x: 8, y: 12, width: 48, height: 40, rx: 8, fill: 'none', stroke: color, 'stroke-width': 5 }),
        h('circle', { key: 'b', cx: 22, cy: 32, r: 6, fill: color }),
        h('path', { key: 'c', d: 'M34 32h14M34 24h14M34 40h9', stroke: color, 'stroke-width': 4, 'stroke-linecap': 'round' }),
      ])
    }

    function Panel() {
      const [modules, setModules] = useState([])
      const [loading, setLoading] = useState(true)
      const [error, setError] = useState('')
      const [notice, setNotice] = useState('')
      const [busy, setBusy] = useState('')
      const [expanded, setExpanded] = useState(null)
      const [drafts, setDrafts] = useState({})

      const load = useCallback(async () => {
        setLoading(true)
        setError('')
        try {
          const response = await fetch(API, { credentials: 'same-origin' })
          const data = await response.json()
          if (!data.ok) throw new Error(data.error || 'Failed to load modules')
          const list = Array.isArray(data.modules) ? data.modules : []
          setModules(list)
          const next = {}
          for (const module of list) {
            for (const option of module.options ?? []) next[`${module.id}:${option.key}`] = String(option.value ?? option.default ?? '')
          }
          setDrafts(next)
        } catch (cause) {
          setError(cause instanceof Error ? cause.message : String(cause))
        } finally {
          setLoading(false)
        }
      }, [])

      useEffect(() => { void load() }, [load])

      const toggle = useCallback(async (module, next) => {
        setBusy(module.id)
        setError('')
        setNotice('')
        const previous = modules
        setModules(items => items.map(item => item.id === module.id ? { ...item, enabled: next } : item))
        try {
          const response = await fetch(API, {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ id: module.id, enabled: next }),
          })
          const data = await response.json()
          if (!data.ok) throw new Error(data.error || `Apply returned ${data.application || 'failed'}`)
        } catch (cause) {
          setModules(previous)
          setError(cause instanceof Error ? cause.message : String(cause))
        } finally {
          setBusy('')
        }
      }, [modules])

      const saveOption = useCallback(async (module, option) => {
        const key = `${module.id}:${option.key}`
        const raw = drafts[key]
        setBusy(key)
        setError('')
        setNotice('')
        try {
          const response = await fetch(API, {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ id: module.id, option: option.key, value: option.type === 'number' ? Number(raw) : raw }),
          })
          const data = await response.json()
          if (!data.ok) throw new Error(data.error || 'Option was not saved')
          setModules(items => items.map(item => item.id === module.id
            ? { ...item, options: (item.options ?? []).map(o => o.key === option.key ? { ...o, value: data.value } : o) }
            : item))
          setNotice(`${option.label} 已保存`)
        } catch (cause) {
          setError(cause instanceof Error ? cause.message : String(cause))
        } finally {
          setBusy('')
        }
      }, [drafts])

      return h('div', { className: 'ckctl-root' }, [
        h('style', { key: 'css', dangerouslySetInnerHTML: { __html: CSS } }),
        h('header', { key: 'head', className: 'ckctl-head' }, [
          h('h1', { key: 'title' }, 'ZhanJH的插件包'),
          h('p', { key: 'hint' }, '每个子包独立成组。展开后设置该子包自己的选项。开关与设置都会写入当前 profile，重启后保留。'),
        ]),
        error ? h('p', { key: 'error', className: 'ckctl-status', role: 'alert' }, error) : null,
        notice ? h('p', { key: 'notice', className: 'ckctl-ok', role: 'status' }, notice) : null,
        loading
          ? h('p', { key: 'loading', className: 'ckctl-empty' }, '正在读取子包状态…')
          : h('div', { key: 'list', className: 'ckctl-list' }, modules.map(module => {
            const isOpen = expanded === module.id
            const options = module.options ?? []
            return h('section', { key: module.id, className: 'ckctl-section' }, [
              h('div', { key: 'head', className: 'ckctl-section-head' }, [
                h('button', {
                  key: 'caret',
                  type: 'button',
                  className: 'ckctl-caret',
                  'aria-expanded': isOpen ? 'true' : 'false',
                  'aria-label': isOpen ? '收起' : '展开',
                  onClick: () => setExpanded(isOpen ? null : module.id),
                }, isOpen ? '▾' : '▸'),
                h('div', { key: 'meta', className: 'ckctl-meta' }, [
                  h('div', { key: 'name', className: 'ckctl-name' }, module.name),
                  h('div', { key: 'desc', className: 'ckctl-desc' }, module.description),
                ]),
                h(Switch, {
                  key: 'switch',
                  checked: !!module.enabled,
                  disabled: busy === module.id || !!module.readOnlyReason,
                  label: `${module.enabled ? '关闭' : '启用'}${module.name}`,
                  onChange: () => { void toggle(module, !module.enabled) },
                }),
              ]),
              isOpen
                ? h('div', { key: 'options', className: 'ckctl-options' }, options.length === 0
                  ? h('div', { key: 'none', className: 'ckctl-none' }, '这个子包没有独立设置项。')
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
                          disabled: busy === draftKey,
                          onClick: () => { void saveOption(module, option) },
                        }, busy === draftKey ? '保存中' : '保存'),
                      ]),
                    ])
                  }))
                : null,
            ])
          })),
      ])
    }

    return {
      inject: ['slots', 'layout'],
      apply(ctx) {
        ctx.slots.inject('main', () => ctx.slots.register({
          name: 'main',
          key: PANEL_KEY,
        }, Panel))
        ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
          name: 'sidebar.panellist',
          id: PANEL_KEY,
          order: 25,
          label: 'ZhanJH的插件包',
        }, PanelIcon))
      },
    }
  },
})
