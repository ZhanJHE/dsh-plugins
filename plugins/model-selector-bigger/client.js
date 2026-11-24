/**
 * Model browser: replaces the composer's compact model menu with a large,
 * provider-organized browser window. Uses the shared per-session model
 * directory owned by dsh-client-ui-model-selection, so switching here is
 * reflected by /model and the host's other consumers.
 */
window.__ModuleLoader__.load({
  id: '@local/model-selector-bigger',
  factory(require) {
    const React = require('react')
    const ReactDOM = require('react-dom')
    const { useState, useEffect, useMemo, useCallback, useRef, useSyncExternalStore } = React
    const h = React.createElement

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
        position: fixed; inset: var(--dsh-frame-chrome-top, 0px) 0 0; z-index: 1000; display: flex;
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
        display: grid; grid-template-columns: repeat(auto-fill, minmax(250px, 1fr)); gap: 12px;
      }
      .msb-card {
        box-sizing: border-box; display: flex; flex-direction: column; gap: 8px;
        padding: 14px; border: 0.5px solid var(--dsw-alias-border-l4); border-radius: var(--dsw-radius-xl);
        background: var(--dsw-alias-card-fill); cursor: pointer; text-align: left;
        color: var(--dsw-alias-label-primary); font: inherit; transition: border-color .12s, background .12s;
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

    function orderProviders(groups) {
      const rank = id => id === 'deepseek-account' ? 0 : id === 'deepseek-official' ? 1 : 2
      return groups.slice().sort((a, b) => rank(a.id) - rank(b.id))
    }

    function caret(open) {
      return h('span', { className: 'msb-caret', 'aria-hidden': 'true' }, open ? '▴' : '▾')
    }

    function ModelBrowser(props) {
      const { available, directory, load, select, resolveText, renderSlot, t } = props
      const state = useSyncExternalStore(
        useCallback(fn => directory.subscribe(fn), [directory]),
        useCallback(() => directory.getSnapshot(), [directory]),
      )
      const [open, setOpen] = useState(false)
      const [query, setQuery] = useState('')
      const [activeProvider, setActiveProvider] = useState(null)
      const [notice, setNotice] = useState(null)
      const searchRef = useRef(null)
      const triggerRef = useRef(null)

      // Load on first open; keep the shared directory fresh on every open.
      useEffect(() => {
        if (open) load()
      }, [open, load])

      // Move focus into the dialog on open, restore it to the trigger on close.
      useEffect(() => {
        if (open) {
          const id = setTimeout(() => searchRef.current?.focus(), 0)
          return () => clearTimeout(id)
        }
        return undefined
      }, [open])

      // Escape closes the browser.
      useEffect(() => {
        if (!open) return undefined
        const onKey = (e) => { if (e.key === 'Escape') { e.preventDefault(); setOpen(false); queueMicrotask(() => triggerRef.current?.focus()) } }
        document.addEventListener('keydown', onKey)
        return () => document.removeEventListener('keydown', onKey)
      }, [open])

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
        : state.status === 'loading' ? '加载模型…' : '选择模型'

      const filtered = useMemo(() => {
        const q = query.trim().toLowerCase()
        return orderProviders(state.groups).map(group => ({
          ...group,
          models: group.models.filter(m => !q
            || m.name.toLowerCase().includes(q)
            || m.id.toLowerCase().includes(q)
            || (m.description || '').toLowerCase().includes(q)),
        })).filter(group => group.models.length > 0)
      }, [state.groups, query])

      const close = useCallback(() => {
        setOpen(false)
        queueMicrotask(() => triggerRef.current?.focus())
      }, [])

      const choose = useCallback((selection) => {
        if (!available) return
        setNotice(null)
        void select(selection).then((result) => {
          if (!result) return
          if (result.ok) close()
          else setNotice('切换失败：' + (result.error.message || result.error.code || '未知错误'))
        })
      }, [available, select, close])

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

      const visibleGroups = activeProvider
        ? filtered.filter(g => g.id === activeProvider)
        : filtered

      const browser = open && ReactDOM.createPortal(
        h('div', {
          className: 'msb-overlay',
          onMouseDown: (e) => { if (e.target === e.currentTarget) close() },
        },
          h('div', { className: 'msb-panel', role: 'dialog', 'aria-modal': 'true', 'aria-label': '模型浏览器' },
            h('div', { className: 'msb-header' },
              h('h2', { className: 'msb-title' }, '模型浏览器'),
              h('span', { className: 'msb-sub' },
                '当前：', currentModel ? currentModel.group.name + ' / ' + currentModel.model.name : '未选择',
              ),
              h('button', { className: 'msb-close', onClick: close, 'aria-label': '关闭' }, '×'),
            ),
            h('div', { className: 'msb-toolbar' },
              h('input', {
                ref: searchRef, className: 'msb-search', type: 'search',
                placeholder: '搜索模型名称、ID 或描述…', value: query,
                onChange: e => setQuery(e.target.value),
              }),
            ),
            notice && h('div', { className: 'msb-error' }, notice,
              h('button', { className: 'msb-reload', onClick: () => setNotice(null) }, '知道了'),
            ),
            state.error && h('div', { className: 'msb-error' },
              state.error, h('button', { className: 'msb-reload', onClick: load }, '重新加载'),
            ),
            state.failures && state.failures.length > 0 && h('div', { className: 'msb-error' },
              '部分提供商加载失败：' + state.failures.map(f => f.name || f.id).join('、'),
              h('button', { className: 'msb-reload', onClick: load }, '重试'),
            ),
            h('div', { className: 'msb-body' },
              h('div', { className: 'msb-nav' },
                h('div', { className: 'msb-nav-title' }, '提供商'),
                h('button', {
                  className: 'msb-nav-item', 'data-active': activeProvider === null ? '1' : '0',
                  onClick: () => setActiveProvider(null),
                }, h('span', null, '全部模型'), h('span', { className: 'msb-nav-count' },
                  filtered.reduce((n, g) => n + g.models.length, 0))),
                filtered.map(g => h('button', {
                  key: g.id, className: 'msb-nav-item',
                  'data-active': activeProvider === g.id ? '1' : '0',
                  onClick: () => setActiveProvider(g.id),
                }, h('span', null, g.name), h('span', { className: 'msb-nav-count' }, g.models.length))),
              ),
              h('div', { className: 'msb-main' },
                state.status === 'loading' && state.groups.length === 0
                  ? h('div', { className: 'msb-status' }, '正在加载模型目录…')
                  : visibleGroups.length === 0
                    ? h('div', { className: 'msb-empty' }, query ? '没有匹配的模型。' : '暂无可用模型。')
                    : visibleGroups.map(g => h('section', { key: g.id, className: 'msb-section' },
                      h('div', { className: 'msb-section-head' },
                        h('span', { className: 'msb-section-name' }, g.name),
                        h('span', { className: 'msb-section-count' }, g.models.length + ' 个模型'),
                      ),
                      h('div', { className: 'msb-grid' }, g.models.map(m => {
                        const selected = current && current.provider === g.id && current.model === m.id
                        const busy = state.pending && state.pending.provider === g.id && state.pending.model === m.id
                        const levels = m.reasoning?.efforts || []
                        const activeEffort = selected && current ? current.reasoningEffort ?? m.reasoning?.defaultEffort : null
                        return h('div', {
                          key: m.id, className: 'msb-card',
                          'data-selected': selected ? '1' : '0',
                          'data-busy': busy ? '1' : '0',
                        },
                          h('button', {
                            type: 'button',
                            style: {
                              display: 'flex', alignItems: 'center', gap: '8px', width: '100%',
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
                                    placement: 'option', selected: !!selected,
                                  }, { fallback: m.name })
                                : m.name),
                            m.badge && h('span', { className: 'msb-badge' }, resolveText(m.badge.text)),
                            selected && h('span', { className: 'msb-check' }, busy ? '◌' : '✓'),
                          )),
                          m.description && h('p', { className: 'msb-desc' }, m.description),
                          levels.length > 0 && h('div', { className: 'msb-efforts' }, levels.map(level => h('button', {
                            key: level.id, className: 'msb-effort',
                            'data-active': selected && activeEffort === level.id ? '1' : '0',
                            onClick: (e) => { e.stopPropagation(); if (!busy) chooseEffort(g, m, level.id) },
                          }, level.name))),
                        )
                      })),
                    )),
              ),
            ),
            renderSlot
              ? h('div', { className: 'msb-toolbar', style: { borderTop: '0.5px solid var(--dsw-alias-border-l1)', borderBottom: '0' } },
                  renderSlot('conversation.input.model.options', {
                    locked: !available || !!state.pending,
                    dismiss: close,
                    reportFailure: (message) => setNotice(message),
                  }))
              : null,
          ),
        ),
        document.body,
      )

      return h(React.Fragment, null,
        h('style', {}, CSS),
        h('button', {
          ref: triggerRef, type: 'button', className: 'msb-trigger',
          onClick: () => { if (!open) setOpen(true) },
          disabled: !available,
          'aria-haspopup': 'dialog', 'aria-expanded': open,
          title: triggerText, 'aria-label': '打开模型浏览器，当前 ' + triggerText,
        },
          h('span', { className: 'msb-trigger-name' }, triggerText),
          caret(open),
        ),
        browser,
      )
    }

    return {
      inject: ['slots', 'sessions'],
      apply(ctx) {
        ctx.inject(['modelDirectories'], (scope) => {
          const models = scope.modelDirectories
          const sessions = scope.sessions
          ctx.slots.inject('conversation.input.model', () => ctx.slots.register({
            name: 'conversation.input.model',
            id: 'model-selector-bigger-browser',
            children: {
              'conversation.input.model.label': { kind: 'single', scope: 'session', inline: true },
              'conversation.input.model.options': { kind: 'list', scope: 'session' },
            },
            inject: (sessionId) => {
              const directory = models.directoryFor(sessionId)
              const available = sessions.subagentAddress(sessionId) === undefined
              return {
                available,
                directory: directory.store,
                load: () => {
                  if (available) directory.load().catch(() => { /* surfaced on the store */ })
                },
                resolveText: text => {
                  if (typeof text === 'string') return text
                  if (text && typeof text === 'object') {
                    return text.zh ?? text.en ?? Object.values(text)[0] ?? ''
                  }
                  return ''
                },
                select: (selection) => available
                  ? directory.select(selection)
                  : Promise.resolve(undefined),
              }
            },
          }, ModelBrowser))
        })
      },
    }
  },
})
