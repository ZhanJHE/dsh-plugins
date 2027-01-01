/**
 * Client half of Generative UI.
 *
 * Fixed component library for the genui/v1 protocol. No generated code,
 * HTML, scripts, URLs or external resources are executed or loaded: every
 * renderer below is static React markup plus SVG/CSS themed by DSH tokens.
 * Interactive state is local to tabs and sliders.
 */
window.__ModuleLoader__.load({
  id: '@local/generative-ui',
  factory(require) {
    const React = require('react')
    const { useEffect, useState } = React
    const h = React.createElement
    const NS = 'generative-ui'
    const API = '/generative-ui/api'

    const DICT = {
      en: {
        title: 'Generated UI',
        extraTokens: 'Extra Tokens',
        fallback: 'The generated UI was unavailable; the ordinary text answer is preserved.',
        loading: 'Generating a visual interface…',
        timeout: 'UI generation took too long; the ordinary text answer is preserved.',
        unavailable: 'Could not read the generated interface (the session may have expired or the plugin may be unavailable).',
        unsupported: 'This UI component is unavailable.',
        empty: 'No renderable components.',
        chart: 'Chart',
        tabsLabel: 'Generated UI sections',
        sliderValue: 'Current value',
        trendUp: 'up',
        trendDown: 'down',
        trendFlat: 'unchanged',
      },
      zh: {
        title: '生成式界面',
        extraTokens: '额外 Tokens',
        fallback: '生成式界面不可用，已保留普通文本回答。',
        loading: '正在生成界面…',
        timeout: '生成界面耗时较长，已保留普通文本回答。',
        unavailable: '暂时无法读取生成式界面（登录可能已过期，或插件不可用）。',
        unsupported: '这个界面组件不可用。',
        empty: '没有可渲染的组件。',
        chart: '图表',
        tabsLabel: '生成式界面分区',
        sliderValue: '当前值',
        trendUp: '上升',
        trendDown: '下降',
        trendFlat: '持平',
      },
    }

    const TONE = {
      neutral: 'var(--dsw-alias-border-l2, rgba(128,128,128,.4))',
      info: 'var(--dsw-alias-brand-primary, #4f7cff)',
      success: 'var(--dsw-alias-state-success-primary, #2e9b6f)',
      warning: 'var(--dsw-alias-state-warn-primary, #c28b2c)',
      danger: 'var(--dsw-alias-state-error-primary, #d25555)',
    }
    const SERIES_COLORS = [
      'var(--dsw-alias-brand-primary, #4f7cff)',
      'var(--dsw-alias-state-success-primary, #2e9b6f)',
      'var(--dsw-alias-state-warn-primary, #c28b2c)',
      'var(--dsw-alias-state-error-primary, #d25555)',
      'var(--dsw-alias-state-idle-primary, #8a8a8a)',
    ]
    const LAYOUT_STYLE = {
      stack: { display: 'flex', flexDirection: 'column', gap: '10px' },
      grid: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(220px, 100%), 1fr))', gap: '10px' },
      row: { display: 'flex', flexWrap: 'wrap', gap: '10px' },
    }
    const CSS = [
      '@keyframes dsh-genui-rise{from{transform:scaleY(.02);opacity:.35}to{transform:scaleY(1);opacity:1}}',
      '.dsh-genui-bar{transform-origin:bottom;animation:dsh-genui-rise .38s ease-out both}',
    ].join('\n')

    const S = {
      root: {
        display: 'flex', flexDirection: 'column', gap: '10px', padding: '12px',
        border: '1px solid var(--dsw-alias-border-l1, rgba(128,128,128,.25))', borderRadius: '10px',
        background: 'var(--dsw-alias-bg-layer-1, rgba(128,128,128,.06))',
        color: 'var(--dsw-alias-label-primary, inherit)', marginBottom: '8px', minWidth: 0,
      },
      header: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap' },
      title: { fontSize: '13px', fontWeight: 600, color: 'var(--dsw-alias-label-primary, inherit)' },
      meta: { fontSize: '11px', color: 'var(--dsw-alias-label-secondary, #8a8a8a)' },
      notice: {
        fontSize: '11px', color: 'var(--dsw-alias-label-secondary, #8a8a8a)',
        padding: '4px 2px', marginBottom: '8px',
      },
      card: {
        border: '1px solid var(--dsw-alias-border-l1, rgba(128,128,128,.25))',
        borderLeftWidth: '3px', borderRadius: '8px', padding: '10px',
        background: 'var(--dsw-alias-bg-layer-2, rgba(128,128,128,.08))', minWidth: 0,
      },
      heading: { fontSize: '12px', fontWeight: 600, color: 'var(--dsw-alias-label-secondary, #8a8a8a)', marginBottom: '6px' },
      body: { fontSize: '13px', lineHeight: 1.55, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' },
      small: { fontSize: '11px', lineHeight: 1.5, color: 'var(--dsw-alias-label-secondary, #8a8a8a)', overflowWrap: 'anywhere' },
      badges: { display: 'flex', flexWrap: 'wrap', gap: '4px', marginTop: '4px' },
      badge: {
        fontSize: '10px', padding: '2px 6px', borderRadius: '999px',
        background: 'var(--dsw-alias-bg-layer-1, rgba(128,128,128,.1))',
        color: 'var(--dsw-alias-label-secondary, #8a8a8a)',
      },
      statValue: { fontSize: '24px', fontWeight: 700, lineHeight: 1.2, color: 'var(--dsw-alias-label-primary, inherit)' },
      statUnit: { fontSize: '12px', fontWeight: 400, color: 'var(--dsw-alias-label-secondary, #8a8a8a)', marginLeft: '4px' },
      chart: { width: '100%', height: 'auto', maxHeight: '180px', display: 'block', marginTop: '4px' },
      bars: { display: 'flex', alignItems: 'flex-end', gap: '8px', height: '160px', paddingTop: '8px', overflowX: 'auto' },
      barColumn: { flex: '1 1 0', minWidth: '24px', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '4px', height: '100%' },
      barArea: { height: '120px', width: '100%', display: 'flex', alignItems: 'flex-end', justifyContent: 'center' },
      bar: { width: '70%', maxWidth: '36px', minHeight: '2px', borderRadius: '4px 4px 0 0', background: 'var(--dsw-alias-brand-primary, #4f7cff)' },
      barLabel: { fontSize: '10px', color: 'var(--dsw-alias-label-secondary, #8a8a8a)', textAlign: 'center', overflowWrap: 'anywhere' },
      tableWrap: { overflowX: 'auto', marginTop: '4px' },
      table: { width: '100%', borderCollapse: 'collapse', fontSize: '12px' },
      th: { textAlign: 'left', padding: '6px 8px', borderBottom: '1px solid var(--dsw-alias-border-l2, rgba(128,128,128,.35))', color: 'var(--dsw-alias-label-secondary, #8a8a8a)', fontWeight: 600 },
      td: { padding: '6px 8px', borderBottom: '1px solid var(--dsw-alias-border-l1, rgba(128,128,128,.2))', verticalAlign: 'top', overflowWrap: 'anywhere' },
      tabList: { display: 'flex', flexWrap: 'wrap', gap: '6px', marginBottom: '8px' },
      tab: {
        appearance: 'none', border: '1px solid var(--dsw-alias-border-l2, rgba(128,128,128,.35))', borderRadius: '8px',
        padding: '4px 9px', background: 'transparent', color: 'var(--dsw-alias-label-secondary, #8a8a8a)',
        fontSize: '12px', fontFamily: 'inherit', cursor: 'pointer',
      },
      tabActive: { background: 'var(--dsw-alias-bg-layer-1, rgba(128,128,128,.12))', color: 'var(--dsw-alias-label-primary, inherit)', fontWeight: 600 },
      sliderRow: { display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: '8px' },
      sliderValue: { fontSize: '13px', fontWeight: 600 },
      range: { width: '100%', accentColor: 'var(--dsw-alias-brand-primary, #4f7cff)' },
      progressTrack: { height: '8px', borderRadius: '999px', background: 'var(--dsw-alias-bg-layer-1, rgba(128,128,128,.2))', overflow: 'hidden', marginTop: '6px' },
      progressFill: { height: '100%', borderRadius: '999px', transition: 'width .3s ease-out' },
      step: { display: 'flex', gap: '8px', alignItems: 'flex-start', padding: '5px 0' },
      stepDot: { width: '8px', height: '8px', borderRadius: '50%', marginTop: '5px', flex: '0 0 auto' },
    }

    function isObject(value) {
      return value !== null && typeof value === 'object' && !Array.isArray(value)
    }

    function tone(value) {
      return typeof value === 'string' && Object.prototype.hasOwnProperty.call(TONE, value) ? value : 'neutral'
    }

    function isCompletedTurn(turn) {
      if (!turn || typeof turn !== 'object' || turn.status !== 'closed' || !turn.end) return false
      const reason = turn.end.data?.reason
      const kind = typeof reason === 'string' ? reason : reason?.kind
      return kind === 'completed'
    }

    function formatTokens(value) {
      const number = Number(value)
      return Number.isFinite(number) && number >= 0 ? String(Math.floor(number)) : '0'
    }

    function hasUsableSpec(spec) {
      return isObject(spec) && spec.schema === 'genui/v1'
        && Array.isArray(spec.components) && spec.components.length > 0
    }

    function text(value) {
      return typeof value === 'string' || typeof value === 'number' ? String(value) : ''
    }

    function Body({ value }) {
      return value ? h('div', { style: S.body }, text(value)) : null
    }

    function CardView({ component }) {
      const border = TONE[tone(component.tone)]
      return h('div', { style: { ...S.card, borderLeftColor: border } }, [
        component.title ? h('div', { key: 'title', style: { ...S.heading, color: 'var(--dsw-alias-label-primary, inherit)' } }, component.title) : null,
        component.body ? h('div', { key: 'body', style: S.body }, component.body) : null,
        component.badges?.length ? h('div', { key: 'badges', style: S.badges }, component.badges.map((badge, index) =>
          h('span', { key: index, style: S.badge }, badge))) : null,
      ])
    }

    function StatView({ component, translate }) {
      const trend = component.trend === 'up' ? `↑ ${translate('trendUp')}`
        : component.trend === 'down' ? `↓ ${translate('trendDown')}`
          : `→ ${translate('trendFlat')}`
      return h('div', { style: { ...S.card, borderLeftColor: TONE[tone(component.tone)] } }, [
        h('div', { key: 'label', style: S.heading }, component.label),
        h('div', { key: 'value', style: S.statValue }, [
          text(component.value),
          component.unit ? h('span', { key: 'unit', style: S.statUnit }, component.unit) : null,
        ]),
        component.delta || component.trend ? h('div', { key: 'delta', style: S.small }, [
          component.delta ? `${component.delta} · ` : '',
          trend,
        ].join('')) : null,
      ])
    }

    function ChartLegend({ items }) {
      if (!items || items.length === 0) return null
      return h('div', { style: { ...S.badges, marginTop: '2px' } }, items.map((item, index) =>
        h('span', { key: index, style: { ...S.badge, display: 'inline-flex', alignItems: 'center', gap: '4px' } }, [
          h('span', { key: 'dot', style: { width: '7px', height: '7px', borderRadius: '50%', background: SERIES_COLORS[index % SERIES_COLORS.length], display: 'inline-block' } }),
          item,
        ])))
    }

    function BarChartView({ component }) {
      const max = Math.max(...component.data.map(item => item.value), 0)
      const summary = `${component.title || ''}: ${component.data
        .map(item => `${item.label} ${item.value}${component.unit || ''}`).join('; ')}`
      return h('div', { style: S.card }, [
        h('div', { key: 'title', style: S.heading }, component.title || ''),
        h('div', {
          key: 'bars', style: S.bars, role: 'img', 'aria-label': summary,
        }, component.data.map((item, index) => {
          const height = max > 0 ? Math.max(2, Math.round((item.value / max) * 100)) : 2
          return h('div', {
            key: index, style: S.barColumn, title: `${item.label}: ${item.value}${component.unit ? ` ${component.unit}` : ''}`,
          }, [
            h('div', { key: 'area', style: S.barArea }, h('div', {
              key: 'bar', className: 'dsh-genui-bar',
              style: { ...S.bar, height: `${height}%`, animationDelay: `${index * 45}ms` },
            })),
            h('div', { key: 'value', style: { ...S.small, fontSize: '10px' } }, `${item.value}${component.unit || ''}`),
            h('div', { key: 'label', style: S.barLabel }, item.label),
          ])
        })),
      ])
    }

    function LineChartView({ component, translate }) {
      const allY = component.series.flatMap(series => series.points.map(point => point.y))
      const minY = Math.min(...allY)
      const maxY = Math.max(...allY)
      const span = maxY - minY || 1
      const xAt = (count, index) => 24 + (272 * index) / Math.max(1, count - 1)
      const yAt = value => 112 - ((value - minY) / span) * 84
      const firstX = component.series[0]?.points[0]?.x ?? ''
      const lastPoints = component.series[0]?.points ?? []
      const lastX = lastPoints[lastPoints.length - 1]?.x ?? ''
      const summary = `${component.title || translate('chart')}: ${component.series.map(series =>
        `${series.name}: ${series.points.map(point => `${point.x} ${point.y}${component.unit || ''}`).join(', ')}`).join('; ')}`
      return h('div', { style: S.card }, [
        h('div', { key: 'title', style: S.heading }, component.title || translate('chart')),
        h('svg', {
          key: 'svg', viewBox: '0 0 320 140', role: 'img', 'aria-label': summary, style: S.chart,
        }, [
          h('line', {
            key: 'axis', x1: '24', y1: '112', x2: '296', y2: '112', strokeWidth: '1',
            style: { stroke: 'var(--dsw-alias-border-l2, rgba(128,128,128,.4))' },
          }),
          ...component.series.map((series, seriesIndex) => h('polyline', {
            key: `line-${seriesIndex}`, fill: 'none',
            style: { stroke: SERIES_COLORS[seriesIndex % SERIES_COLORS.length] },
            strokeWidth: '2.5', strokeLinecap: 'round', strokeLinejoin: 'round',
            points: series.points.map((point, pointIndex) => `${xAt(series.points.length, pointIndex)},${yAt(point.y)}`).join(' '),
          })),
          ...component.series.map((series, seriesIndex) => series.points.map((point, pointIndex) => h('circle', {
            key: `dot-${seriesIndex}-${pointIndex}`, cx: xAt(series.points.length, pointIndex), cy: yAt(point.y), r: '2.5',
            style: { fill: SERIES_COLORS[seriesIndex % SERIES_COLORS.length] },
          }))),
          h('text', {
            key: 'min', x: '24', y: '134', fontSize: '10',
            style: { fill: 'var(--dsw-alias-label-secondary, #8a8a8a)' },
          }, `${minY}${component.unit || ''}`),
          h('text', {
            key: 'max', x: '24', y: '14', fontSize: '10',
            style: { fill: 'var(--dsw-alias-label-secondary, #8a8a8a)' },
          }, `${maxY}${component.unit || ''}`),
          firstX ? h('text', {
            key: 'first-x', x: '24', y: '117', fontSize: '9',
            style: { fill: 'var(--dsw-alias-label-secondary, #8a8a8a)' },
          }, firstX) : null,
          lastX ? h('text', {
            key: 'last-x', x: '296', y: '117', fontSize: '9', textAnchor: 'end',
            style: { fill: 'var(--dsw-alias-label-secondary, #8a8a8a)' },
          }, lastX) : null,
        ]),
        h('div', { key: 'legend' }, h(ChartLegend, { items: component.series.map(series => series.name) })),
      ])
    }

    function TableView({ component }) {
      return h('div', { style: S.card }, [
        component.title ? h('div', { key: 'title', style: S.heading }, component.title) : null,
        h('div', { key: 'wrap', style: S.tableWrap }, h('table', { style: S.table }, [
          h('thead', { key: 'head' }, h('tr', null, component.columns.map(column =>
            h('th', { key: column.key, style: S.th }, column.label)))),
          h('tbody', { key: 'body' }, component.rows.map((row, index) =>
            h('tr', { key: index }, component.columns.map(column =>
              h('td', { key: column.key, style: S.td }, row[column.key] ?? ''))))),
        ])),
      ])
    }

    function ProgressView({ component }) {
      const [width, setWidth] = useState(0)
      useEffect(() => {
        const timer = setTimeout(() => setWidth(component.value), 30)
        return () => clearTimeout(timer)
      }, [component.value])
      const color = TONE[tone(component.tone)]
      return h('div', { style: S.card }, [
        h('div', { key: 'row', style: S.sliderRow }, [
          h('div', { key: 'label', style: S.heading }, component.label),
          h('div', { key: 'value', style: S.sliderValue }, `${Math.round(component.value)}%`),
        ]),
        h('div', {
          key: 'track', style: S.progressTrack, role: 'progressbar', 'aria-label': component.label,
          'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuenow': Math.round(component.value),
        }, h('div', {
          style: { ...S.progressFill, width: `${width}%`, background: color },
        })),
        component.detail ? h('div', { key: 'detail', style: { ...S.small, marginTop: '6px' } }, component.detail) : null,
      ])
    }

    function CalloutView({ component }) {
      const color = TONE[tone(component.tone)]
      return h('div', { style: { ...S.card, borderLeftColor: color } }, [
        component.title ? h('div', { key: 'title', style: { ...S.heading, color: 'var(--dsw-alias-label-primary, inherit)' } }, component.title) : null,
        component.body ? h(Body, { key: 'body', value: component.body }) : null,
      ])
    }

    function StepsView({ component }) {
      const statusColor = status => status === 'done' ? TONE.success
        : status === 'active' ? TONE.info
          : status === 'error' ? TONE.danger
            : TONE.neutral
      return h('div', { style: S.card }, [
        component.title ? h('div', { key: 'title', style: S.heading }, component.title) : null,
        h('div', { key: 'steps' }, component.steps.map((step, index) => h('div', { key: index, style: S.step }, [
          h('span', { key: 'dot', style: { ...S.stepDot, background: statusColor(step.status) } }),
          h('div', { key: 'text', style: { minWidth: 0 } }, [
            h('div', { key: 'label', style: { fontSize: '12px', fontWeight: 600 } }, step.label),
            step.description ? h('div', { key: 'desc', style: S.small }, step.description) : null,
          ]),
        ]))),
      ])
    }

    function SliderView({ component, translate }) {
      const [value, setValue] = useState(component.value)
      const color = TONE[tone(component.tone)]
      return h('div', { style: { ...S.card, borderLeftColor: color } }, [
        h('div', { key: 'row', style: S.sliderRow }, [
          h('div', { key: 'label', style: S.heading }, component.label),
          h('div', { key: 'value', style: { ...S.sliderValue, color } }, `${value}${component.unit || ''}`),
        ]),
        h('input', {
          key: 'range', type: 'range', min: component.min, max: component.max, step: component.step, value,
          'aria-label': `${component.label} · ${translate('sliderValue')}`,
          'aria-valuetext': `${value}${component.unit || ''}`,
          style: S.range, onChange: event => setValue(Number(event.target.value)),
        }),
        component.description ? h('div', { key: 'desc', style: { ...S.small, marginTop: '4px' } }, component.description) : null,
      ])
    }

    function ComponentView({ component, translate }) {
      if (!component || typeof component !== 'object') return h('div', { style: S.small }, translate('unsupported'))
      switch (component.type) {
        case 'card': return h(CardView, { component, translate })
        case 'stat': return h(StatView, { component, translate })
        case 'bar-chart': return h('div', null, h(BarChartView, { component, translate }))
        case 'line-chart': return h(LineChartView, { component, translate })
        case 'table': return h(TableView, { component, translate })
        case 'callout': return h(CalloutView, { component, translate })
        case 'steps': return h(StepsView, { component, translate })
        case 'progress': return h(ProgressView, { component, translate })
        case 'slider': return h(SliderView, { component, translate })
        case 'tabs': return h(TabsView, { component, translate })
        default: return h('div', { style: S.small }, translate('unsupported'))
      }
    }

    function TabsView({ component, translate }) {
      const baseId = typeof React.useId === 'function' ? React.useId() : null
      const [active, setActive] = useState(0)
      const tabs = Array.isArray(component.tabs) ? component.tabs : []
      if (tabs.length === 0) return null
      const safeActive = Math.max(0, Math.min(tabs.length - 1, active))
      const handleTabKey = (event, index) => {
        let next = null
        if (event.key === 'ArrowRight') next = (index + 1) % tabs.length
        else if (event.key === 'ArrowLeft') next = (index - 1 + tabs.length) % tabs.length
        else if (event.key === 'Home') next = 0
        else if (event.key === 'End') next = tabs.length - 1
        if (next === null) return
        event.preventDefault()
        setActive(next)
        const container = event.currentTarget?.parentElement
        const buttons = container && typeof container.querySelectorAll === 'function'
          ? container.querySelectorAll('[role="tab"]')
          : []
        const target = buttons?.[next]
        if (target && typeof target.focus === 'function') target.focus()
      }
      return h('div', { style: S.card }, [
        component.title ? h('div', { key: 'title', style: S.heading }, component.title) : null,
        h('div', {
          key: 'list', role: 'tablist', 'aria-orientation': 'horizontal',
          'aria-label': component.title || translate('tabsLabel'), style: S.tabList,
        }, tabs.map((tab, index) => {
          const tabId = baseId ? `${baseId}-tab-${index}` : undefined
          const panelId = baseId ? `${baseId}-panel-${index}` : undefined
          return h('button', {
            key: tab.id || index, id: tabId, type: 'button', role: 'tab',
            'aria-selected': index === safeActive, 'aria-controls': panelId,
            tabIndex: index === safeActive ? 0 : -1,
            style: { ...S.tab, ...(index === safeActive ? S.tabActive : null) },
            onClick: () => setActive(index),
            onKeyDown: event => handleTabKey(event, index),
          }, tab.label)
        })),
        ...tabs.map((tab, index) => h('div', {
          key: `panel-${tab.id || index}`,
          id: baseId ? `${baseId}-panel-${index}` : undefined,
          role: 'tabpanel', 'aria-label': tab.label,
          'aria-labelledby': baseId ? `${baseId}-tab-${index}` : undefined,
          hidden: index !== safeActive,
          style: { display: index === safeActive ? 'block' : 'none' },
        }, (tab.components || []).map((child, childIndex) => h(ComponentView, {
          key: childIndex, component: child, translate,
        })))),
      ])
    }

    function fallbackCard(record, translate) {
      const message = text(record?.fallbackText) || translate('fallback')
      return h('div', { style: S.root, 'data-generative-ui': 'fallback' }, [
        h('div', { key: 'title', style: S.header }, [
          h('span', { key: 'label', style: S.title }, translate('title')),
          Number(record?.usage?.totalTokens) > 0
            ? h('span', { key: 'tokens', style: S.meta }, `${translate('extraTokens')} +${formatTokens(record.usage.totalTokens)} Tokens`)
            : null,
        ]),
        h('div', { key: 'message', style: S.body }, message),
      ])
    }

    function GenerativeUiTail(props) {
      const { turn, sessionId } = props
      const translate = typeof props.translate === 'function' ? props.translate : key => key
      const turnNumber = Number.isInteger(turn?.turn) ? turn.turn : null
      const completed = isCompletedTurn(turn)
      const [record, setRecord] = useState(null)
      const [notice, setNotice] = useState('')

      useEffect(() => {
        setRecord(null)
        setNotice('')
        if (!completed || typeof sessionId !== 'string' || sessionId === '' || turnNumber === null) return undefined
        let cancelled = false
        let timer = null
        let slowTimer = null
        let attempt = 0
        const settle = value => {
          if (timer !== null) { clearTimeout(timer); timer = null }
          if (slowTimer !== null) { clearTimeout(slowTimer); slowTimer = null }
          if (cancelled) return
          setNotice('')
          setRecord(value)
        }
        slowTimer = setTimeout(() => {
          if (!cancelled) setNotice('loading')
        }, 1200)
        const load = async () => {
          if (cancelled) return
          try {
            const response = await fetch(
              `${API}?sessionId=${encodeURIComponent(sessionId)}&turn=${encodeURIComponent(String(turnNumber))}`,
              { credentials: 'same-origin', headers: { accept: 'application/json' } },
            )
            const body = await response.json().catch(() => null)
            if (cancelled) return
            if (response.ok && body?.ok === true && body.record
              && ['ready', 'fallback', 'none'].includes(body.record.status)) {
              settle(body.record)
              return
            }
            if (response.status >= 400 && response.status < 500) {
              settle(null)
              setNotice('unavailable')
              return
            }
          } catch {
            // Network and startup failures are retried for the bounded window below.
          }
          attempt += 1
          if (!cancelled && attempt < 40) {
            timer = setTimeout(load, Math.min(2500, 500 + attempt * 300))
          } else if (!cancelled) {
            if (slowTimer !== null) { clearTimeout(slowTimer); slowTimer = null }
            setNotice('timeout')
          }
        }
        void load()
        return () => {
          cancelled = true
          if (timer !== null) clearTimeout(timer)
          if (slowTimer !== null) clearTimeout(slowTimer)
        }
      }, [completed, sessionId, turnNumber])

      if (!record) {
        if (notice === 'loading' || notice === 'timeout' || notice === 'unavailable') {
          return h('div', { style: S.notice, 'data-generative-ui': notice, 'aria-live': 'polite' }, translate(notice))
        }
        return null
      }
      if (record.status === 'none') return null
      if (record.status === 'fallback') return fallbackCard(record, translate)
      const spec = record.spec
      if (!hasUsableSpec(spec)) return fallbackCard(record, translate)
      const layout = Object.prototype.hasOwnProperty.call(LAYOUT_STYLE, spec.layout) ? spec.layout : 'stack'
      const childStyle = layout === 'row' ? { flex: '1 1 220px', minWidth: 0 } : { minWidth: 0 }
      return h('div', { style: S.root, 'data-generative-ui': 'ready' }, [
        h('style', { key: 'css', dangerouslySetInnerHTML: { __html: CSS } }),
        h('div', { key: 'head', style: S.header }, [
          h('span', { key: 'title', style: S.title }, text(spec.title) || translate('title')),
          Number(record.usage?.totalTokens) > 0
            ? h('span', { key: 'tokens', style: S.meta }, `${translate('extraTokens')} +${formatTokens(record.usage.totalTokens)} Tokens`)
            : null,
        ]),
        h('div', { key: 'layout', style: LAYOUT_STYLE[layout] }, spec.components.map((component, index) =>
          h('div', { key: index, style: childStyle }, h(ComponentView, { component, translate })))),
      ])
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        const translate = ctx.locale.bind(NS)
        ctx.effect(() => ctx.locale.register(NS, DICT), 'generative-ui: dictionaries')
        ctx.effect(() => ctx.slots.inject('conversation.chat.turnTail', () => ctx.slots.register({
          name: 'conversation.chat.turnTail',
          id: 'generative-ui',
          order: 90,
          label: () => translate('title'),
          locale: NS,
          inject: () => ({ translate }),
        }, GenerativeUiTail)), 'generative-ui: turn-tail')
      },
      __test: {
        isCompletedTurn, formatTokens, hasUsableSpec, tone, fallbackCard,
        SliderView, TabsView, ProgressView,
      },
    }
  },
})
