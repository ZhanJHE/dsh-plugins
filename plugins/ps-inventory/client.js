/**
 * Client half of `@local/ps-inventory`.
 *
 * One sidebar entry at `sidebar.panellist` and its view at the `main` slot,
 * backed by the read-only Host route /ps-inventory/api.
 */
window.__ModuleLoader__.load({
  id: '@local/ps-inventory',
  factory(require) {
    const React = require('react')
    const { useCallback, useEffect, useMemo, useState } = React
    const h = React.createElement

    const NS = 'ps-inventory'
    const PANEL_KEY = 'ps-inventory'
    const API = '/ps-inventory/api'
    // The shared route wrapper requires JSON media type on POST. A bodyless
    // refresh still needs the header so it is not rejected with 415.
    function refreshRequest(force) {
      return force
        ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }
        : { method: 'GET' }
    }

    /** @param {unknown} payload */
    function isUnsupportedPayload(payload) {
      return Boolean(payload && typeof payload === 'object'
        && /** @type {{ supported?: unknown }} */ (payload).supported === false)
    }

    const DICT = {
      en: {
        'sidebar.label': 'PS inventory',
        title: 'PowerShell environment inventory',
        subtitle: 'Read-only snapshot of commands, modules, PATH entries and installed packages.',
        refresh: 'Refresh',
        refreshing: 'Refreshing…',
        loading: 'Collecting environment data…',
        error: 'Could not load the inventory:',
        errorRequest: 'Could not load the inventory. Try again later.',
        errorNetwork: 'Could not reach the local service. Try again later.',
        errorPlatform: 'This panel is available only on Windows because it requires Windows PowerShell.',
        collectedAt: 'Collected at',
        psVersion: 'PowerShell',
        pwshVersion: 'PowerShell 7',
        commands: 'Commands',
        modules: 'Modules',
        packages: 'Packages',
        path: 'PATH',
        commandTotal: 'Commands',
        moduleTotal: 'Modules',
        pathTotal: 'PATH dirs',
        toolTotal: 'Tools found',
        packageTotal: 'Packages',
        typeCounts: 'By command type',
        commandSamples: 'Command samples (up to 150 per type)',
        packageSamples: 'Package samples (up to 200 per source)',
        name: 'Name',
        type: 'Type',
        source: 'Source',
        module: 'Module',
        version: 'Version',
        exported: 'Exported commands',
        filter: 'Filter…',
        noData: 'Nothing to show.',
        unavailable: 'Unavailable',
        note: 'All data is read locally. No command is executed except read-only inventory commands.',
      },
      zh: {
        'sidebar.label': 'PS 环境清单',
        title: 'PowerShell 环境清单',
        subtitle: '本机命令、模块、PATH 与已安装包的只读快照。',
        refresh: '重新采集',
        refreshing: '采集中…',
        loading: '正在读取环境数据…',
        error: '读取失败：',
        errorRequest: '读取失败，请稍后重试。',
        errorNetwork: '无法连接本地服务，请稍后重试。',
        errorPlatform: '此面板仅在 Windows 上可用，因为它需要 Windows PowerShell。',
        collectedAt: '采集时间',
        psVersion: 'Windows PowerShell',
        pwshVersion: 'PowerShell 7',
        commands: '命令',
        modules: '模块',
        packages: '包',
        path: 'PATH',
        commandTotal: '命令数',
        moduleTotal: '模块数',
        pathTotal: 'PATH 目录',
        toolTotal: '发现工具',
        packageTotal: '包数量',
        typeCounts: '按命令类型',
        commandSamples: '命令样本（每类最多 150 条）',
        packageSamples: '包样本（每个来源最多 200 条）',
        name: '名称',
        type: '类型',
        source: '来源',
        module: '模块',
        version: '版本',
        exported: '导出命令数',
        filter: '筛选…',
        noData: '没有可显示的数据。',
        unavailable: '不可用',
        note: '全部在本机只读采集，除清单命令外不执行其他操作。',
      },
    }

    const S = {
      root: {
        display: 'flex', flexDirection: 'column', gap: '12px', padding: '16px 20px 28px',
        height: '100%', minHeight: 0, boxSizing: 'border-box', overflowY: 'auto',
        color: 'var(--dsw-alias-label-primary, #e6e6e6)',
      },
      head: { display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap' },
      title: { margin: 0, fontSize: '16px', fontWeight: 600 },
      hint: { margin: 0, fontSize: '12px', lineHeight: 1.6, color: 'var(--dsw-alias-label-secondary, #9aa0aa)' },
      error: { margin: 0, fontSize: '12px', color: 'var(--dsw-alias-state-error-primary, #ff8b8b)' },
      button: {
        padding: '5px 10px', border: '1px solid var(--dsw-alias-border-l1, rgba(255,255,255,.12))',
        borderRadius: '6px', background: 'transparent', color: 'var(--dsw-alias-label-primary, #e6e6e6)',
        fontSize: '12px', cursor: 'pointer', fontFamily: 'inherit',
      },
      disabled: { opacity: 0.45, cursor: 'default' },
      cards: { display: 'flex', gap: '8px', flexWrap: 'wrap' },
      card: {
        minWidth: '104px', padding: '10px 12px', borderRadius: '8px',
        border: '1px solid var(--dsw-alias-border-l1, rgba(255,255,255,.12))',
        background: 'var(--dsw-alias-bg-layer-1, rgba(255,255,255,.04))',
      },
      cardLabel: { fontSize: '11px', color: 'var(--dsw-alias-label-secondary, #9aa0aa)' },
      cardValue: { marginTop: '4px', fontSize: '18px', fontWeight: 600, fontVariantNumeric: 'tabular-nums' },
      tabs: { display: 'flex', gap: '6px', flexWrap: 'wrap' },
      tab: {
        padding: '5px 10px', borderRadius: '999px', fontSize: '12px', cursor: 'pointer', fontFamily: 'inherit',
        border: '1px solid var(--dsw-alias-border-l1, rgba(255,255,255,.12))',
        background: 'transparent', color: 'var(--dsw-alias-label-secondary, #9aa0aa)',
      },
      tabActive: {
        borderColor: 'var(--dsw-alias-brand-primary, #4f7cff)',
        background: 'var(--dsw-alias-brand-primary, #4f7cff)',
        color: 'var(--dsw-alias-bg-base, #1f2024)',
      },
      input: {
        padding: '5px 8px', borderRadius: '6px', fontSize: '12px', fontFamily: 'inherit',
        border: '1px solid var(--dsw-alias-border-l1, rgba(255,255,255,.12))',
        background: 'var(--dsw-alias-bg-layer-1, rgba(255,255,255,.04))',
        color: 'var(--dsw-alias-label-primary, #e6e6e6)', minWidth: '180px',
      },
      chips: { display: 'flex', gap: '6px', flexWrap: 'wrap' },
      chip: {
        padding: '3px 8px', borderRadius: '999px', fontSize: '11px',
        border: '1px solid var(--dsw-alias-border-l1, rgba(255,255,255,.12))',
      },
      details: {
        border: '1px solid var(--dsw-alias-border-l1, rgba(255,255,255,.12))', borderRadius: '8px',
        background: 'var(--dsw-alias-bg-layer-1, rgba(255,255,255,.04))',
      },
      summary: { padding: '8px 10px', cursor: 'pointer', fontSize: '12px', fontWeight: 600 },
      tableWrap: { overflow: 'auto', maxHeight: '320px' },
      table: { width: '100%', borderCollapse: 'collapse', fontSize: '12px' },
      th: {
        textAlign: 'left', padding: '6px 10px', whiteSpace: 'nowrap', fontWeight: 500,
        color: 'var(--dsw-alias-label-secondary, #9aa0aa)',
        borderBottom: '1px solid var(--dsw-alias-border-l1, rgba(255,255,255,.12))',
      },
      td: {
        padding: '6px 10px', verticalAlign: 'top', wordBreak: 'break-all',
        borderBottom: '1px solid var(--dsw-alias-border-l1, rgba(255,255,255,.08))',
      },
      list: {
        display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: '8px',
      },
      item: {
        padding: '10px 12px', borderRadius: '8px', fontSize: '12px',
        border: '1px solid var(--dsw-alias-border-l1, rgba(255,255,255,.12))',
        background: 'var(--dsw-alias-bg-layer-1, rgba(255,255,255,.04))',
      },
      empty: { padding: '18px', textAlign: 'center', fontSize: '12px', color: 'var(--dsw-alias-label-secondary, #9aa0aa)' },
    }

    function Card({ label, value }) {
      return h('div', { style: S.card }, [
        h('div', { key: 'l', style: S.cardLabel }, label),
        h('div', { key: 'v', style: S.cardValue }, String(value ?? 0)),
      ])
    }

    function Table({ columns, rows }) {
      if (!rows.length) return h('div', { style: S.empty }, '—')
      return h('div', { style: S.tableWrap }, h('table', { style: S.table }, [
        h('thead', { key: 'h' }, h('tr', null, columns.map((column, i) =>
          h('th', { key: i, style: S.th }, column)))),
        h('tbody', { key: 'b' }, rows.map((row, i) =>
          h('tr', { key: i }, row.map((cell, j) => h('td', { key: j, style: S.td }, String(cell ?? '')))))),
      ]))
    }

    function PanelIcon({ size, active }) {
      const edge = Math.round(Number(size) || 18)
      const color = active ? 'var(--dsw-alias-label-primary)' : 'var(--dsw-alias-label-secondary)'
      return h('svg', {
        viewBox: '0 0 64 64', width: edge, height: edge,
        style: { display: 'block' }, 'aria-hidden': true,
      }, [
        h('path', {
          key: 'box', d: 'M8 14h48v36H8z', fill: 'none', stroke: color, 'stroke-width': 5,
        }),
        h('path', {
          key: 'prompt', d: 'M17 26l8 6-8 6', fill: 'none', stroke: color,
          'stroke-width': 5, 'stroke-linecap': 'round', 'stroke-linejoin': 'round',
        }),
        h('path', {
          key: 'line', d: 'M31 38h16', fill: 'none', stroke: color,
          'stroke-width': 5, 'stroke-linecap': 'round',
        }),
      ])
    }

    function createView(t) {
      function InventoryView() {
        const [data, setData] = useState(null)
        const [loading, setLoading] = useState(true)
        const [busy, setBusy] = useState(false)
        const [error, setError] = useState('')
        const [tab, setTab] = useState('commands')
        const [filter, setFilter] = useState('')

        const load = useCallback(async (force) => {
          setBusy(true)
          setError('')
          try {
            const response = await fetch(force ? `${API}?refresh=1` : API, {
              ...refreshRequest(force),
              credentials: 'same-origin',
            })
            const payload = await response.json()
            if (!response.ok || !payload || payload.ok !== true) {
              setError('errorRequest')
              return
            }
            if (isUnsupportedPayload(payload)) {
              setData(payload)
              setError('errorPlatform')
              return
            }
            setData(payload)
          } catch {
            setError('errorNetwork')
          } finally {
            setBusy(false)
            setLoading(false)
          }
        }, [])

        useEffect(() => { load(false) }, [load])

        const matched = useMemo(() => {
          const needle = filter.trim().toLowerCase()
          if (!needle) return null
          return value => String(value ?? '').toLowerCase().includes(needle)
        }, [filter])

        if (loading) return h('div', { style: S.root }, h('p', { style: S.hint }, t('loading')))
        if (isUnsupportedPayload(data)) {
          return h('div', { style: S.root }, [
            h('h2', { key: 'title', style: S.title }, t('title')),
            h('p', { key: 'platform', style: S.error }, t('errorPlatform')),
            h('p', { key: 'note', style: S.hint }, t('note')),
          ])
        }

        const packageTotal = (data?.packages || []).reduce((sum, item) => sum + Number(item.packageCount || 0), 0)
        const tabs = [
          ['commands', t('commands')], ['modules', t('modules')],
          ['packages', t('packages')], ['path', t('path')],
        ]
        const cards = [
          [t('psVersion'), data?.psVersion || '—'],
          [t('commandTotal'), data?.commandTotal || 0],
          [t('moduleTotal'), data?.moduleTotal || 0],
          [t('pathTotal'), data?.pathDirectoryCount || 0],
          [t('toolTotal'), (data?.tools || []).length],
          [t('packageTotal'), packageTotal],
        ]

        function content() {
          if (tab === 'commands') {
            const types = data?.commandTypes || {}
            const samples = data?.commandSamples || {}
            return h('div', null, [
              h('div', { key: 'chips', style: S.chips }, Object.entries(types).map(([name, count]) =>
                h('span', { key: name, style: S.chip }, `${name}: ${count}`))),
              h('p', { key: 'hint', style: S.hint }, t('commandSamples')),
              ...Object.keys(samples).map(name => {
                const rows = (samples[name] || [])
                  .filter(item => !matched || matched(item))
                  .map(item => [item, name])
                return h('details', { key: name, style: S.details }, [
                  h('summary', { key: 's', style: S.summary }, `${name} (${types[name] || 0})`),
                  h(Table, { key: 't', columns: [t('name'), t('type')], rows }),
                ])
              }),
            ])
          }
          if (tab === 'modules') {
            const rows = (data?.modules || [])
              .filter(item => !matched || matched(item.Name) || matched(item.ModuleType))
              .map(item => [item.Name, item.Version, item.ModuleType, item.Exported])
            return h(Table, { columns: [t('name'), t('version'), t('type'), t('exported')], rows })
          }
          if (tab === 'packages') {
            return h('div', { style: S.list }, (data?.packages || []).map((item, index) =>
              h('details', { key: index, style: S.item }, [
                h('summary', { key: 's', style: { cursor: 'pointer' } },
                  `${item.name} · ${item.error ? t('unavailable') : (item.packageCount ?? 0)}`),
                item.error
                  ? h('p', { key: 'e', style: S.error }, t('unavailable'))
                  : h('div', { key: 'x' }, [
                      h('p', { style: S.hint }, t('packageSamples')),
                      ...(item.packages || []).map((pkg, i) =>
                        h('div', { key: i }, `${pkg.name}${pkg.version ? ` ${pkg.version}` : ''}`)),
                    ]),
              ])))
          }
          const rows = (data?.pathDirectories || [])
            .filter(item => !matched || matched(item))
            .map((item, i) => [i + 1, item])
          return h(Table, { columns: ['#', t('path')], rows })
        }

        return h('div', { style: S.root }, [
          h('div', { key: 'head', style: S.head }, [
            h('h2', { key: 'title', style: S.title }, t('title')),
            h('button', {
              key: 'refresh', type: 'button', style: { ...S.button, ...(busy ? S.disabled : null) },
              disabled: busy, onClick: () => load(true),
            }, busy ? t('refreshing') : t('refresh')),
          ]),
          h('p', { key: 'hint', style: S.hint }, `${t('subtitle')} ${t('collectedAt')}: ${data?.collectedAt || '—'}`),
          data?.pwshVersion ? h('p', { key: 'pwsh', style: S.hint }, `${t('pwshVersion')}: ${data.pwshVersion}`) : null,
          error ? h('p', { key: 'error', style: S.error }, t(error) || t('errorRequest')) : null,
          h('div', { key: 'cards', style: S.cards }, cards.map(([label, value], i) =>
            h(Card, { key: i, label, value }))),
          h('div', { key: 'tabs', style: S.tabs }, tabs.map(([key, label]) =>
            h('button', {
              key, type: 'button',
              style: { ...S.tab, ...(tab === key ? S.tabActive : null) },
              onClick: () => { setTab(key); setFilter('') },
            }, label))),
          h('input', {
            key: 'filter', style: S.input, value: filter,
            placeholder: t('filter'), onChange: event => setFilter(event.target.value),
          }),
          h('div', { key: 'content' }, content()),
          h('p', { key: 'note', style: S.hint }, t('note')),
        ])
      }
      return InventoryView
    }

    return {
      inject: ['slots', 'locale'],
      __test: { refreshRequest, isUnsupportedPayload },
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, { en: DICT.en, zh: DICT.zh }))
        const t = ctx.locale.bind(NS)
        const View = createView(t)
        ctx.slots.inject('main', () => ctx.slots.register({
          name: 'main',
          key: PANEL_KEY,
          locale: NS,
        }, View))
        ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
          name: 'sidebar.panellist',
          id: PANEL_KEY,
          order: 24,
          label: () => t('sidebar.label'),
          locale: NS,
        }, PanelIcon))
      },
    }
  },
})
