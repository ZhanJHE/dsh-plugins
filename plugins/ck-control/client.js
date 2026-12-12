/**
 * Client half of the ZhanJH的插件包 options panel.
 *
 * Registers a sidebar entry at `sidebar.panellist` and its view at the `main`
 * keyed slot. Options render as a multi-level list: global options first,
 * then each plugin row with its own switch and its settings nested underneath.
 * Nothing collapses.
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
    const SA_API = '/ck-suite/subagent-model'

    // Module id -> merged root config key (kept in step with ck-control/index.js).
    const CONFIG_KEY_OF = {
      'turn-chime': 'turnChime', 'prompt-quickfill': 'promptQuickfill',
      'token-usage': 'tokenUsage',
      'skills-manager': 'skillsManager', 'mcp-console': 'mcpConsole',
      'skill-pack': 'skillPack', 'mcp-pack': 'mcpPack',
      'ps-inventory': 'psInventory', 'opening-injections': 'openingInjections',
      'subagent-model': 'subagentModel',
    }

    const DICT = {
      en: {
        title: 'Plugin bundle options',
        hint: 'Options are shown as a multi-level list. Global options come first, followed by each plugin and its own settings. Changes are written to the current profile and survive a restart.',
        globalTitle: 'Global options',
        loadFailed: 'Subpackage status could not be loaded. Please retry.',
        mountFailed: 'Did not mount: {detail}',
        applyFailed: 'The change was not applied. Please retry.',
        saveFailed: 'The setting was not saved. Please retry.',
        retry: 'Retry',
        restartRequired: '{name} will take effect after a restart.',
        saved: '{name} saved',
        loading: 'Loading subpackage status…',
        enabled: 'Enabled',
        disabled: 'Disabled',
        readOnly: 'Switch read-only',
        readOnlyManagement: 'Controlled by a higher-priority profile setting. Change it on the Plugins page.',
        readOnlyUnaddressable: 'This row cannot be switched from this panel.',
        readOnlyGeneric: 'This switch is locked in the current profile.',
        disable: 'Turn off {name}',
        enable: 'Turn on {name}',
        saving: 'Saving',
        save: 'Save',
        updateTitle: 'Plugin suite update',
        updateCurrent: 'Installed: {version}',
        updateLatest: 'Available: {version}',
        updateUpToDate: 'Up to date',
        updateLinkMode: 'Local-link install: updating from GitHub is unavailable. Reinstall from a pinned GitHub version first.',
        updateApply: 'Update to {version}',
        updateApplyConfirm: 'Confirm update',
        updateApplying: 'Updating',
        updateRestart: 'Update saved. Restart DSH to load it.',
        updateApplied: 'Updated to {version}.',
        updateFailed: 'The update did not apply. Please retry.',
        updateErrTimeout: 'Update check timed out.',
        updateErrHttp: 'Update check failed (HTTP {status}).',
        updateErrIndex: 'The remote version index is invalid.',
        updateErrGeneric: 'Update check failed.',
        saTitle: 'Subagent model',
        saHint: 'Every subagent (spawn and fork) uses the pinned model and reasoning effort. Delegation tool schemas stay unchanged.',
        saEnable: 'Override subagent model',
        saProvider: 'Provider',
        saModel: 'Model',
        saEffort: 'Reasoning effort',
        saDefaultEffort: 'Model default',
        saLoading: 'Loading the subagent model pin…',
        saLoadFailed: 'The subagent model pin or catalog could not be loaded. Reopen this panel to retry.',
        saDisabled: 'Feature is off. Turn the switch above on to edit the pin.',
        saMissing: 'The pinned route is not in the current catalog.',
        saSaved: 'Subagent model saved.',
        saSynced: '{count} live subagent(s) synced.',
        saSaveFailed: 'The subagent model pin was not saved. Please retry.',
        saSelectProvider: 'Select a provider',
        saSelectModel: 'Select a model',
      },
      zh: {
        title: '插件包选项',
        hint: '选项按多级列表展示：先是全局选项，再是各插件及其设置项。开关与设置都会写入当前 profile，重启后保留。',
        globalTitle: '全局选项',
        loadFailed: '无法读取子包状态，请重试。',
        mountFailed: '装载失败：{detail}',
        applyFailed: '开关未生效，请重试。',
        saveFailed: '设置未保存，请重试。',
        retry: '重试',
        restartRequired: '{name} 已修改，重启后生效。',
        saved: '{name} 已保存',
        loading: '正在读取子包状态…',
        enabled: '已启用',
        disabled: '已停用',
        readOnly: '开关只读',
        readOnlyManagement: '由更高优先级的配置控制，请在插件管理页修改。',
        readOnlyUnaddressable: '这一行无法在本面板切换。',
        readOnlyGeneric: '当前配置锁定了这个开关。',
        disable: '关闭{name}',
        enable: '启用{name}',
        saving: '保存中',
        save: '保存',
        updateTitle: '插件包更新',
        updateCurrent: '已安装：{version}',
        updateLatest: '可更新到：{version}',
        updateUpToDate: '已是最新版本',
        updateLinkMode: '当前是本地链接安装，无法从 GitHub 更新。请先用固定 commit 的 GitHub 版本重新安装。',
        updateApply: '更新到 {version}',
        updateApplyConfirm: '确认更新',
        updateApplying: '更新中',
        updateRestart: '更新已保存，重启 DSH 后生效。',
        updateApplied: '已更新到 {version}。',
        updateFailed: '更新未生效，请重试。',
        updateErrTimeout: '检查更新超时。',
        updateErrHttp: '检查更新失败（HTTP {status}）。',
        updateErrIndex: '远端版本索引无效。',
        updateErrGeneric: '检查更新失败。',
        saTitle: '子代理模型',
        saHint: '所有子代理（含 fork）固定使用指定的模型与思考强度；模型侧委派工具接口不变。',
        saEnable: '启用子代理模型覆写',
        saProvider: '提供商',
        saModel: '模型',
        saEffort: '思考强度',
        saDefaultEffort: '模型默认',
        saLoading: '正在读取子代理模型配置…',
        saLoadFailed: '子代理模型配置或模型目录加载失败。重新打开本面板后重试。',
        saDisabled: '功能已关闭。打开上面的开关后再编辑固定路由。',
        saMissing: '当前固定的路由不在模型目录中。',
        saSaved: '子代理模型已保存。',
        saSynced: '已同步 {count} 个运行中子代理。',
        saSaveFailed: '子代理模型未保存，请重试。',
        saSelectProvider: '选择提供商',
        saSelectModel: '选择模型',
      },
    }

    const READ_ONLY_KEY = {
      'management-required': 'readOnlyManagement',
      unaddressable: 'readOnlyUnaddressable',
    }

    const UPDATE_ERRORS = {
      timeout: 'updateErrTimeout',
      invalid_index: 'updateErrIndex',
    }

    function updateErrorText(t, code) {
      if (typeof code === 'string' && code.startsWith('http_')) return t('updateErrHttp', { status: code.slice(5) })
      return t(UPDATE_ERRORS[code] ?? 'updateErrGeneric')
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
.ckctl-group-title{margin:2px 0 4px;font-size:12px;font-weight:600;color:var(--dsw-alias-label-secondary,#9aa0aa)}
.ckctl-list{display:flex;flex-direction:column}
.ckctl-row{display:flex;align-items:flex-start;justify-content:space-between;gap:12px;padding:9px 12px;border-bottom:1px solid var(--dsw-alias-border-l1,rgba(255,255,255,.08))}
.ckctl-row-main{display:flex;flex-direction:column;gap:3px;min-width:0}
.ckctl-row-label{font-size:13px;font-weight:600;line-height:1.4}
.ckctl-row-badge{font-size:11px;line-height:1.4;color:var(--dsw-alias-label-secondary,#9aa0aa)}
.ckctl-row-desc{font-size:11px;line-height:1.5;color:var(--dsw-alias-label-secondary,#9aa0aa)}
.ckctl-row-meta{font-size:11px;line-height:1.5;color:var(--dsw-alias-label-secondary,#9aa0aa)}
.ckctl-row-warn{font-size:11px;line-height:1.5;color:var(--dsw-alias-state-warn-primary,#e0b75a)}
.ckctl-row-actions{display:flex;align-items:center;gap:8px;flex:none}
.ckctl-nested{margin-left:18px;border-left:1px solid var(--dsw-alias-border-l1,rgba(255,255,255,.12))}
.ckctl-option-row{padding:7px 10px}
.ckctl-option-label{font-size:12px;font-weight:500;line-height:1.4}
.ckctl-option-controls{display:flex;align-items:center;gap:6px}
.ckctl-input{width:86px;padding:5px 7px;border:1px solid var(--dsw-alias-border-l2,rgba(255,255,255,.2));border-radius:4px;background:var(--dsw-alias-bg-base,transparent);color:inherit;font:inherit;font-size:12px}
.ckctl-btn{padding:5px 10px;border:1px solid var(--dsw-alias-border-l2,rgba(255,255,255,.2));border-radius:4px;background:transparent;color:var(--dsw-alias-label-primary,#e6e6e6);cursor:pointer;font:inherit;font-size:11px}
.ckctl-btn[disabled]{opacity:.5;cursor:default}
.ckctl-btn-primary{background:var(--dsw-alias-brand-primary,#4f7cff);color:var(--dsw-alias-bg-base,#1f2024);border-color:transparent}
.ckctl-row button:focus-visible,.ckctl-row input:focus-visible{outline:var(--dsw-focus-ring-width,2px) solid var(--dsw-focus-ring-color,var(--dsw-alias-brand-primary,#4f7cff));outline-offset:1px}
.ckctl-retry{align-self:flex-start;padding:5px 10px;border:1px solid var(--dsw-alias-border-l2,rgba(255,255,255,.2));border-radius:4px;background:transparent;color:var(--dsw-alias-label-primary,#e6e6e6);cursor:pointer;font:inherit;font-size:11px}
.ckctl-switch{position:relative;flex:0 0 auto;width:34px;height:20px;box-sizing:border-box;border:1px solid var(--dsw-alias-label-secondary,#9aa0aa);border-radius:999px;padding:0;cursor:pointer;background:var(--dsw-alias-bg-layer-2,rgba(128,128,128,.35));transition:background .15s}
.ckctl-switch[aria-checked="true"]{background:var(--dsw-alias-brand-primary,#4f7cff);border-color:var(--dsw-alias-brand-primary,#4f7cff)}
.ckctl-switch[disabled]{opacity:.5;cursor:default}
.ckctl-knob{position:absolute;top:3px;left:3px;width:14px;height:14px;border-radius:50%;background:var(--dsw-alias-label-secondary,#9aa0aa);transition:transform .15s,background .15s}
.ckctl-switch[aria-checked="true"] .ckctl-knob{transform:translateX(14px);background:var(--dsw-alias-bg-base,#1f2024)}
.ckctl-select{max-width:220px;padding:5px 7px;border:1px solid var(--dsw-alias-border-l2,rgba(255,255,255,.2));border-radius:4px;background:var(--dsw-alias-bg-base,transparent);color:inherit;font:inherit;font-size:12px}
.ckctl-sa-head{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:7px 10px 0}
.ckctl-sa-footer{display:flex;align-items:center;gap:8px;padding:8px 10px}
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
      const [drafts, setDrafts] = useState({})
      const [update, setUpdate] = useState(null)
      const [updateBusy, setUpdateBusy] = useState('')
      const [confirmUpdate, setConfirmUpdate] = useState(false)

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
          setUpdate(data.update ?? null)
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
          } else {
            // Keep the merged Client factory's flags in step with the Host
            // config before the HMR reload swaps the factory.
            const flagKey = CONFIG_KEY_OF[module.id]
            if (flagKey !== undefined && typeof window.__CK_SET_FLAGS__ === 'function') {
              window.__CK_SET_FLAGS__({ [flagKey]: next })
            }
            if (data.needsRestart) setNotice(t('restartRequired', { name: module.name }))
          }
        } catch {
          revert()
          setError(t('applyFailed'))
        } finally {
          clearBusy(module.id)
        }
      }, [t])

      // `value` is supplied by switch rows; text and number rows read their draft.
      const saveOption = useCallback(async (module, option, value) => {
        const key = `${module.id}:${option.key}`
        const raw = value !== undefined ? value : drafts[key]
        markBusy(key)
        setError('')
        setLoadError(false)
        setNotice('')
        try {
          const response = await fetch(API, {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
              id: module.id,
              option: option.key,
              value: option.type === 'number' ? Number(raw) : raw,
            }),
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

      const requestUpdate = useCallback(async action => {
        setUpdateBusy(action)
        setError('')
        setNotice('')
        setConfirmUpdate(false)
        try {
          const response = await fetch('/ck-suite/update', {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ action }),
          })
          const data = await response.json()
          if (!data.ok) throw Object.assign(new Error('request rejected'), { data })
          setUpdate(data.update ?? update)
          if (data.needsRestart) setNotice(t('updateRestart'))
          else setNotice(t('updateApplied', { version: data.update?.current ?? '' }))
        } catch (caught) {
          setError(publicError(caught?.data, t('updateFailed')))
        } finally {
          setUpdateBusy('')
        }
      }, [t, update])

      return h('div', { className: 'ckctl-root' }, [
        h('style', { key: 'css', dangerouslySetInnerHTML: { __html: CSS } }),
        h('header', { key: 'head', className: 'ckctl-head' }, [
          h('h1', { key: 'title' }, t('title')),
          h('p', { key: 'hint' }, t('hint')),
        ]),
        error
          ? h('p', { key: 'error', className: 'ckctl-status', role: 'alert' }, error)
          : notice
            ? h('p', { key: 'notice', className: 'ckctl-ok', role: 'status' }, notice)
            : null,
        loadError && !loading
          ? h('button', { key: 'retry', type: 'button', className: 'ckctl-retry', onClick: () => { void load() } }, t('retry'))
          : null,
        h('section', { key: 'global', className: 'ckctl-group' }, [
          h('h2', { key: 'title', className: 'ckctl-group-title' }, t('globalTitle')),
          h('div', { key: 'update', className: 'ckctl-row ckctl-global-row' }, [
            h('div', { key: 'main', className: 'ckctl-row-main' }, [
              h('span', { key: 'label', className: 'ckctl-row-label' }, t('updateTitle')),
              h('span', { key: 'current', className: 'ckctl-row-meta' },
                t('updateCurrent', { version: update?.current ?? '—' })),
              update?.latest
                ? h('span', { key: 'latest', className: 'ckctl-row-meta' }, t('updateLatest', { version: update.latest }))
                : h('span', { key: 'latest', className: 'ckctl-row-meta' }, t('updateUpToDate')),
              update?.sourceKind === 'link' || update?.updatable === false
                ? h('span', { key: 'mode', className: 'ckctl-row-warn' }, t('updateLinkMode'))
                : null,
              update?.error
                ? h('span', { key: 'error', className: 'ckctl-row-warn', role: 'alert' }, updateErrorText(t, update.error))
                : null,
            ]),
            h('div', { key: 'actions', className: 'ckctl-row-actions' }, [
              update?.latest && update?.updatable === true && update?.sourceKind === 'git'
                ? h('button', {
                  key: 'apply',
                  type: 'button',
                  className: 'ckctl-btn',
                  disabled: updateBusy !== '',
                  onClick: () => {
                    if (!confirmUpdate) { setConfirmUpdate(true); return }
                    void requestUpdate('apply')
                  },
                }, confirmUpdate
                  ? t('updateApplyConfirm')
                  : updateBusy === 'apply' ? t('updateApplying') : t('updateApply', { version: update.latest }))
                : null,
            ]),
          ]),
        ]),
        loading
          ? h('p', { key: 'loading', className: 'ckctl-empty' }, t('loading'))
          : h('div', { key: 'list', className: 'ckctl-list', role: 'list' }, modules.map(module => {
            const options = module.options ?? []
            return h('div', { key: module.id, className: 'ckctl-module' }, [
              h('div', { key: 'row', className: 'ckctl-row ckctl-module-row', role: 'listitem' }, [
                h('div', { key: 'main', className: 'ckctl-row-main' }, [
                  h('span', { key: 'name', className: 'ckctl-row-label' }, module.name),
                  h('span', { key: 'desc', className: 'ckctl-row-desc' }, module.description),
                  module.readOnlyReason
                    ? h('span', { key: 'readonly', className: 'ckctl-row-warn' },
                      `${t('readOnly')} · ${readOnlyText(t, module.readOnlyReason)}`)
                    : null,
                  module.loadError
                    ? h('span', { key: 'mount-error', className: 'ckctl-row-warn' },
                      t('mountFailed', { detail: module.loadError.detail }))
                    : null,
                ]),
                h('div', { key: 'actions', className: 'ckctl-row-actions' }, [
                  h('span', { key: 'badge', className: 'ckctl-row-badge' },
                    module.enabled ? t('enabled') : t('disabled')),
                  h(Switch, {
                    key: 'switch',
                    checked: !!module.enabled,
                    disabled: busy.has(module.id) || !!module.readOnlyReason,
                    label: t(module.enabled ? 'disable' : 'enable', { name: module.name }),
                    onChange: () => { void toggle(module, !module.enabled) },
                  }),
                ]),
              ]),
              options.length === 0 ? null : h('div', { key: 'options', className: 'ckctl-nested', role: 'list' }, options.map(option => {
                const draftKey = `${module.id}:${option.key}`
                const control = option.type === 'boolean'
                  ? h(Switch, {
                    key: 'switch',
                    checked: option.value === true,
                    disabled: busy.has(draftKey),
                    label: option.value === true
                      ? t('disable', { name: option.label })
                      : t('enable', { name: option.label }),
                    onChange: () => { void saveOption(module, option, option.value !== true) },
                  })
                  : h('div', { key: 'controls', className: 'ckctl-option-controls' }, [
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
                      className: 'ckctl-btn ckctl-btn-primary',
                      disabled: busy.has(draftKey),
                      onClick: () => { void saveOption(module, option) },
                    }, busy.has(draftKey) ? t('saving') : t('save')),
                  ])
                return h('div', { key: option.key, className: 'ckctl-row ckctl-option-row', role: 'listitem' }, [
                  h('div', { key: 'main', className: 'ckctl-row-main' }, [
                    h('span', { key: 'label', className: 'ckctl-option-label' }, option.label),
                    option.description
                      ? h('span', { key: 'desc', className: 'ckctl-row-desc' }, option.description)
                      : null,
                  ]),
                  h('div', { key: 'actions', className: 'ckctl-row-actions' }, control),
                ])
              })),
              module.editor === 'subagent-model'
                ? h(SubagentModelEditor, { key: 'editor', module, t })
                : null,
            ])
          })),
      ])
    }

    /** One explanatory line inside the nested list. */
    function HintRow({ text }) {
      return h('div', { className: 'ckctl-row ckctl-option-row' },
        h('div', { className: 'ckctl-row-main' },
          h('span', { className: 'ckctl-row-desc' }, text)))
    }

    /**
     * The subagent model pin editor. Talks to the subagent-model Host routes
     * directly; no Client bridge is involved because that module is Host-only.
     */
    function SubagentModelEditor({ module, t }) {
      const [pin, setPin] = useState(null)
      const [groups, setGroups] = useState(null)
      const [draft, setDraft] = useState(null)
      const [error, setError] = useState('')
      const [notice, setNotice] = useState('')
      const [busy, setBusy] = useState(false)
      const [loadFailed, setLoadFailed] = useState(false)

      useEffect(() => {
        if (!module.enabled) return undefined
        let live = true
        setLoadFailed(false)
        Promise.all([
          fetch(SA_API, { credentials: 'same-origin' }).then(response => response.json()),
          fetch(`${SA_API}/catalog`, { credentials: 'same-origin' }).then(response => response.json()),
        ]).then(([pinData, catalogData]) => {
          if (!live) return
          if (!pinData?.ok || !catalogData?.ok) { setLoadFailed(true); return }
          const next = {
            enabled: pinData.pin?.enabled === true,
            provider: pinData.pin?.provider ?? '',
            model: pinData.pin?.model ?? '',
            reasoningEffort: pinData.pin?.reasoningEffort ?? '',
          }
          setPin(next)
          setDraft(current => current === null ? next : current)
          setGroups(Array.isArray(catalogData.groups) ? catalogData.groups : [])
        }, () => { if (live) setLoadFailed(true) })
        return () => { live = false }
      }, [module.enabled])

      if (!module.enabled) {
        return h('div', { className: 'ckctl-nested' }, h(HintRow, { text: t('saDisabled') }))
      }
      if (loadFailed) {
        return h('div', { className: 'ckctl-nested' }, h(HintRow, { text: t('saLoadFailed') }))
      }
      if (draft === null || groups === null) {
        return h('div', { className: 'ckctl-nested' }, h(HintRow, { text: t('saLoading') }))
      }

      const group = groups.find(item => item.id === draft.provider)
      const model = group?.models.find(item => item.id === draft.model)
      const efforts = model?.efforts ?? []
      const missing = draft.enabled && draft.provider !== '' && draft.model !== ''
        && (group === undefined || model === undefined)
      const dirty = JSON.stringify(draft) !== JSON.stringify(pin)

      const save = () => {
        setBusy(true)
        setError('')
        setNotice('')
        fetch(SA_API, {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            action: 'save',
            enabled: draft.enabled,
            provider: draft.provider,
            model: draft.model,
            ...draft.reasoningEffort === '' ? {} : { reasoningEffort: draft.reasoningEffort },
          }),
        }).then(response => response.json()).then((data) => {
          if (!data?.ok) {
            setError(typeof data?.error === 'string' && data.error !== '' ? data.error : t('saSaveFailed'))
            return
          }
          const next = {
            enabled: data.pin?.enabled === true,
            provider: data.pin?.provider ?? '',
            model: data.pin?.model ?? '',
            reasoningEffort: data.pin?.reasoningEffort ?? '',
          }
          setPin(next)
          setDraft(next)
          setNotice(data.liveSynced > 0
            ? `${t('saSaved')} ${t('saSynced', { count: String(data.liveSynced) })}`
            : t('saSaved'))
        }, () => { setError(t('saSaveFailed')) }).then(() => { setBusy(false) }, () => { setBusy(false) })
      }

      return h('div', { className: 'ckctl-nested' },
        h('div', { className: 'ckctl-sa-head' },
          h('span', { className: 'ckctl-option-label' }, t('saTitle'))),
        h('div', { className: 'ckctl-sa-head' },
          h('span', { className: 'ckctl-row-desc' }, t('saHint'))),
        error === '' ? null : h('p', { className: 'ckctl-row-warn', role: 'alert' }, error),
        notice === '' ? null : h('p', { className: 'ckctl-ok', role: 'status' }, notice),
        h('div', { className: 'ckctl-row ckctl-option-row' },
          h('div', { className: 'ckctl-row-main' },
            h('span', { className: 'ckctl-option-label' }, t('saEnable'))),
          h('div', { className: 'ckctl-row-actions' },
            h(Switch, {
              checked: draft.enabled,
              disabled: busy,
              label: t('saEnable'),
              onChange: () => setDraft(current => ({ ...current, enabled: !current.enabled })),
            }))),
        h('div', { className: 'ckctl-row ckctl-option-row' },
          h('div', { className: 'ckctl-row-main' },
            h('div', { className: 'ckctl-option-controls' },
              h('select', {
                className: 'ckctl-select',
                value: draft.provider,
                'aria-label': t('saProvider'),
                disabled: busy || !draft.enabled,
                onChange: (event) => {
                  const provider = event.target.value
                  setDraft(current => ({ ...current, provider, model: '', reasoningEffort: '' }))
                },
              },
                h('option', { value: '' }, t('saSelectProvider')),
                groups.map(item => h('option', { key: item.id, value: item.id }, item.name))),
              h('select', {
                className: 'ckctl-select',
                value: draft.model,
                'aria-label': t('saModel'),
                disabled: busy || !draft.enabled || group === undefined,
                onChange: (event) => {
                  const nextModel = event.target.value
                  setDraft(current => ({ ...current, model: nextModel, reasoningEffort: '' }))
                },
              },
                h('option', { value: '' }, t('saSelectModel')),
                (group?.models ?? []).map(item => h('option', { key: item.id, value: item.id }, item.name))),
              h('select', {
                className: 'ckctl-select',
                value: draft.reasoningEffort,
                'aria-label': t('saEffort'),
                disabled: busy || !draft.enabled || efforts.length === 0,
                onChange: (event) => {
                  const effort = event.target.value
                  setDraft(current => ({ ...current, reasoningEffort: effort }))
                },
              },
                h('option', { value: '' }, t('saDefaultEffort')),
                efforts.map(level => h('option', { key: level.id, value: level.id }, level.name)))),
            missing ? h('span', { className: 'ckctl-row-warn' }, t('saMissing')) : null)),
        h('div', { className: 'ckctl-sa-footer' },
          h('button', {
            type: 'button',
            className: 'ckctl-btn ckctl-btn-primary',
            disabled: busy || !dirty || (draft.enabled && (draft.provider === '' || draft.model === '')),
            onClick: save,
          }, busy ? t('saving') : t('save'))))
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
