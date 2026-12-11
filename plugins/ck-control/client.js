/**
 * Client half of the ZhanJH的插件包 settings panel.
 *
 * Registers a sidebar entry at `sidebar.panellist` and its view at the `main`
 * keyed slot. Settings render as a multi-level list: global settings first,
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
    const { useEffect, useState, useCallback, useSyncExternalStore } = React
    const h = React.createElement

    const NS = 'ck-control'
    const PANEL_KEY = 'ck-control'
    const API = '/ck-suite/modules'
    // Published by the model-quickpick Client module; the panel only reads it.
    const QUICK_PICKS = '__CK_MODEL_QUICKPICKS__'
    const MAX_QUICK_PICKS = 6

    // Module id -> merged root config key (kept in step with ck-control/index.js).
    const CONFIG_KEY_OF = {
      'turn-chime': 'turnChime', 'prompt-quickfill': 'promptQuickfill',
      'token-usage': 'tokenUsage',
      'skills-manager': 'skillsManager', 'mcp-console': 'mcpConsole',
      'skill-pack': 'skillPack', 'mcp-pack': 'mcpPack',
      'ps-inventory': 'psInventory', 'opening-injections': 'openingInjections',
      'model-selector-bigger': 'modelSelector', 'model-quickpick': 'modelQuickPick',
    }

    const DICT = {
      en: {
        title: 'Plugin bundle settings',
        hint: 'Settings are shown as a multi-level list. Global settings come first, followed by each plugin and its own settings. Changes are written to the current profile and survive a restart.',
        globalTitle: 'Global settings',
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
        pinsTitle: 'Quick model picks',
        pinsHint: 'Up to {max} pinned model + reasoning-effort combinations. They appear above the composer in a New Session only.',
        pinsUnavailable: 'The model catalog or the quick-pick module is not available. Enable this plugin first.',
        pinsDisabled: 'Temporarily off. Turn the switch above on to edit the pinned combinations.',
        pinsLoading: 'Loading the model catalog…',
        pinsCatalogFailed: 'The model catalog could not be loaded. Retry after reopening this panel.',
        pinsEmpty: 'No pinned combinations yet. Add one below.',
        pinsAdd: 'Add a combination',
        pinsSave: 'Save',
        pinsSaving: 'Saving',
        pinsReset: 'Discard changes',
        pinsUp: 'Move up',
        pinsDown: 'Move down',
        pinsRemove: 'Remove',
        pinsModel: 'Model',
        pinsEffort: 'Reasoning effort',
        pinsDefaultEffort: 'Model default',
        pinsMissing: 'This model is not available right now',
        pinsCount: '{count} / {max}',
        pinsFull: 'The list is full. Remove one before adding another.',
        pinsStale: 'The list was changed in another window and has been reloaded. Save again to keep this edit.',
        pinsSaveFailed: 'The pinned combinations were not saved. Please retry.',
        pinsStoreCorrupt: 'The sidecar file is unreadable, so nothing was written. Fix or remove the file, then reload.',
      },
      zh: {
        title: '插件包设置',
        hint: '设置按多级列表展示：先是全局设置，再是各插件及其设置项。开关与设置都会写入当前 profile，重启后保留。',
        globalTitle: '全局设置',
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
        pinsTitle: '模型快捷项',
        pinsHint: '最多固定 {max} 个「模型 + 思考强度」组合。只在新对话的输入框上方显示。',
        pinsUnavailable: '模型目录或快捷模型模块不可用。请先启用这个插件。',
        pinsDisabled: '当前已关闭。打开上面的开关后再编辑固定项。',
        pinsLoading: '正在加载模型目录…',
        pinsCatalogFailed: '模型目录加载失败。重新打开这个面板后重试。',
        pinsEmpty: '还没有固定项，先在下面添加一个。',
        pinsAdd: '添加一项',
        pinsSave: '保存',
        pinsSaving: '保存中',
        pinsReset: '撤销修改',
        pinsUp: '上移',
        pinsDown: '下移',
        pinsRemove: '删除',
        pinsModel: '模型',
        pinsEffort: '思考强度',
        pinsDefaultEffort: '模型默认',
        pinsMissing: '该模型当前不可用',
        pinsCount: '{count} / {max}',
        pinsFull: '已经有 {max} 项了，先删一项再添加。',
        pinsStale: '快捷模型已在其他窗口修改，已重新读取。请再保存一次。',
        pinsSaveFailed: '快捷模型未保存，请重试。',
        pinsStoreCorrupt: '存储文件无法解析，未做任何写入。修好或删除该文件后重新加载。',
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
.ckctl-pins-head{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:7px 10px 0}
.ckctl-pins-count{font-size:11px;color:var(--dsw-alias-label-secondary,#9aa0aa)}
.ckctl-pins-list{display:flex;flex-direction:column}
.ckctl-pins-row{display:flex;align-items:flex-start;justify-content:space-between;gap:12px}
.ckctl-pins-missing{font-size:11px;line-height:1.5;color:var(--dsw-alias-state-warn-primary,#e0b75a)}
.ckctl-pins-footer{display:flex;align-items:center;gap:8px;padding:8px 10px}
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
              module.editor === 'model-quickpicks'
                ? h(QuickPicksEditor, { key: 'editor', module, t })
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
     * The pinned model+effort editor. It owns no Host API of its own: the
     * model-quickpick Client module publishes the bridge, and this component
     * only renders and calls it, so neither bundle imports the other.
     * @param props - the panel module row, the bound translate, and nothing else.
     */
    function QuickPicksEditor(props) {
      const bridge = typeof window === 'undefined' ? undefined : window[QUICK_PICKS]
      if (bridge === undefined || bridge === null) {
        return h('div', { className: 'ckctl-nested' }, h(HintRow, { text: props.t('pinsUnavailable') }))
      }
      return h(QuickPicksBody, { module: props.module, t: props.t, bridge })
    }

    /** The editor body; hooks run unconditionally and the switches decide the view. */
    function QuickPicksBody({ module, t, bridge }) {
      const state = useSyncExternalStore(bridge.subscribe, bridge.getState)
      const [groups, setGroups] = useState(null)
      const [draft, setDraft] = useState(null)
      const [error, setError] = useState('')
      const [busy, setBusy] = useState(false)
      const [catalogFailed, setCatalogFailed] = useState(false)

      useEffect(() => {
        if (module.enabled) void bridge.ensure()
      }, [module.enabled, bridge])

      useEffect(() => {
        if (!module.enabled) return undefined
        let live = true
        setCatalogFailed(false)
        bridge.catalog().then(
          (value) => { if (live) setGroups(value.groups ?? []) },
          () => { if (live) setCatalogFailed(true) },
        )
        return () => { live = false }
      }, [module.enabled, bridge])

      // The stored list seeds the draft once; later edits stay until save/reset.
      useEffect(() => {
        if (state.status !== 'ready') return
        setDraft(current => current === null ? state.pins.map(pin => ({ ...pin })) : current)
      }, [state.status, state.pins])

      if (!module.enabled) {
        return h('div', { className: 'ckctl-nested' }, h(HintRow, { text: t('pinsDisabled') }))
      }

      const rows = draft ?? []
      const comparable = list => list.map(row => [row.provider, row.model, row.reasoningEffort ?? ''])
      const dirty = draft !== null && JSON.stringify(comparable(rows)) !== JSON.stringify(comparable(state.pins))

      const findEntry = (row) => {
        for (const group of groups ?? []) {
          for (const model of group.models) {
            if (group.id === row.provider && model.id === row.model) return { group, model }
          }
        }
        return null
      }
      const move = (index, delta) => {
        setDraft((current) => {
          const target = index + delta
          if (current === null || target < 0 || target >= current.length) return current
          const next = current.slice()
          const item = next[index]
          next[index] = next[target]
          next[target] = item
          return next
        })
      }
      const remove = (index) => {
        setDraft(current => current === null ? current : current.filter((_, at) => at !== index))
      }
      const add = () => {
        const head = groups?.[0]
        const first = head?.models?.[0]
        if (head === undefined || first === undefined) return
        setDraft((current) => {
          if (current === null || current.length >= MAX_QUICK_PICKS) return current
          return [...current, {
            id: `qp-${Date.now().toString(36)}-${current.length}`,
            provider: head.id,
            model: first.id,
          }]
        })
      }
      const reset = () => {
        setError('')
        setDraft(state.pins.map(pin => ({ ...pin })))
      }
      const save = () => {
        if (draft === null) return
        setBusy(true)
        setError('')
        const payload = draft.map(row => ({
          ...row.id === undefined ? {} : { id: row.id },
          provider: row.provider,
          model: row.model,
          ...row.reasoningEffort === undefined || row.reasoningEffort === ''
            ? {}
            : { reasoningEffort: row.reasoningEffort },
          ...row.label === undefined ? {} : { label: row.label },
        }))
        bridge.save(payload, state.revision).then((saved) => {
          setDraft(saved.pins.map(pin => ({ ...pin })))
        }, (caught) => {
          setError(caught?.code === 'stale-revision'
            ? t('pinsStale')
            : caught?.code === 'store-corrupt'
              ? t('pinsStoreCorrupt')
              : typeof caught?.publicMessage === 'string' && caught.publicMessage !== ''
                ? caught.publicMessage
                : t('pinsSaveFailed'))
          if (caught?.code === 'stale-revision') void bridge.refresh()
        }).then(() => { setBusy(false) }, () => { setBusy(false) })
      }

      const renderRow = (row, index) => {
        const found = findEntry(row)
        const reasoning = found === null ? undefined : found.model.reasoning
        const efforts = reasoning?.efforts ?? []
        const value = `${row.provider}::${row.model}`
        return h('div', { key: row.id ?? `row-${index}`, className: 'ckctl-row ckctl-option-row ckctl-pins-row' },
          h('div', { className: 'ckctl-row-main' },
            h('div', { className: 'ckctl-option-controls' },
              h('select', {
                className: 'ckctl-select',
                value,
                'aria-label': t('pinsModel'),
                onChange: (event) => {
                  const [provider, model] = event.target.value.split('::')
                  setDraft(current => current === null ? current : current.map((item, at) => at === index
                    ? { ...item, provider, model, reasoningEffort: undefined }
                    : item))
                },
              },
                found === null
                  ? h('option', { value }, row.label ?? `${row.provider} / ${row.model}`)
                  : null,
                (groups ?? []).map(group => h('optgroup', { key: group.id, label: group.name },
                  group.models.map(model => h('option', {
                    key: `${group.id}::${model.id}`,
                    value: `${group.id}::${model.id}`,
                  }, model.name))))),
              h('select', {
                className: 'ckctl-select',
                value: row.reasoningEffort ?? '',
                'aria-label': t('pinsEffort'),
                disabled: efforts.length === 0,
                onChange: (event) => {
                  const next = event.target.value
                  setDraft(current => current === null ? current : current.map((item, at) => {
                    if (at !== index) return item
                    if (next === '') {
                      const copy = { ...item }
                      delete copy.reasoningEffort
                      return copy
                    }
                    return { ...item, reasoningEffort: next }
                  }))
                },
              },
                h('option', { value: '' }, t('pinsDefaultEffort')),
                efforts.map(level => h('option', { key: level.id, value: level.id }, level.name)))),
            found === null
              ? h('span', { className: 'ckctl-pins-missing' }, t('pinsMissing'))
              : null),
          h('div', { className: 'ckctl-row-actions' },
            h('button', {
              type: 'button', className: 'ckctl-btn',
              disabled: index === 0, 'aria-label': t('pinsUp'),
              onClick: () => { move(index, -1) },
            }, '↑'),
            h('button', {
              type: 'button', className: 'ckctl-btn',
              disabled: index === rows.length - 1, 'aria-label': t('pinsDown'),
              onClick: () => { move(index, 1) },
            }, '↓'),
            h('button', {
              type: 'button', className: 'ckctl-btn',
              'aria-label': t('pinsRemove'),
              onClick: () => { remove(index) },
            }, '×')))
      }

      return h('div', { className: 'ckctl-nested' },
        h('div', { className: 'ckctl-pins-head' },
          h('span', { className: 'ckctl-option-label' }, t('pinsTitle')),
          h('span', { className: 'ckctl-pins-count' },
            t('pinsCount', { count: String(rows.length), max: String(MAX_QUICK_PICKS) }))),
        h('div', { className: 'ckctl-pins-head' },
          h('span', { className: 'ckctl-row-desc' },
            t('pinsHint', { max: String(MAX_QUICK_PICKS) }))),
        error === '' ? null : h('p', { className: 'ckctl-pins-missing', role: 'alert' }, error),
        catalogFailed ? h(HintRow, { text: t('pinsCatalogFailed') }) : null,
        draft === null
          ? h(HintRow, { text: t('pinsLoading') })
          : rows.length === 0
            ? h(HintRow, { text: t('pinsEmpty') })
            : h('div', { className: 'ckctl-pins-list' }, rows.map(renderRow)),
        h('div', { className: 'ckctl-pins-footer' },
          h('button', {
            type: 'button', className: 'ckctl-btn',
            disabled: busy || draft === null || groups === null || groups.length === 0
              || rows.length >= MAX_QUICK_PICKS,
            onClick: add,
          }, t('pinsAdd')),
          h('button', {
            type: 'button', className: 'ckctl-btn ckctl-btn-primary',
            disabled: busy || !dirty,
            onClick: save,
          }, busy ? t('pinsSaving') : t('pinsSave')),
          h('button', {
            type: 'button', className: 'ckctl-btn',
            disabled: busy || !dirty,
            onClick: reset,
          }, t('pinsReset')),
          rows.length >= MAX_QUICK_PICKS
            ? h('span', { className: 'ckctl-row-meta' }, t('pinsFull', { max: String(MAX_QUICK_PICKS) }))
            : null))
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
