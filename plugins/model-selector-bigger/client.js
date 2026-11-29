/**
 * Model browser: replaces the composer's compact model menu with a large,
 * provider-organized browser window. Uses the shared per-session model
 * directory owned by dsh-client-ui-model-selection, so switching here is
 * reflected by /model and the host's other consumers.
 *
 * The browser renders in the root `shell.overlay` slot. The composer seat owns
 * only the trigger; both share one small snapshot store, so no DOM is written
 * outside a component and the shell owns the stacking order.
 */
window.__ModuleLoader__.load({
  id: '@local/model-selector-bigger',
  factory(require) {
    const React = require('react')
    const { useState, useEffect, useMemo, useCallback, useRef, useSyncExternalStore } = React
    const h = React.createElement

    const NS = 'model-selector-bigger'

    const DICT = {
      en: {
        loadingModels: 'Loading models…',
        selectModel: 'Select model',
        switchFailed: 'The model could not be changed. Please retry.',
        browser: 'Model browser',
        current: 'Current: ',
        noneSelected: 'None selected',
        close: 'Close',
        search: 'Search model name, ID or description…',
        gotIt: 'Got it',
        loadFailed: 'The model catalog could not be loaded. Please retry.',
        reload: 'Reload',
        providersFailed: 'Some providers failed to load: ',
        retry: 'Retry',
        providers: 'Providers',
        allModels: 'All models',
        loadingDirectory: 'Loading the model catalog…',
        noMatch: 'No matching models.',
        noModels: 'No models available.',
        modelCount: '{count} models',
        openBrowser: 'Open model browser, current {current}',
        effortFor: 'Set {effort} for {model}',
        selectWithEffort: 'Select {model} with {effort}',
      },
      zh: {
        loadingModels: '加载模型…',
        selectModel: '选择模型',
        switchFailed: '切换失败，请重试。',
        browser: '模型浏览器',
        current: '当前：',
        noneSelected: '未选择',
        close: '关闭',
        search: '搜索模型名称、ID 或描述…',
        gotIt: '知道了',
        loadFailed: '模型目录加载失败，请重试。',
        reload: '重新加载',
        providersFailed: '部分提供商加载失败：',
        retry: '重试',
        providers: '提供商',
        allModels: '全部模型',
        loadingDirectory: '正在加载模型目录…',
        noMatch: '没有匹配的模型。',
        noModels: '暂无可用模型。',
        modelCount: '{count} 个模型',
        openBrowser: '打开模型浏览器，当前 {current}',
        effortFor: '为 {model} 设置 {effort}',
        selectWithEffort: '选择 {model} 并使用 {effort}',
      },
    }

    const CSS = `
      .msb-trigger {
        display: flex; align-items: center; gap: 4px; max-width: 360px; height: 28px;
        padding: 0 4px 0 8px; border: 0; border-radius: var(--dsw-radius-sm); background: transparent;
        color: var(--dsw-alias-label-secondary); font-family: inherit;
        font-size: 13px; line-height: 20px; font-weight: 400;
        cursor: pointer; outline: none;
      }
      @media (hover: hover) {
        .msb-trigger:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover); }
      }
      .msb-trigger:focus-visible {
        box-shadow: 0 0 0 var(--dsw-focus-ring-width, 2px) var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary));
      }
      .msb-trigger:disabled { color: var(--dsw-alias-label-dimmed); cursor: default; }
      .msb-trigger-name { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .msb-trigger-effort { color: var(--dsw-alias-label-caption); flex: 0 0 auto; }
      .msb-caret { flex: none; color: var(--dsw-alias-label-caption); }

      .msb-overlay {
        position: absolute; inset: 0; display: flex;
        align-items: center; justify-content: center; padding: 24px;
        background: var(--dsw-alias-bg-mask-1); backdrop-filter: var(--dsw-mask-blur);
      }
      .msb-panel {
        box-sizing: border-box; width: min(1080px, 96vw); height: min(760px, 92vh);
        display: flex; flex-direction: column; overflow: hidden;
        background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-primary);
        border: 0; border-radius: var(--dsw-radius-panel);
        box-shadow: var(--dsw-elevation-prominent);
        font-family: inherit; font-size: 14px; line-height: 1.5;
        --dsh-scrollbar-thumb: var(--dsw-alias-scrollbar-bg-l2);
        --dsh-scrollbar-thumb-hover: var(--dsw-alias-scrollbar-hover-l2);
      }
      .msb-header {
        display: flex; align-items: center; gap: 14px; padding: 18px 20px;
        border-bottom: 0.5px solid var(--dsw-alias-border-l1);
      }
      .msb-title { margin: 0; color: var(--dsw-alias-label-primary); font-size: 16px; line-height: 24px; font-weight: 500; }
      .msb-sub { font-size: 12px; color: var(--dsw-alias-label-secondary); }
      .msb-close {
        margin-left: auto; width: 28px; height: 28px; border: 0; border-radius: var(--dsw-radius-sm);
        background: transparent; color: var(--dsw-alias-label-primary); font-size: 20px; cursor: pointer;
      }
      @media (hover: hover) {
        .msb-close:hover { background: var(--dsw-alias-interactive-bg-hover); }
      }
      .msb-toolbar {
        display: flex; align-items: center; gap: 12px; padding: 12px 20px;
        border-bottom: 0.5px solid var(--dsw-alias-border-l1);
      }
      .msb-search {
        flex: 1; box-sizing: border-box; height: 36px; padding: 0 12px;
        border: 0.5px solid var(--dsw-alias-border-l4); border-radius: var(--dsw-radius-md);
        background: var(--dsw-alias-bg-module-platform); color: var(--dsw-alias-label-primary);
        font: inherit; outline: none;
      }
      .msb-search::placeholder { color: var(--dsw-alias-label-caption); }
      .msb-search:focus {
        border-color: var(--dsw-alias-state-business-primary);
        box-shadow: inset 0 0 0 0.5px var(--dsw-alias-state-business-primary);
      }
      .msb-body { flex: 1; display: flex; min-height: 0; }
      .msb-nav {
        width: 210px; flex: none; overflow-y: auto; padding: 12px 10px;
        border-right: 0.5px solid var(--dsw-alias-border-l1);
      }
      .msb-nav-title {
        padding: 6px 12px 10px; font-size: 16px; line-height: 24px; font-weight: 500;
        color: var(--dsw-alias-label-primary);
      }
      .msb-nav-item {
        display: flex; align-items: center; justify-content: space-between; gap: 8px;
        width: 100%; box-sizing: border-box; padding: 9px 12px; margin-bottom: 4px;
        border: 0; border-radius: var(--dsw-radius-md); background: transparent; text-align: left;
        color: var(--dsw-alias-label-primary); font: inherit; cursor: pointer;
      }
      @media (hover: hover) {
        .msb-nav-item:hover { background: var(--dsw-alias-interactive-bg-hover); }
      }
      .msb-nav-item[data-active="1"] {
        background: var(--dsw-specific-sidebar-nav-item-active); color: var(--dsw-alias-label-primary); font-weight: 500;
      }
      .msb-nav-count { font-size: 12px; color: var(--dsw-alias-label-caption); }
      .msb-main { flex: 1; overflow-y: auto; padding: 18px 22px 28px; }
      .msb-section { margin-bottom: 26px; }
      .msb-section-head {
        display: flex; align-items: baseline; gap: 10px; margin-bottom: 12px;
        padding-bottom: 8px; border-bottom: 0.5px solid var(--dsw-alias-border-l1);
      }
      .msb-section-name { font-size: 14px; font-weight: 500; color: var(--dsw-alias-label-primary); }
      .msb-section-count { font-size: 12px; color: var(--dsw-alias-label-caption); }
      .msb-grid {
        display: grid; grid-template-columns: repeat(auto-fill, minmax(min(250px, 100%), 1fr)); gap: 12px;
      }
      .msb-card {
        box-sizing: border-box; display: flex; flex-direction: column; gap: 8px;
        padding: 14px; border: 0.5px solid var(--dsw-alias-border-l4); border-radius: var(--dsw-radius-xl);
        background: var(--dsw-alias-card-fill); cursor: pointer; text-align: left;
        color: var(--dsw-alias-label-primary); font: inherit; transition: border-color .12s, background .12s;
        content-visibility: auto; contain-intrinsic-size: auto 120px;
      }
      @media (hover: hover) {
        .msb-card:hover { background: var(--dsw-alias-card-fill-hover); }
      }
      .msb-card[data-selected="1"] {
        border-color: var(--dsw-alias-border-selected); background: var(--dsw-alias-bg-module-platform);
      }
      .msb-card[data-busy="1"] { opacity: .6; cursor: wait; }
      .msb-card-top { display: flex; align-items: center; gap: 8px; }
      .msb-card-name { font-size: 14px; font-weight: 600; flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .msb-badge {
        flex: none; padding: 1px 6px; border-radius: var(--dsw-radius-xs); font-size: 11px;
        background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-secondary);
      }
      .msb-check { flex: none; font-size: 13px; font-weight: 700; color: var(--dsw-alias-label-primary); }
      .msb-desc {
        margin: 0; font-size: 12px; line-height: 1.45; color: var(--dsw-alias-label-secondary);
        display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden;
      }
      .msb-efforts { display: flex; flex-wrap: wrap; gap: 5px; margin-top: 2px; }
      .msb-effort {
        padding: 3px 8px; border: 0.5px solid var(--dsw-alias-border-l4); border-radius: var(--dsw-radius-sm);
        background: transparent; color: var(--dsw-alias-label-secondary);
        font-family: inherit; font-size: 11px; line-height: 1.4; font-weight: 500; cursor: pointer;
      }
      @media (hover: hover) {
        .msb-effort:hover { background: var(--dsw-alias-interactive-bg-hover); color: var(--dsw-alias-label-primary); }
      }
      .msb-effort[data-active="1"] {
        border-color: var(--dsw-alias-border-selected); color: var(--dsw-alias-label-primary);
        background: var(--dsw-alias-bg-module-platform);
      }
      .msb-empty { padding: 60px 20px; text-align: center; color: var(--dsw-alias-label-tertiary); }
      .msb-status { padding: 40px 20px; text-align: center; color: var(--dsw-alias-label-tertiary); }
      .msb-error {
        margin: 12px 0; padding: 10px 12px; border-radius: var(--dsw-radius-md);
        background: var(--dsw-alias-interactive-bg-hover-danger); color: var(--dsw-alias-state-error-primary); font-size: 12px;
      }
      .msb-reload {
        margin-left: 8px; padding: 2px 8px; border: 0.5px solid currentColor; border-radius: var(--dsw-radius-sm);
        background: transparent; color: inherit; cursor: pointer; font: inherit;
      }
      .msb-close:focus-visible, .msb-nav-item:focus-visible, .msb-card button:focus-visible,
      .msb-effort:focus-visible, .msb-reload:focus-visible {
        outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary));
        outline-offset: 1px;
      }
    `

    const NOOP_SUBSCRIBE = () => () => {}
    const EMPTY_DIRECTORY = { current: null, groups: [], failures: [], status: 'idle', pending: null, error: null, retainedEffort: undefined }
    const FOCUSABLE = 'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])'

    function createOverlayStore() {
      let snapshot = null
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

    function orderProviders(groups) {
      const rank = id => id === 'deepseek-account' ? 0 : id === 'deepseek-official' ? 1 : 2
      return groups.slice().sort((a, b) => rank(a.id) - rank(b.id))
    }

    function caret(open) {
      return h('span', { className: 'msb-caret', 'aria-hidden': 'true' }, open ? '▴' : '▾')
    }

    function Styles() {
      return h('style', null, CSS)
    }

    /** Composer seat: trigger only. The browser itself lives in shell.overlay. */
    function ModelBrowser(props) {
      const {
        sessionId, available, directory, t, renderSlot,
        subscribeBrowser, getBrowser, isBrowserOpen, openBrowser, closeBrowser,
      } = props
      const state = useSyncExternalStore(
        useCallback(fn => directory.subscribe(fn), [directory]),
        useCallback(() => directory.getSnapshot(), [directory]),
      )
      const isOpen = useSyncExternalStore(subscribeBrowser, isBrowserOpen)
      const triggerRef = useRef(null)

      // Leaving this Session must not leave its browser open over the next one.
      useEffect(() => () => {
        const value = getBrowser()
        if (value && value.sessionId === sessionId) closeBrowser(false)
      }, [getBrowser, closeBrowser, sessionId])

      const current = state.current
      const currentModel = useMemo(() => {
        if (!current) return null
        for (const group of state.groups) {
          for (const model of group.models) {
            if (group.id === current.provider && model.id === current.model) return { group, model }
          }
        }
        return null
      }, [current, state.groups])

      const effortName = useMemo(() => {
        if (!currentModel || !current) return state.retainedEffort
        const r = currentModel.model.reasoning
        if (!r) return state.retainedEffort
        const id = current.reasoningEffort ?? r.defaultEffort
        if (!id) return state.retainedEffort
        const level = r.efforts.find(x => x.id === id)
        return level ? level.name : id
      }, [currentModel, current, state.retainedEffort])

      const triggerText = currentModel
        ? currentModel.model.name + (effortName ? ' · ' + effortName : '')
        : state.status === 'loading' ? t('loadingModels') : t('selectModel')

      return h(React.Fragment, null,
        h(Styles),
        h('button', {
          ref: triggerRef, type: 'button', className: 'msb-trigger',
          onClick: () => {
            if (!available || isOpen) return
            openBrowser({ renderSlot, restoreFocus: () => triggerRef.current?.focus() })
          },
          disabled: !available,
          'aria-haspopup': 'dialog', 'aria-expanded': isOpen,
          title: triggerText, 'aria-label': t('openBrowser', { current: triggerText }),
        },
          h('span', { className: 'msb-trigger-name' }, triggerText),
          caret(isOpen),
        ),
      )
    }

    /** Root overlay entry: the browser, rendered only while a seat opened it. */
    function ModelOverlay(props) {
      const { getBrowser, subscribeBrowser, resolveText, t } = props
      const browser = useSyncExternalStore(subscribeBrowser, getBrowser)
      const subscribeDirectory = useCallback(
        fn => browser ? browser.directory.subscribe(fn) : NOOP_SUBSCRIBE,
        [browser],
      )
      const getDirectory = useCallback(
        () => browser ? browser.directory.getSnapshot() : EMPTY_DIRECTORY,
        [browser],
      )
      const state = useSyncExternalStore(subscribeDirectory, getDirectory)
      const [query, setQuery] = useState('')
      const [activeProvider, setActiveProvider] = useState(null)
      const [notice, setNotice] = useState(null)
      const searchRef = useRef(null)
      const panelRef = useRef(null)
      const renderSlot = browser && browser.renderSlot

      // Move focus into the dialog on open; a new browser starts from a clean view.
      useEffect(() => {
        if (!browser) return undefined
        setQuery('')
        setActiveProvider(null)
        setNotice(null)
        const id = setTimeout(() => searchRef.current?.focus(), 0)
        return () => clearTimeout(id)
      }, [browser])

      // Escape closes the browser and returns focus to the composer seat.
      useEffect(() => {
        if (!browser) return undefined
        const onKey = (e) => {
          if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); browser.close() }
        }
        document.addEventListener('keydown', onKey)
        return () => document.removeEventListener('keydown', onKey)
      }, [browser])

      // aria-modal is a promise to keep focus inside; Tab must wrap at the edges.
      const onDialogKeyDown = (e) => {
        if (e.key !== 'Tab') return
        const panel = panelRef.current
        if (!panel) return
        const nodes = Array.from(panel.querySelectorAll(FOCUSABLE))
          .filter(node => node.getClientRects().length > 0)
        if (nodes.length === 0) {
          e.preventDefault()
          panel.focus()
          return
        }
        const first = nodes[0]
        const last = nodes[nodes.length - 1]
        const active = document.activeElement
        if (e.shiftKey) {
          if (active === first || !panel.contains(active)) {
            e.preventDefault()
            last.focus()
          }
        } else if (active === last || !panel.contains(active)) {
          e.preventDefault()
          first.focus()
        }
      }

      const current = state.current
      const selectedModel = useMemo(() => {
        if (!current) return null
        for (const group of state.groups) {
          for (const model of group.models) {
            if (group.id === current.provider && model.id === current.model) return { group, model }
          }
        }
        return null
      }, [current, state.groups])

      const choose = useCallback((selection) => {
        if (!browser || !browser.available) return
        setNotice(null)
        void browser.select(selection).then((result) => {
          if (!result) return
          if (result.ok) browser.close()
          else setNotice(t('switchFailed'))
        }, () => setNotice(t('switchFailed')))
      }, [browser, t])

      const filtered = useMemo(() => {
        const q = query.trim().toLowerCase()
        return orderProviders(state.groups).map(group => ({
          ...group,
          models: group.models.filter(m => !q
            || String(m.name || '').toLowerCase().includes(q)
            || String(m.id || '').toLowerCase().includes(q)
            || String(m.description || '').toLowerCase().includes(q)),
        })).filter(group => group.models.length > 0)
      }, [state.groups, query])

      // A search is global: it must not be hidden by an earlier provider pick.
      const searching = query.trim().length > 0
      const effectiveProvider = searching ? null : activeProvider
      const visibleGroups = effectiveProvider
        ? filtered.filter(g => g.id === effectiveProvider)
        : filtered

      const chooseModel = (group, model) => {
        const effort = model.reasoning?.defaultEffort
        choose({
          provider: group.id,
          model: model.id,
          ...effort === undefined ? {} : { reasoningEffort: effort },
        })
      }

      const chooseEffort = (group, model, effortId) => {
        choose({ provider: group.id, model: model.id, reasoningEffort: effortId })
      }

      if (!browser) return null

      return h(React.Fragment, null,
        h(Styles),
        h('div', {
          className: 'msb-overlay',
          onMouseDown: (e) => { if (e.target === e.currentTarget) browser.close() },
        },
          h('div', {
            ref: panelRef, className: 'msb-panel', role: 'dialog', 'aria-modal': 'true',
            'aria-label': t('browser'), tabIndex: -1, onKeyDown: onDialogKeyDown,
          },
            h('div', { className: 'msb-header' },
              h('h2', { className: 'msb-title' }, t('browser')),
              h('span', { className: 'msb-sub' },
                t('current'), selectedModel ? selectedModel.group.name + ' / ' + selectedModel.model.name : t('noneSelected'),
              ),
              h('button', { className: 'msb-close', onClick: () => browser.close(), 'aria-label': t('close') }, '×'),
            ),
            h('div', { className: 'msb-toolbar' },
              h('input', {
                ref: searchRef, className: 'msb-search', type: 'search',
                placeholder: t('search'), 'aria-label': t('search'), value: query,
                onChange: e => setQuery(e.target.value),
              }),
            ),
            notice && h('div', { className: 'msb-error' }, notice,
              h('button', { className: 'msb-reload', onClick: () => setNotice(null) }, t('gotIt')),
            ),
            state.error && h('div', { className: 'msb-error' },
              t('loadFailed'), h('button', { className: 'msb-reload', onClick: browser.load }, t('reload')),
            ),
            state.failures && state.failures.length > 0 && h('div', { className: 'msb-error' },
              t('providersFailed') + state.failures.map(f => f.name || f.id).join('、'),
              h('button', { className: 'msb-reload', onClick: browser.load }, t('retry')),
            ),
            h('div', { className: 'msb-body' },
              h('div', { className: 'msb-nav' },
                h('div', { className: 'msb-nav-title' }, t('providers')),
                h('button', {
                  className: 'msb-nav-item', 'data-active': effectiveProvider === null ? '1' : '0',
                  'aria-pressed': effectiveProvider === null ? 'true' : 'false',
                  onClick: () => { setQuery(''); setActiveProvider(null) },
                }, h('span', null, t('allModels')), h('span', { className: 'msb-nav-count' },
                  filtered.reduce((n, g) => n + g.models.length, 0))),
                filtered.map(g => h('button', {
                  key: g.id, className: 'msb-nav-item',
                  'data-active': effectiveProvider === g.id ? '1' : '0',
                  'aria-pressed': effectiveProvider === g.id ? 'true' : 'false',
                  // Provider navigation and search are exclusive modes: a pick ends the search.
                  onClick: () => { setQuery(''); setActiveProvider(g.id) },
                }, h('span', null, g.name), h('span', { className: 'msb-nav-count' }, g.models.length))),
              ),
              h('div', { className: 'msb-main' },
                state.status === 'loading' && state.groups.length === 0
                  ? h('div', { className: 'msb-status' }, t('loadingDirectory'))
                  : visibleGroups.length === 0
                    ? h('div', { className: 'msb-empty' }, query ? t('noMatch') : t('noModels'))
                    : visibleGroups.map(g => h('section', { key: g.id, className: 'msb-section' },
                      h('div', { className: 'msb-section-head' },
                        h('span', { className: 'msb-section-name' }, g.name),
                        h('span', { className: 'msb-section-count' }, t('modelCount', { count: String(g.models.length) })),
                      ),
                      h('div', { className: 'msb-grid' }, g.models.map(m => {
                        const isSelected = current && current.provider === g.id && current.model === m.id
                        const busy = state.pending && state.pending.provider === g.id && state.pending.model === m.id
                        const levels = Array.isArray(m.reasoning?.efforts) ? m.reasoning.efforts : []
                        const activeEffort = isSelected && current ? current.reasoningEffort ?? m.reasoning?.defaultEffort : null
                        return h('div', {
                          key: m.id, className: 'msb-card',
                          'data-selected': isSelected ? '1' : '0',
                          'data-busy': busy ? '1' : '0',
                        },
                          h('button', {
                            type: 'button',
                            style: {
                              display: 'flex', flexDirection: 'column', alignItems: 'stretch', gap: '8px', width: '100%',
                              padding: '0', border: '0', background: 'transparent',
                              color: 'inherit', font: 'inherit', textAlign: 'left', cursor: busy ? 'wait' : 'pointer',
                            },
                            disabled: !!busy,
                            onClick: () => chooseModel(g, m),
                          },
                            h('div', { className: 'msb-card-top', style: { width: '100%' } },
                              h('span', { className: 'msb-card-name', title: m.name },
                                renderSlot
                                  ? renderSlot('conversation.input.model.label', {
                                      provider: { id: g.id, name: g.name }, model: m,
                                      placement: 'option', selected: !!isSelected,
                                    }, { fallback: m.name })
                                  : m.name),
                              m.badge && h('span', { className: 'msb-badge' }, resolveText(m.badge.text)),
                              isSelected && h('span', { className: 'msb-check' }, busy ? '◌' : '✓'),
                            ),
                            m.description && h('p', { className: 'msb-desc' }, m.description),
                          ),
                          levels.length > 0 && h('div', { className: 'msb-efforts' }, levels.map(level => {
                            // On a different model this is a combined action: switch model and apply the effort.
                            const label = t(isSelected ? 'effortFor' : 'selectWithEffort', {
                              model: String(m.name || ''), effort: String(level.name || level.id || ''),
                            })
                            return h('button', {
                              key: level.id, className: 'msb-effort',
                              'data-active': isSelected && activeEffort === level.id ? '1' : '0',
                              'aria-pressed': isSelected && activeEffort === level.id ? 'true' : 'false',
                              'aria-label': label, title: label,
                              onClick: (e) => { e.stopPropagation(); if (!busy) chooseEffort(g, m, level.id) },
                            }, level.name)
                          })),
                        )
                      })),
                    )),
              ),
            ),
            renderSlot
              ? h('div', { className: 'msb-toolbar', style: { borderTop: '0.5px solid var(--dsw-alias-border-l1)', borderBottom: '0' } },
                  renderSlot('conversation.input.model.options', {
                    locked: !browser.available || !!state.pending,
                    dismiss: () => browser.close(),
                    reportFailure: () => setNotice(t('switchFailed')),
                  }))
              : null,
          ),
        ),
      )
    }

    return {
      inject: ['slots', 'sessions', 'locale'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, { en: DICT.en, zh: DICT.zh }))

        const overlayStore = createOverlayStore()
        const getBrowser = overlayStore.getSnapshot
        const subscribeBrowser = overlayStore.subscribe
        const closeBrowser = (restoreFocus) => {
          const value = overlayStore.getSnapshot()
          if (!value) return
          overlayStore.set(null)
          if (restoreFocus && typeof value.restoreFocus === 'function') {
            queueMicrotask(value.restoreFocus)
          }
        }

        // One root-scoped overlay entry serves every session's composer seat.
        ctx.slots.inject('shell.overlay', () => ctx.slots.register({
          name: 'shell.overlay',
          id: 'model-selector-bigger.browser',
          locale: NS,
          inject: () => ({ getBrowser, subscribeBrowser, resolveText: text => ctx.locale.resolveText(text) }),
        }, ModelOverlay))

        ctx.inject(['modelDirectories'], (scope) => {
          const models = scope.modelDirectories
          const sessions = scope.sessions

          scope.slots.inject('conversation.input.model', () => scope.slots.register({
            name: 'conversation.input.model',
            id: 'model-selector-bigger-browser',
            locale: NS,
            children: {
              'conversation.input.model.label': { kind: 'single', scope: 'session', inline: true },
              'conversation.input.model.options': { kind: 'list', scope: 'session' },
            },
            inject: (sessionId) => {
              const directory = models.directoryFor(sessionId)
              const available = sessions.subagentAddress(sessionId) === undefined
              const load = () => {
                if (available) directory.load().catch(() => { /* surfaced on the store */ })
              }
              return {
                sessionId,
                available,
                directory: directory.store,
                load,
                resolveText: text => ctx.locale.resolveText(text),
                getBrowser,
                subscribeBrowser,
                isBrowserOpen: () => {
                  const value = overlayStore.getSnapshot()
                  return !!value && value.sessionId === sessionId
                },
                openBrowser: (extra) => {
                  const value = {
                    sessionId,
                    directory: directory.store,
                    available,
                    load,
                    select: selection => available
                      ? directory.select(selection)
                      : Promise.resolve(undefined),
                    ...extra,
                  }
                  value.close = () => closeBrowser(true)
                  overlayStore.set(value)
                },
                closeBrowser,
              }
            },
          }, ModelBrowser))
        })
      },
    }
  },
})
