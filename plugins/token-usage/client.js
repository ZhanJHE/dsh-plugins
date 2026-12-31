/**
 * Client half of `@local/dsh-token-usage`.
 *
 * Three surfaces, one data source:
 * - the bottom status strip (`shell.bottom`) with today's four numbers,
 * - a global panel (`main` key + sidebar icon) with the daily history chart,
 * - the sidebar icon that opens that panel.
 */
window.__ModuleLoader__.load({
  id: '@local/dsh-token-usage',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    const NS = 'token-usage'
    const ROUTE_TODAY = '/dsh-token-usage/today'
    const ROUTE_SOURCES = '/dsh-token-usage/sources'
    const ROUTE_EVENTS = '/dsh-token-usage/events'
    const ROUTE_RETRY = '/dsh-token-usage/retry'
    const ROUTE_REBUILD = '/dsh-token-usage/rebuild'
    const PANEL_KEY = 'token-usage'
    // `shell.bottom` is a single slot. The official experimental-inspector
    // registers there at the default priority 0. A higher priority lets both
    // coexist: the lowest-priority live entry renders (Inspector when its
    // Client is connected), otherwise this strip renders; equal priority throws.
    const SHELL_BOTTOM_PRIORITY = 100
    // Durable session events drive visible refresh; the Host's authenticated
    // SSE revision feed covers Host-side scans/retries without browser polling.
    const REFRESH_DEBOUNCE_MS = 120
    // Wake at the next local midnight. A bounded health check also notices an
    // OS timezone/DST rule change or a throttled hidden timer while the tab
    // stays visible. It only compares a local date key: same-day checks never
    // fetch, so there is no polling of usage data.
    const DAY_WATCH_MAX_MS = 60_000
    const SELECT_SEP = '\t'

    // One debounced signal shared by the strip and the panel: any durable
    // turn/end, SSE revision or visibility change asks every mounted consumer
    // to read the Host aggregate once.
    const refreshListeners = new Set()
    let refreshTimer
    function requestRefresh() {
      if (refreshTimer !== undefined) return
      refreshTimer = setTimeout(() => {
        refreshTimer = undefined
        for (const listener of [...refreshListeners]) listener()
      }, REFRESH_DEBOUNCE_MS)
    }

    function localDayKey(ms) {
      const date = new Date(ms)
      const month = String(date.getMonth() + 1).padStart(2, '0')
      const day = String(date.getDate()).padStart(2, '0')
      return `${date.getFullYear()}-${month}-${day}`
    }

    function msUntilNextLocalMidnight(ms) {
      const date = new Date(ms)
      // Local calendar arithmetic follows the system timezone, including DST
      // days that are 23 or 25 hours long.
      const next = new Date(date.getFullYear(), date.getMonth(), date.getDate() + 1, 0, 0, 0, 0)
      const delay = next.getTime() - ms
      return Number.isFinite(delay) && delay > 0 ? delay : 1
    }

    const RANGES = [7, 30, 90, 180, 365]

    /**
     * Series shown in the hover tooltip, in this order. Colours are deliberately
     * desaturated mid-tones: legible on the dark and the light theme without
     * neon glare. `total` follows the theme accent.
     */
    const SERIES = [
      { key: 'inputHit', labelKey: 'hit', color: '#6D8BAE', width: 1.3, opacity: 0.95 },
      { key: 'inputMiss', labelKey: 'miss', color: '#A57E4F', width: 1.3, opacity: 0.95 },
      { key: 'output', labelKey: 'output', color: '#5F8F79', width: 1.3, opacity: 0.95 },
      { key: 'total', labelKey: 'total', color: 'var(--dsw-alias-brand-primary)', width: 1.8, opacity: 0.95 },
    ]

    /** Pie palette: distinct mid-tones, one per model, reused cyclically. */
    const PIE_COLORS = [
      '#5B8DB8', '#B97A4E', '#6B9B6E', '#9B72A8', '#C06B6B',
      '#7FA9A0', '#A39A55', '#8E83A8', '#B48F6C', '#6E7E9B',
      '#8FA05C', '#A9768C',
    ]

    const DICT = {
      en: {
        title: 'Today tokens',
        panelTitle: 'Token usage',
        miss: 'Input (uncached)',
        hit: 'Input (cached)',
        output: 'Output',
        total: 'Total',
        chars: 'Characters',
        inputChars: 'Input characters',
        outputChars: 'Output characters',
        tokensPerChar: 'Tokens per character',
        detail: 'Details',
        close: 'Back to conversation',
        dailyAverage: 'Daily average',
        noData: 'No usage recorded in this range',
        scanning: 'Scanning history',
        unavailable: 'Unavailable',
        panelFailed: 'Token usage panel failed',
        remapHint: 'Provider mapping changed. History still uses the old mapping; choose Rebuild now to rescan.',
        scanFailed: 'History scan failed',
        scanPartial: 'History scan is incomplete',
        scanFailedAt: 'Failed at',
        scanRetrying: 'Automatic retry scheduled',
        scanRetryExhausted: 'Automatic retries exhausted; use Retry',
        scanIncompleteCount: 'Failed sessions',
        scanError: 'Error',
        retry: 'Retry',
        rebuild: 'Rebuild now',
        unattributed: 'Unattributed attempts',
        unattributedHint: 'Attempts without source evidence remain in totals but are excluded from the model ranking.',
        sessions: 'Sessions',
        range7: '7 days',
        range30: '30 days',
        range90: '90 days',
        range180: '6 months',
        range365: '1 year',
        note: 'Counted from every committed model request. Input characters are the request context at call time; output characters are the generated text.',
        sourcesTitle: 'By endpoint / model',
        clearHighlight: 'Clear highlight',
        loading: 'Loading…',
        endpoint: 'Endpoint',
        addressUnknown: 'address not recorded',
        requests: 'Requests',
        share: 'Share',
        cacheHit: 'Cache hit',
        sourceNote: 'Two-level grouping: each endpoint expands to the models it served. Rows are informational; the ranking and every chart always cover all APIs. Renaming a provider route does not split history when its address is unchanged.',
        modelsTitle: 'By model',
        model: 'Model',
        expand: 'Expand models',
        collapse: 'Collapse models',
        modelNote: 'The ranking merges the same model across every endpoint, sorted by total tokens. Rows highlight only; the totals and charts stay on all APIs.',
        shareTitle: 'Actual model share',
        shareNote: 'Share of total tokens in the selected range. The same model is merged across all endpoints; the sum of every slice is the total above.',
      },
      zh: {
        title: '今日 Token',
        panelTitle: 'Token 用量',
        miss: '输入（未命中）',
        hit: '输入（命中）',
        output: '输出',
        total: '总数',
        chars: '字符数',
        inputChars: '输入字符',
        outputChars: '输出字符',
        tokensPerChar: 'Token / 字符',
        detail: '详情',
        close: '返回对话',
        dailyAverage: '日均',
        noData: '该区间没有用量记录',
        scanning: '正在统计历史',
        unavailable: '不可用',
        panelFailed: 'Token 用量面板渲染失败',
        remapHint: '接入点映射已变更，当前历史仍按旧映射归组；请点击“立即重建”重新扫描。',
        scanFailed: '历史扫描失败',
        scanPartial: '历史统计不完整',
        scanFailedAt: '失败时间',
        scanRetrying: '将自动重试',
        scanRetryExhausted: '自动重试已用尽，请手动重试',
        scanIncompleteCount: '失败会话',
        scanError: '错误码',
        retry: '重试',
        rebuild: '立即重建',
        unattributed: '未归因尝试',
        unattributedHint: '缺少来源证据的尝试仍计入总数，但不进入模型排行。',
        sessions: '会话',
        range7: '近 7 天',
        range30: '近 30 天',
        range90: '近 90 天',
        range180: '近半年',
        range365: '近一年',
        note: '统计口径为每次已提交的模型请求。输入字符是调用时的请求上下文字符数，输出字符是生成文本的字符数。',
        sourcesTitle: '按接入点 / 模型',
        clearHighlight: '清除高亮',
        loading: '加载中…',
        endpoint: '接入点',
        addressUnknown: '地址未记录',
        requests: '请求',
        share: '占比',
        cacheHit: '缓存命中',
        sourceNote: '二级统计：按接入点分组，展开后是该接入点用到的模型。表格行只做高亮，统计与图表始终是全部接入点汇总。路由改名但地址不变时不会拆开历史。',
        modelsTitle: '模型排行',
        model: '模型',
        expand: '展开模型',
        collapse: '收起模型',
        modelNote: '排行把所有接入点上的同名模型合并统计，按总 Token 排序。点行只做高亮，统计卡片与曲线不随点击切换。',
        shareTitle: '模型实际占比',
        shareNote: '按所选区间的总 Token 计算，同名模型跨全部接入点合并，所有扇区相加等于上方总数。',
      },
    }

    const FALLBACK = DICT.zh

    function compact(value) {
      const n = Math.max(0, Math.round(Number(value) || 0))
      if (n < 1000) return String(n)
      if (n < 1000000) {
        const k = n / 1000
        if (k < 10) return `${k.toFixed(2)}k`
        if (k < 100) return `${k.toFixed(1)}k`
        return `${Math.round(k)}k`
      }
      const m = n / 1000000
      if (m < 10) return `${m.toFixed(2)}M`
      if (m < 1000) return `${m < 100 ? m.toFixed(1) : Math.round(m)}M`
      return `${(m / 1000).toFixed(2)}B`
    }

    function exact(value) {
      return Math.max(0, Math.round(Number(value) || 0)).toLocaleString()
    }

    function ratio(value) {
      const n = Number(value)
      if (!Number.isFinite(n) || n <= 0) return '—'
      if (n < 10) return n.toFixed(2)
      if (n < 100) return n.toFixed(1)
      return String(Math.round(n))
    }

    function percent(part, whole) {
      const p = Number(part)
      const w = Number(whole)
      if (!Number.isFinite(p) || !Number.isFinite(w) || w <= 0) return '—'
      return `${((p / w) * 100).toFixed(1)}%`
    }

    function shortDate(key) {
      return typeof key === 'string' && key.length >= 10 ? key.slice(5) : String(key)
    }

    function formatScanTime(value) {
      const ms = Number(value)
      if (!Number.isFinite(ms) || ms <= 0) return '—'
      try {
        return new Date(ms).toLocaleString()
      } catch {
        return String(ms)
      }
    }

    function postUsageAction(path) {
      try {
        fetch(path, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: '{}',
        }).catch(() => {}).finally(() => requestRefresh())
      } catch {
        requestRefresh()
      }
    }

    const styles = {
      strip: {
        display: 'flex',
        alignItems: 'center',
        gap: '6px 14px',
        flexWrap: 'wrap',
        padding: '4px 16px',
        borderTop: '1px solid var(--dsw-alias-border-l1)',
        background: 'var(--dsw-alias-bg-base)',
        color: 'var(--dsw-alias-label-secondary)',
        fontSize: '12px',
        lineHeight: '18px',
        fontVariantNumeric: 'tabular-nums',
      },
      stripTitle: {
        color: 'var(--dsw-alias-label-secondary)',
        fontWeight: 500,
      },
      stripItem: {
        display: 'inline-flex',
        alignItems: 'baseline',
        gap: '4px',
        whiteSpace: 'nowrap',
      },
      stripKey: {
        color: 'var(--dsw-alias-label-secondary)',
      },
      stripValue: {
        color: 'var(--dsw-alias-label-primary)',
        fontWeight: 500,
      },
      stripTotal: {
        color: 'var(--dsw-alias-brand-primary)',
        fontWeight: 600,
      },
      stripButton: {
        marginLeft: 'auto',
        padding: '1px 8px',
        border: '1px solid var(--dsw-alias-border-l1)',
        borderRadius: '6px',
        background: 'transparent',
        color: 'var(--dsw-alias-label-primary)',
        fontSize: '12px',
        lineHeight: '18px',
        cursor: 'pointer',
        outline: 'none',
        boxShadow: 'none',
      },
      page: {
        display: 'flex',
        flexDirection: 'column',
        gap: '14px',
        flex: '1 1 auto',
        height: '100%',
        minHeight: 0,
        overflowY: 'auto',
        overflowX: 'auto',
        boxSizing: 'border-box',
        padding: '12px 24px 28px',
        paddingTop: 'calc(var(--dsh-frame-top-clearance, 48px) + 12px)',
        color: 'var(--dsw-alias-label-primary)',
      },
      header: {
        display: 'flex',
        alignItems: 'center',
        gap: '12px',
      },
      headerTitle: {
        fontSize: '16px',
        fontWeight: 600,
      },
      headerSpacer: {
        flex: '1 1 auto',
      },
      chips: {
        display: 'flex',
        gap: '8px',
        flexWrap: 'wrap',
      },
      chip: {
        display: 'inline-flex',
        alignItems: 'center',
        padding: '4px 13px',
        border: 'none',
        borderRadius: '999px',
        background: 'transparent',
        color: 'var(--dsw-alias-label-secondary)',
        fontSize: '12px',
        lineHeight: '20px',
        cursor: 'pointer',
        userSelect: 'none',
        outline: 'none',
        boxShadow: 'none',
        fontVariantNumeric: 'tabular-nums',
        transition: 'background-color 120ms ease, color 120ms ease',
      },
      stats: {
        display: 'grid',
        gridTemplateColumns: 'repeat(auto-fit, minmax(132px, 1fr))',
        gap: '10px',
      },
      stat: {
        border: '1px solid var(--dsw-alias-border-l1)',
        borderRadius: '10px',
        padding: '8px 12px',
        background: 'var(--dsw-alias-bg-layer-1)',
        display: 'flex',
        flexDirection: 'column',
        gap: '2px',
        minWidth: 0,
      },
      statKey: {
        fontSize: '12px',
        color: 'var(--dsw-alias-label-secondary)',
        whiteSpace: 'nowrap',
        overflow: 'hidden',
        textOverflow: 'ellipsis',
      },
      statValue: {
        fontSize: '18px',
        fontWeight: 600,
        fontVariantNumeric: 'tabular-nums',
      },
      statValueAccent: {
        fontSize: '18px',
        fontWeight: 600,
        color: 'var(--dsw-alias-brand-primary)',
        fontVariantNumeric: 'tabular-nums',
      },
      chartCard: {
        border: '1px solid var(--dsw-alias-border-l1)',
        borderRadius: '12px',
        background: 'var(--dsw-alias-bg-layer-1)',
        padding: '10px 12px 6px',
      },
      pieCard: {
        border: '1px solid var(--dsw-alias-border-l1)',
        borderRadius: '12px',
        background: 'var(--dsw-alias-bg-layer-1)',
        padding: '10px 12px 8px',
        display: 'flex',
        flexDirection: 'column',
        gap: '6px',
      },
      pieTitle: {
        fontSize: '12px',
        fontWeight: 600,
        color: 'var(--dsw-alias-label-primary)',
      },
      pieBody: {
        display: 'flex',
        alignItems: 'center',
        gap: '18px',
        flexWrap: 'wrap',
      },
      pieLegend: {
        flex: '1 1 260px',
        minWidth: '220px',
        maxHeight: '220px',
        overflowY: 'auto',
        display: 'flex',
        flexDirection: 'column',
        gap: '2px',
      },
      pieLegendHead: {
        display: 'grid',
        gridTemplateColumns: '10px minmax(0, 1fr) 62px 50px',
        gap: '8px',
        padding: '0 4px 2px',
        fontSize: '11px',
        color: 'var(--dsw-alias-label-secondary)',
      },
      pieLegendRow: {
        display: 'grid',
        gridTemplateColumns: '10px minmax(0, 1fr) 62px 50px',
        gap: '8px',
        alignItems: 'center',
        padding: '2px 4px',
        borderRadius: '6px',
        fontSize: '12px',
        fontVariantNumeric: 'tabular-nums',
      },
      pieSwatch: {
        width: '8px',
        height: '8px',
        borderRadius: '2px',
      },
      pieLegendName: {
        minWidth: 0,
        overflow: 'hidden',
        textOverflow: 'ellipsis',
        whiteSpace: 'nowrap',
        color: 'var(--dsw-alias-label-primary)',
      },
      pieLegendValue: {
        textAlign: 'right',
        color: 'var(--dsw-alias-label-secondary)',
      },
      pieLegendPercent: {
        textAlign: 'right',
        color: 'var(--dsw-alias-label-primary)',
        fontWeight: 500,
      },
      sourceCard: {
        border: '1px solid var(--dsw-alias-border-l1)',
        borderRadius: '12px',
        background: 'var(--dsw-alias-bg-layer-1)',
        padding: '10px 12px 8px',
        display: 'flex',
        flexDirection: 'column',
        gap: '4px',
      },
      sourceHead: {
        display: 'grid',
        gridTemplateColumns: 'minmax(0, 1.7fr) repeat(4, minmax(58px, 0.75fr))',
        gap: '8px',
        padding: '0 8px 2px',
        fontSize: '11px',
        color: 'var(--dsw-alias-label-secondary)',
      },
      sourceRow: {
        display: 'grid',
        gridTemplateColumns: 'minmax(0, 1.7fr) repeat(4, minmax(58px, 0.75fr))',
        gap: '8px',
        alignItems: 'center',
        padding: '5px 8px',
        borderRadius: '8px',
        fontSize: '12px',
        cursor: 'pointer',
        outline: 'none',
        fontVariantNumeric: 'tabular-nums',
        transition: 'background-color 120ms ease',
      },
      sourceName: {
        minWidth: 0,
        display: 'flex',
        flexDirection: 'column',
        gap: '1px',
      },
      sourceLabel: {
        color: 'var(--dsw-alias-label-primary)',
        fontWeight: 500,
        overflow: 'hidden',
        textOverflow: 'ellipsis',
        whiteSpace: 'nowrap',
      },
      sourceAddress: {
        fontSize: '11px',
        color: 'var(--dsw-alias-label-secondary)',
        overflow: 'hidden',
        textOverflow: 'ellipsis',
        whiteSpace: 'nowrap',
      },
      sourceNumber: {
        textAlign: 'right',
        fontVariantNumeric: 'tabular-nums',
      },
      sourceCaret: {
        flex: '0 0 14px',
        width: '14px',
        padding: 0,
        border: 'none',
        background: 'transparent',
        color: 'var(--dsw-alias-label-secondary)',
        fontSize: '11px',
        lineHeight: '16px',
        cursor: 'pointer',
        outline: 'none',
        boxShadow: 'none',
      },
      modelName: {
        paddingLeft: '17px',
        color: 'var(--dsw-alias-label-primary)',
        overflow: 'hidden',
        textOverflow: 'ellipsis',
        whiteSpace: 'nowrap',
      },
      modelOf: {
        paddingLeft: '17px',
        fontSize: '11px',
        color: 'var(--dsw-alias-label-secondary)',
        overflow: 'hidden',
        textOverflow: 'ellipsis',
        whiteSpace: 'nowrap',
      },
      rankHead: {
        display: 'grid',
        gridTemplateColumns: 'minmax(0, 1.7fr) repeat(3, minmax(58px, 0.75fr))',
        gap: '8px',
        padding: '0 8px 2px',
        fontSize: '11px',
        color: 'var(--dsw-alias-label-secondary)',
      },
      rankRow: {
        display: 'grid',
        gridTemplateColumns: 'minmax(0, 1.7fr) repeat(3, minmax(58px, 0.75fr))',
        gap: '8px',
        alignItems: 'center',
        padding: '5px 8px',
        borderRadius: '8px',
        fontSize: '12px',
        cursor: 'pointer',
        outline: 'none',
        fontVariantNumeric: 'tabular-nums',
        transition: 'background-color 120ms ease',
      },
      note: {
        fontSize: '11px',
        color: 'var(--dsw-alias-label-secondary)',
        lineHeight: '16px',
      },
      emptyCard: {
        textAlign: 'center',
        padding: '48px 0',
        color: 'var(--dsw-alias-label-secondary)',
        fontSize: '12px',
      },
    }

    function makeLabel(t) {
      return function label(key) {
        const text = t(key)
        return typeof text === 'string' && text !== key ? text : FALLBACK[key]
      }
    }

    /** Keep a render failure visible on the page and on disk instead of blanking the panel. */
    function reportPanelError(payload) {
      try {
        fetch('/dsh-token-usage/client-error', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(payload),
          keepalive: true,
        }).catch(() => {})
      } catch {
        // Reporting is best effort; the on-page message still renders.
      }
    }

    class PanelErrorBoundary extends React.Component {
      constructor(props) {
        super(props)
        this.state = { error: null }
      }

      componentDidCatch(error, info) {
        this.setState({ error })
        reportPanelError({
          message: String((error && error.message) || error),
          stack: String((error && error.stack) || '').slice(0, 4000),
          componentStack: String((info && info.componentStack) || '').slice(0, 4000),
        })
      }

      render() {
        if (this.state.error) {
          return h('div', {
            style: {
              padding: '24px',
              fontSize: '12px',
              lineHeight: '18px',
              color: 'var(--dsw-alias-state-error-primary)',
              whiteSpace: 'pre-wrap',
              fontFamily: 'ui-monospace, monospace',
            },
          }, `${(this.props.label && this.props.label('panelFailed')) || 'Token usage panel failed'}: ${String((this.state.error && this.state.error.message) || this.state.error)}`)
        }
        return this.props.children
      }
    }

    /** Shared status/action strip used by both the bottom strip and main panel. */
    function ScanStatus({ data, label, inline }) {
      const scan = (data && data.scan && typeof data.scan === 'object') ? data.scan : {}
      const status = scan.status
      const remap = Boolean(data && data.remapNeeded)
      if (status !== 'failed' && status !== 'partial' && !remap) return null
      const nodes = []
      if (status === 'failed') {
        nodes.push(h('span', { key: 'failed', style: { color: 'var(--dsw-alias-state-error-primary)', fontWeight: 600 } },
          `${label('scanFailed')}${scan.error ? ` · ${label('scanError')} ${scan.error}` : ''}`))
      } else if (status === 'partial') {
        nodes.push(h('span', { key: 'partial', style: { color: 'var(--dsw-alias-state-warn-primary)', fontWeight: 600 } },
          `${label('scanPartial')} · ${label('scanIncompleteCount')} ${Number(scan.failed) || 0}${scan.error ? ` · ${scan.error}` : ''}`))
      }
      if (status === 'failed' || status === 'partial') {
        if (Number(scan.failedAt) > 0) {
          nodes.push(h('span', { key: 'failedAt', style: { color: 'var(--dsw-alias-label-secondary)' } },
            `${label('scanFailedAt')} ${formatScanTime(scan.failedAt)}`))
        }
        if (Number(scan.nextRetryAt) > 0) {
          nodes.push(h('span', { key: 'retryAt', style: { color: 'var(--dsw-alias-label-secondary)' } },
            `${label('scanRetrying')} · ${formatScanTime(scan.nextRetryAt)}`))
        } else if (scan.retryExhausted) {
          nodes.push(h('span', { key: 'exhausted', style: { color: 'var(--dsw-alias-state-warn-primary)' } }, label('scanRetryExhausted')))
        }
        nodes.push(h('button', {
          key: 'retry',
          type: 'button',
          style: { ...styles.stripButton, marginLeft: 0 },
          onClick: () => postUsageAction(ROUTE_RETRY),
        }, label('retry')))
      }
      if (remap) {
        nodes.push(h('span', { key: 'remap', style: { color: 'var(--dsw-alias-state-warn-primary)' } }, label('remapHint')))
        nodes.push(h('button', {
          key: 'rebuild',
          type: 'button',
          style: { ...styles.stripButton, marginLeft: 0 },
          onClick: () => postUsageAction(ROUTE_REBUILD),
        }, label('rebuild')))
      }
      return h('div', {
        style: inline
          ? { display: 'flex', alignItems: 'center', gap: '6px 10px', flexWrap: 'wrap', color: 'var(--dsw-alias-label-secondary)' }
          : { display: 'flex', alignItems: 'center', gap: '6px 10px', flexWrap: 'wrap', padding: '6px 10px', border: '1px solid var(--dsw-alias-border-l1)', borderRadius: '10px', background: 'var(--dsw-alias-bg-layer-1)', fontSize: '12px', lineHeight: '18px' },
      }, nodes)
    }

    function useLiveJson(url) {
      const [state, setState] = React.useState({ data: null, failed: false })
      const [revision, setRevision] = React.useState(0)
      React.useEffect(() => {
        const listener = () => setRevision(value => value + 1)
        refreshListeners.add(listener)
        return () => { refreshListeners.delete(listener) }
      }, [])
      React.useEffect(() => {
        let stopped = false
        let inFlight = false
        const tick = async () => {
          if (inFlight) return
          inFlight = true
          try {
            const response = await fetch(url, { cache: 'no-store' })
            if (!response.ok) throw new Error(String(response.status))
            const body = await response.json()
            if (!stopped && body && typeof body === 'object') setState({ data: body, failed: false })
          } catch {
            if (!stopped) setState((previous) => ({ data: previous.data, failed: true }))
          } finally {
            inFlight = false
          }
        }
        tick()
        return () => {
          stopped = true
        }
      }, [url, revision])
      return state
    }

    function Stat({ label, value, accent }) {
      return h('div', { style: styles.stat }, [
        h('span', { key: 'k', style: styles.statKey }, label),
        h('span', { key: 'v', style: accent ? styles.statValueAccent : styles.statValue }, value),
      ])
    }

    function BarChart({ points, ariaLabel, tr }) {
      const wrapRef = React.useRef(null)
      const [width, setWidth] = React.useState(720)
      const [hover, setHover] = React.useState(null)

      React.useEffect(() => {
        const node = wrapRef.current
        if (!node || typeof ResizeObserver === 'undefined') return undefined
        const measure = () => {
          const next = Math.round(node.getBoundingClientRect().width)
          if (next > 0) setWidth(next)
        }
        measure()
        const observer = new ResizeObserver(measure)
        observer.observe(node)
        return () => observer.disconnect()
      }, [])

      const pad = { top: 16, right: 16, bottom: 24, left: 52 }
      const height = 220
      const viewWidth = Math.max(200, width)
      const innerWidth = Math.max(120, viewWidth - pad.left - pad.right)
      const innerHeight = height - pad.top - pad.bottom
      const count = points.length

      let maxValue = 1
      for (const point of points) {
        const value = Number(point.total) || 0
        if (value > maxValue) maxValue = value
      }

      const band = count > 0 ? innerWidth / count : innerWidth
      const barWidth = Math.max(1, Math.min(28, band * 0.72))
      const baseline = pad.top + innerHeight
      const yAt = (value) => baseline - (Math.max(0, value) / maxValue) * innerHeight

      const ticks = [0, 0.25, 0.5, 0.75, 1].map((fraction) => ({
        value: maxValue * fraction,
        label: compact(maxValue * fraction),
      }))

      const labelIndices = []
      if (count > 0) {
        const wanted = Math.min(6, count)
        for (let step = 0; step < wanted; step += 1) {
          const index = wanted === 1 ? 0 : Math.round((step / (wanted - 1)) * (count - 1))
          if (!labelIndices.includes(index)) labelIndices.push(index)
        }
      }

      const onMove = (event) => {
        const rect = event.currentTarget.getBoundingClientRect()
        const ratioX = rect.width > 0 ? (event.clientX - rect.left) / rect.width : 0
        const index = Math.floor((ratioX * viewWidth - pad.left) / band)
        if (index < 0 || index >= count) {
          setHover(null)
          return
        }
        setHover({ index })
      }

      const hovered = hover && hover.index >= 0 && hover.index < count ? points[hover.index] : null
      const hoverCenter = hovered ? pad.left + band * hover.index + band / 2 : 0

      const bars = points.map((point, index) => {
        const value = Number(point.total) || 0
        if (value <= 0) return null
        const top = yAt(value)
        return h('rect', {
          key: `bar-${index}`,
          x: (pad.left + band * index + (band - barWidth) / 2).toFixed(1),
          y: top.toFixed(1),
          width: barWidth.toFixed(1),
          height: Math.max(1, baseline - top).toFixed(1),
          rx: Math.min(2, barWidth / 2).toFixed(1),
          fill: 'var(--dsw-alias-brand-primary)',
          opacity: hovered && hover.index === index ? 1 : 0.55,
        })
      })

      return h('div', { ref: wrapRef, style: { position: 'relative', width: '100%' } }, [
        h('svg', {
          key: 'svg',
          viewBox: `0 0 ${viewWidth} ${height}`,
          width: '100%',
          height,
          style: { display: 'block', overflow: 'visible' },
          role: 'img',
          'aria-label': ariaLabel,
        }, [
          ...ticks.map((tick, index) => h('line', {
            key: `grid-${index}`,
            x1: pad.left,
            x2: pad.left + innerWidth,
            y1: yAt(tick.value),
            y2: yAt(tick.value),
            stroke: 'var(--dsw-alias-border-l1)',
            strokeWidth: 1,
            opacity: tick.value === 0 ? 0.9 : 0.4,
          })),
          ...ticks.map((tick, index) => h('text', {
            key: `ylabel-${index}`,
            x: pad.left - 8,
            y: yAt(tick.value) + 4,
            textAnchor: 'end',
            fontSize: 11,
            fill: 'var(--dsw-alias-label-secondary)',
          }, tick.label)),
          hovered ? h('rect', {
            key: 'band',
            x: (pad.left + band * hover.index).toFixed(1),
            y: pad.top,
            width: band.toFixed(1),
            height: innerHeight,
            fill: 'var(--dsw-alias-label-primary)',
            opacity: 0.06,
          }) : null,
          ...bars,
          ...labelIndices.map((index) => h('text', {
            key: `xlabel-${index}`,
            x: Math.min(Math.max(pad.left + band * index + band / 2, pad.left + 10), pad.left + innerWidth - 10),
            y: height - 6,
            textAnchor: index === 0 ? 'start' : index === count - 1 ? 'end' : 'middle',
            fontSize: 11,
            fill: 'var(--dsw-alias-label-secondary)',
          }, shortDate(points[index].date))),
          h('rect', {
            key: 'hit',
            x: pad.left,
            y: pad.top,
            width: innerWidth,
            height: innerHeight,
            fill: 'transparent',
            onPointerMove: onMove,
            onPointerLeave: () => setHover(null),
          }),
        ]),
        hovered ? h('div', {
          key: 'tip',
          style: {
            position: 'absolute',
            pointerEvents: 'none',
            left: `${Math.min(Math.max(hoverCenter - 75, 0), Math.max(0, viewWidth - 160))}px`,
            top: '4px',
            minWidth: '152px',
            padding: '6px 10px',
            border: '1px solid var(--dsw-alias-border-l1)',
            borderRadius: '8px',
            background: 'var(--dsw-alias-bg-overlay)',
            color: 'var(--dsw-alias-label-primary)',
            fontSize: '11px',
            lineHeight: '17px',
            boxShadow: '0 6px 18px rgba(0, 0, 0, 0.18)',
            fontVariantNumeric: 'tabular-nums',
          },
        }, [
          h('div', { key: 'd', style: { fontWeight: 600, marginBottom: '2px' } }, hovered.date),
          ...SERIES.map((series) => h('div', {
            key: series.key,
            style: { display: 'flex', alignItems: 'center', gap: '6px' },
          }, [
            h('span', {
              key: 'sw',
              style: { width: '8px', height: '8px', borderRadius: '2px', background: series.color, opacity: series.opacity },
            }),
            h('span', { key: 'lb', style: { flex: '1 1 auto', color: 'var(--dsw-alias-label-secondary)' } }, tr(series.labelKey)),
            h('span', { key: 'v' }, exact(hovered[series.key])),
          ])),
        ]) : null,
      ])
    }

    /** Pie chart: each model's share of the total tokens in the range. */
    function PieChart({ rows, tr }) {
      const [hover, setHover] = React.useState(null)
      const items = (rows || [])
        .map((row) => ({ row, value: Math.max(0, Number(row.total) || 0) }))
        .filter((entry) => entry.value > 0)
      const grand = items.reduce((sum, entry) => sum + entry.value, 0)

      if (items.length === 0 || grand <= 0) {
        return h('div', {
          style: { textAlign: 'center', padding: '24px 0', color: 'var(--dsw-alias-label-secondary)', fontSize: '12px' },
        }, tr('noData'))
      }

      const cx = 100
      const cy = 100
      const radius = 82
      let cursor = -Math.PI / 2
      const slices = items.map((entry, index) => {
        const sweep = (entry.value / grand) * Math.PI * 2
        const start = cursor
        const end = start + sweep
        cursor = end
        const point = (angle) => [
          (cx + radius * Math.cos(angle)).toFixed(2),
          (cy + radius * Math.sin(angle)).toFixed(2),
        ]
        const [x1, y1] = point(start)
        const [x2, y2] = point(end)
        const share = entry.value / grand
        const mid = (start + end) / 2
        return {
          ...entry,
          id: entry.row.key === undefined ? `model-${index}` : entry.row.key,
          index,
          color: PIE_COLORS[index % PIE_COLORS.length],
          path: `M ${cx} ${cy} L ${x1} ${y1} A ${radius} ${radius} 0 ${sweep > Math.PI ? 1 : 0} 1 ${x2} ${y2} Z`,
          share,
          labelX: (cx + radius * 0.62 * Math.cos(mid)).toFixed(2),
          labelY: (cy + radius * 0.62 * Math.sin(mid)).toFixed(2),
        }
      })

      const sliceNode = (slice) => h(slices.length === 1 ? 'circle' : 'path', {
        key: `slice-${slice.id}`,
        ...(slices.length === 1 ? { cx, cy, r: radius } : { d: slice.path }),
        fill: slice.color,
        opacity: hover === null || hover === slice.id ? 1 : 0.32,
        stroke: 'var(--dsw-alias-bg-layer-1)',
        strokeWidth: 1,
        onPointerEnter: () => setHover(slice.id),
        onPointerLeave: () => setHover(null),
      }, [
        h('title', { key: 'tip' }, `${slice.row.label || slice.row.model}: ${exact(slice.row.total)} (${(slice.share * 100).toFixed(1)}%)`),
      ])

      const chart = h('svg', {
        viewBox: '0 0 200 200',
        width: 200,
        height: 200,
        style: { flex: '0 0 200px', display: 'block' },
        role: 'img',
        'aria-label': tr('shareTitle'),
      }, [
        ...slices.map(sliceNode),
        ...slices.filter((slice) => slice.share >= 0.08).map((slice) => h('text', {
          key: `label-${slice.id}`,
          x: slice.labelX,
          y: slice.labelY,
          textAnchor: 'middle',
          dominantBaseline: 'middle',
          fontSize: 10,
          fontWeight: 600,
          fill: '#FFFFFF',
          stroke: 'rgba(0,0,0,0.35)',
          strokeWidth: 2,
          paintOrder: 'stroke',
          pointerEvents: 'none',
        }, `${(slice.share * 100).toFixed(0)}%`)),
      ])

      const legendHead = h('div', { key: 'head', style: styles.pieLegendHead }, [
        h('span', { key: 'sw' }),
        h('span', { key: 'name' }, tr('model')),
        h('span', { key: 'value', style: styles.sourceNumber }, tr('total')),
        h('span', { key: 'pct', style: styles.sourceNumber }, tr('share')),
      ])
      const legendRows = slices.map((slice) => h('div', {
        key: `legend-${slice.id}`,
        role: 'img',
        tabIndex: 0,
        'aria-label': `${slice.row.label || slice.row.model}: ${exact(slice.row.total)} ${(slice.share * 100).toFixed(1)}%`,
        style: {
          ...styles.pieLegendRow,
          background: hover === slice.id ? 'var(--dsw-alias-bg-layer-2)' : 'transparent',
        },
        onPointerEnter: () => setHover(slice.id),
        onPointerLeave: () => setHover(null),
        onFocus: () => setHover(slice.id),
        onBlur: () => setHover(null),
        title: `${slice.row.label || slice.row.model}: ${exact(slice.row.total)} (${(slice.share * 100).toFixed(1)}%)`,
      }, [
        h('span', { key: 'sw', style: { ...styles.pieSwatch, background: slice.color } }),
        h('span', { key: 'name', style: styles.pieLegendName }, slice.row.label || slice.row.model),
        h('span', { key: 'value', style: styles.pieLegendValue }, compact(slice.row.total)),
        h('span', { key: 'pct', style: styles.pieLegendPercent }, `${(slice.share * 100).toFixed(1)}%`),
      ]))
      const legend = h('div', { style: styles.pieLegend }, [legendHead, ...legendRows])

      return h('div', { style: styles.pieBody }, [chart, legend])
    }

    /** Ranking of one model across all endpoints. */
    function ModelRankTable({ rows, activeKey, onSelect, t }) {
      const label = makeLabel(t)
      if (!rows || rows.length === 0) {
        return h('div', {
          style: { textAlign: 'center', padding: '18px 0', color: 'var(--dsw-alias-label-secondary)', fontSize: '12px' },
        }, label('noData'))
      }
      const grand = rows.reduce((sum, row) => sum + (Number(row.total) || 0), 0)
      const header = h('div', { key: 'head', style: styles.rankHead }, [
        h('span', { key: 'name' }, label('model')),
        h('span', { key: 'total', style: styles.sourceNumber }, label('total')),
        h('span', { key: 'share', style: styles.sourceNumber }, label('share')),
        h('span', { key: 'req', style: styles.sourceNumber }, label('requests')),
      ])
      const body = rows.map((row) => {
        const active = row.selectKey === activeKey
        const select = () => onSelect(active ? null : row.selectKey)
        return h('div', {
          key: row.key,
          role: 'button',
          tabIndex: 0,
          'aria-pressed': active,
          title: row.model,
          style: {
            ...styles.rankRow,
            background: active ? 'var(--dsw-alias-bg-layer-2)' : 'transparent',
          },
          onClick: select,
          onKeyDown: (event) => {
            if (event.key === 'Enter' || event.key === ' ') {
              event.preventDefault()
              select()
            }
          },
        }, [
          h('span', { key: 'name', style: styles.sourceLabel }, row.label || row.model),
          h('span', { key: 'total', style: styles.sourceNumber }, compact(row.total)),
          h('span', { key: 'share', style: styles.sourceNumber }, percent(row.total, grand)),
          h('span', { key: 'req', style: styles.sourceNumber }, exact(row.requests)),
        ])
      })
      return h('div', { style: { display: 'flex', flexDirection: 'column' } }, [header, ...body])
    }

    /** Two-level table: one endpoint row with its model rows nested beneath it. */
    function SourcesTable({ rows, activeKey, onSelect, t }) {
      const label = makeLabel(t)
      const [expanded, setExpanded] = React.useState(() => new Set())
      React.useEffect(() => {
        if (!activeKey || !activeKey.startsWith('m:')) return
        const parts = activeKey.slice(2).split(SELECT_SEP)
        if (parts.length < 2) return
        setExpanded((previous) => {
          if (previous.has(parts[0])) return previous
          const next = new Set(previous)
          next.add(parts[0])
          return next
        })
      }, [activeKey])

      if (!rows || rows.length === 0) {
        return h('div', {
          style: { textAlign: 'center', padding: '18px 0', color: 'var(--dsw-alias-label-secondary)', fontSize: '12px' },
        }, label('noData'))
      }
      const grand = rows.reduce((sum, row) => sum + (Number(row.total) || 0), 0)
      const header = h('div', { key: 'head', style: styles.sourceHead }, [
        h('span', { key: 'name' }, `${label('endpoint')} / ${label('model')}`),
        h('span', { key: 'total', style: styles.sourceNumber }, label('total')),
        h('span', { key: 'share', style: styles.sourceNumber }, label('share')),
        h('span', { key: 'req', style: styles.sourceNumber }, label('requests')),
        h('span', { key: 'hit', style: styles.sourceNumber }, label('cacheHit')),
      ])

      const numberCells = (row) => [
        h('span', { key: 'total', style: styles.sourceNumber }, compact(row.total)),
        h('span', { key: 'share', style: styles.sourceNumber }, percent(row.total, grand)),
        h('span', { key: 'req', style: styles.sourceNumber }, exact(row.requests)),
        h('span', {
          key: 'hit',
          style: styles.sourceNumber,
        }, row.cacheHitRate == null ? '—' : `${(row.cacheHitRate * 100).toFixed(1)}%`),
      ]

      const body = []
      for (const row of rows) {
        const active = row.selectKey === activeKey
        const open = expanded.has(row.key)
        const select = () => onSelect(active ? null : row.selectKey)
        const toggle = (event) => {
          event.stopPropagation()
          event.preventDefault()
          setExpanded((previous) => {
            const next = new Set(previous)
            if (next.has(row.key)) next.delete(row.key)
            else next.add(row.key)
            return next
          })
        }
        body.push(h('div', {
          key: `e:${row.key}`,
          role: 'button',
          tabIndex: 0,
          'aria-pressed': active,
          style: {
            ...styles.sourceRow,
            background: active ? 'var(--dsw-alias-bg-layer-2)' : 'transparent',
          },
          onClick: select,
          onKeyDown: (event) => {
            if (event.key === 'Enter' || event.key === ' ') {
              event.preventDefault()
              select()
            }
          },
        }, [
          h('div', { key: 'name', style: styles.sourceName }, [
            h('div', { key: 'line', style: { display: 'flex', alignItems: 'center', gap: '4px', minWidth: 0 } }, [
              h('button', {
                key: 'caret',
                type: 'button',
                style: styles.sourceCaret,
                'aria-label': open ? label('collapse') : label('expand'),
                'aria-expanded': open ? 'true' : 'false',
                onClick: toggle,
              }, open ? '▾' : '▸'),
              h('span', { key: 'l', style: styles.sourceLabel }, row.label || row.key),
            ]),
            h('span', { key: 'a', style: styles.sourceAddress }, row.address || label('addressUnknown')),
          ]),
          ...numberCells(row),
        ]))

        if (!open) continue
        const models = row.models || []
        if (models.length === 0) {
          body.push(h('div', {
            key: `e:${row.key}:none`,
            style: { padding: '4px 8px 6px 24px', color: 'var(--dsw-alias-label-secondary)', fontSize: '11px' },
          }, label('noData')))
          continue
        }
        for (const model of models) {
          const modelActive = model.selectKey === activeKey
          const modelSelect = () => onSelect(modelActive ? null : model.selectKey)
          body.push(h('div', {
            key: model.selectKey,
            role: 'button',
            tabIndex: 0,
            'aria-pressed': modelActive,
            title: model.model,
            style: {
              ...styles.sourceRow,
              background: modelActive ? 'var(--dsw-alias-bg-layer-2)' : 'transparent',
            },
            onClick: modelSelect,
            onKeyDown: (event) => {
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault()
                modelSelect()
              }
            },
          }, [
            h('div', { key: 'name', style: styles.sourceName }, [
              h('span', { key: 'm', style: styles.modelName }, model.label || model.model),
              h('span', { key: 'of', style: styles.modelOf }, `${label('endpoint')}: ${row.label || row.key}`),
            ]),
            ...numberCells(model),
          ]))
        }
      }
      return h('div', { style: { display: 'flex', flexDirection: 'column' } }, [header, ...body])
    }

    function createStrip(t, openPanel) {
      const label = makeLabel(t)
      return function TokenUsageStrip() {
        const { data, failed } = useLiveJson(ROUTE_TODAY)
        const totals = data || {}
        const pending = !data
        const scan = (data && data.scan && typeof data.scan === 'object') ? data.scan : {}
        // A cold list failure has updatedAt=0: do not present the zero-filled
        // placeholder as "no usage". A warm failure keeps the last successful
        // numbers visible together with the failure banner.
        const unavailable = failed || (scan.status === 'failed' && !(Number(data && data.updatedAt) > 0))
        const unattributed = Number(data && data.unattributedAttempts) || 0
        const title = data && !unavailable
          ? [
              `${label('miss')} ${exact(totals.inputMiss)}`,
              `${label('hit')} ${exact(totals.inputHit)}`,
              `${label('output')} ${exact(totals.output)}`,
              `${label('total')} ${exact(totals.total)}`,
              `${label('chars')} ${exact(totals.chars)}`,
            ].join('  |  ')
          : ''

        const items = [
          { key: 'miss', value: totals.inputMiss },
          { key: 'hit', value: totals.inputHit },
          { key: 'output', value: totals.output },
          { key: 'total', value: totals.total, total: true },
        ]

        return h('div', { style: styles.strip, title }, [
          h('span', { key: 'title', style: styles.stripTitle }, label('title')),
          ...items.map((item) => h('span', { key: item.key, style: styles.stripItem }, [
            h('span', { key: 'k', style: styles.stripKey }, label(item.key)),
            h('span', {
              key: 'v',
              style: item.total ? styles.stripTotal : styles.stripValue,
            }, unavailable ? label('unavailable') : pending ? '…' : compact(item.value)),
          ])),
          h('span', { key: 'ratio', style: styles.stripItem }, [
            h('span', { key: 'k', style: styles.stripKey }, label('tokensPerChar')),
            h('span', { key: 'v', style: styles.stripValue }, pending || unavailable ? '—' : ratio(data.tokensPerChar)),
          ]),
          unattributed > 0
            ? h('span', {
                key: 'unattributed',
                style: styles.stripItem,
                title: label('unattributedHint'),
              }, [
                h('span', { key: 'k', style: { ...styles.stripKey, color: 'var(--dsw-alias-state-warn-primary)' } }, label('unattributed')),
                h('span', { key: 'v', style: { ...styles.stripValue, color: 'var(--dsw-alias-state-warn-primary)' } }, exact(unattributed)),
              ])
            : null,
          data && (data.scanning || scan.status === 'scanning')
            ? h('span', { key: 'scan', style: { color: 'var(--dsw-alias-state-warn-primary)' } }, label('scanning'))
            : null,
          h(ScanStatus, { key: 'status', data, label, inline: true }),
          h('button', {
            key: 'open',
            type: 'button',
            style: styles.stripButton,
            onClick: openPanel,
          }, label('detail')),
        ])
      }
    }

    function createPanel(t, closePanel) {
      const label = makeLabel(t)
      return function TokenUsagePanel() {
        const [range, setRange] = React.useState(RANGES[1])
        const [selected, setSelected] = React.useState(null)
        const url = `${ROUTE_SOURCES}?days=${range}`
        const { data, failed } = useLiveJson(url)
        const endpoints = (data && data.endpoints) || []
        const models = (data && data.models) || []
        const allRows = [...models]
        for (const endpoint of endpoints) {
          allRows.push(endpoint)
          if (Array.isArray(endpoint.models)) allRows.push(...endpoint.models)
        }
        const activeRow = selected ? allRows.find((row) => row.selectKey === selected) || null : null
        // Stats and charts always cover all APIs; a table row is only a highlight.
        const points = (data && data.points) || []
        const totals = (data && data.totals) || {}
        const scan = (data && data.scan && typeof data.scan === 'object') ? data.scan : {}
        const status = scan.status
        // Keep warm numbers visible on a failed refresh, but never render the
        // zero-filled cold placeholder as "no usage recorded".
        const unavailable = failed || (status === 'failed' && !(Number(data && data.updatedAt) > 0))
        const unattributed = Number(data && data.unattributedAttempts) || 0
        const unattributedTokens = Number(data && data.unattributed && data.unattributed.tokens) || 0

        // Every state-dependent property is written in both states, so nothing is
        // ever "left over" from the previously selected chip. No border is drawn at
        // all: the selection reads as a filled pill, and there is no ring that could
        // survive a deselection.
        const chipStyle = (active) => ({
          ...styles.chip,
          background: active ? 'var(--dsw-alias-bg-layer-2)' : 'transparent',
          color: active ? 'var(--dsw-alias-label-primary)' : 'var(--dsw-alias-label-secondary)',
          fontWeight: active ? 600 : 400,
        })

        const chips = RANGES.map((value) => h('span', {
          key: value,
          role: 'button',
          tabIndex: 0,
          'aria-pressed': value === range,
          style: chipStyle(value === range),
          onClick: () => setRange(value),
          onKeyDown: (event) => {
            if (event.key === 'Enter' || event.key === ' ') {
              event.preventDefault()
              setRange(value)
            }
          },
        }, label(`range${value}`)))

        const stats = [
          { key: 'total', value: totals.total, accent: true },
          { key: 'dailyAverage', value: totals.dailyAverage },
          { key: 'miss', value: totals.inputMiss },
          { key: 'hit', value: totals.inputHit },
          { key: 'output', value: totals.output },
          { key: 'chars', value: totals.chars },
          { key: 'tokensPerChar', value: totals.tokensPerChar, formatted: true },
        ]

        return h('div', { style: styles.page }, [
          h('div', { key: 'header', style: styles.header }, [
            h('span', { key: 'title', style: styles.headerTitle }, label('panelTitle')),
            activeRow
              ? h('span', {
                  key: 'active',
                  style: { fontSize: '12px', color: 'var(--dsw-alias-label-secondary)' },
                }, `· ${activeRow.label || activeRow.model}`)
              : null,
            activeRow
              ? h('button', {
                  key: 'clear',
                  type: 'button',
                  style: { ...styles.stripButton, marginLeft: 0 },
                  onClick: () => setSelected(null),
                }, label('clearHighlight'))
              : null,
            h('span', { key: 'spacer', style: styles.headerSpacer }),
            data && (data.scanning || status === 'scanning')
              ? h('span', { key: 'scan', style: { fontSize: '12px', color: 'var(--dsw-alias-state-warn-primary)' } }, label('scanning'))
              : null,
            h('button', {
              key: 'close',
              type: 'button',
              style: styles.stripButton,
              onClick: closePanel,
            }, label('close')),
          ]),
          h(ScanStatus, { key: 'scan-status', data, label }),
          unattributed > 0
            ? h('div', {
                key: 'unattributed',
                style: { ...styles.note, color: 'var(--dsw-alias-state-warn-primary)' },
              }, `${label('unattributed')}: ${exact(unattributed)}${unattributedTokens > 0 ? ` · ${compact(unattributedTokens)} ${label('total')}` : ''} · ${label('unattributedHint')}`)
            : null,
          h('div', { key: 'chips', style: styles.chips }, chips),
          h('div', { key: 'stats', style: styles.stats }, stats.map((stat) => h(Stat, {
            key: stat.key,
            label: label(stat.key),
            accent: stat.accent,
            value: unavailable
              ? '—'
              : stat.formatted
                ? ratio(stat.value)
                : compact(stat.value),
          }))),
          h('div', { key: 'chart', style: styles.chartCard }, [
            unavailable
              ? h('div', { key: 'failed', style: styles.emptyCard }, label('unavailable'))
              : !data
                ? h('div', { key: 'loading', style: styles.emptyCard }, label('loading'))
                : points.length > 0 && (totals.total > 0)
                  ? h(BarChart, { key: 'bars', points, ariaLabel: label('total'), tr: label })
                  : status === 'failed'
                    ? h('div', { key: 'failed-scan', style: { ...styles.emptyCard, color: 'var(--dsw-alias-state-error-primary)' } }, label('scanFailed'))
                    : status === 'partial'
                      ? h('div', { key: 'partial-scan', style: { ...styles.emptyCard, color: 'var(--dsw-alias-state-warn-primary)' } }, label('scanPartial'))
                      : h('div', { key: 'empty', style: styles.emptyCard }, label('noData')),
          ]),
          h('div', { key: 'share', style: styles.pieCard }, [
            h('div', { key: 'title', style: styles.pieTitle }, label('shareTitle')),
            unavailable
              ? h('div', { key: 'failed', style: styles.emptyCard }, label('unavailable'))
              : !data
                ? h('div', { key: 'loading', style: styles.emptyCard }, label('loading'))
                : (status === 'failed' || status === 'partial') && models.length === 0
                  ? h('div', {
                      key: 'scan-empty',
                      style: { ...styles.emptyCard, color: status === 'failed' ? 'var(--dsw-alias-state-error-primary)' : 'var(--dsw-alias-state-warn-primary)' },
                    }, label(status === 'failed' ? 'scanFailed' : 'scanPartial'))
                  : h(PieChart, { key: 'pie', rows: models, tr: label }),
            h('div', { key: 'shareNote', style: styles.note }, label('shareNote')),
          ]),
          h('div', { key: 'models', style: styles.sourceCard }, [
            h('div', {
              key: 'head',
              style: { display: 'flex', alignItems: 'center', gap: '8px', padding: '0 8px 2px' },
            }, [
              h('span', {
                key: 'title',
                style: { fontSize: '12px', fontWeight: 600, color: 'var(--dsw-alias-label-primary)' },
              }, label('modelsTitle')),
            ]),
            unavailable || (models.length === 0 && (status === 'failed' || status === 'partial'))
              ? h('div', { key: 'rank-state', style: styles.emptyCard },
                  failed ? label('unavailable') : label(status === 'partial' ? 'scanPartial' : 'scanFailed'))
              : h(ModelRankTable, {
                  key: 'rank',
                  rows: models,
                  activeKey: selected,
                  onSelect: setSelected,
                  t,
                }),
            h('div', { key: 'modelNote', style: styles.note }, label('modelNote')),
          ]),
          h('div', { key: 'sources', style: styles.sourceCard }, [
            h('div', {
              key: 'head',
              style: { display: 'flex', alignItems: 'center', gap: '8px', padding: '0 8px 2px' },
            }, [
              h('span', {
                key: 'title',
                style: { fontSize: '12px', fontWeight: 600, color: 'var(--dsw-alias-label-primary)' },
              }, label('sourcesTitle')),
            ]),
            unavailable || (endpoints.length === 0 && (status === 'failed' || status === 'partial'))
              ? h('div', { key: 'table-state', style: styles.emptyCard },
                  failed ? label('unavailable') : label(status === 'partial' ? 'scanPartial' : 'scanFailed'))
              : h(SourcesTable, {
                  key: 'table',
                  rows: endpoints,
                  activeKey: selected,
                  onSelect: setSelected,
                  t,
                }),
            h('div', { key: 'sourceNote', style: styles.note }, label('sourceNote')),
          ]),
          h('div', { key: 'note', style: styles.note }, label('note')),
        ])
      }
    }

    function PanelIcon({ size, active }) {
      const edge = Math.round(Number(size) || 18)
      const color = active ? 'var(--dsw-alias-label-primary)' : 'var(--dsw-alias-label-secondary)'
      return h('svg', {
        viewBox: '0 0 64 64',
        width: edge,
        height: edge,
        style: { display: 'block' },
        'aria-hidden': true,
      }, [
        h('rect', { key: 'b1', x: 12, y: 34, width: 8, height: 18, rx: 3, fill: color }),
        h('rect', { key: 'b2', x: 24, y: 26, width: 8, height: 26, rx: 3, fill: color, opacity: 0.85 }),
        h('rect', { key: 'b3', x: 36, y: 18, width: 8, height: 34, rx: 3, fill: color, opacity: 0.7 }),
        h('rect', { key: 'b4', x: 48, y: 12, width: 8, height: 40, rx: 3, fill: color, opacity: 0.55 }),
      ])
    }

    return {
      inject: ['slots', 'locale', 'layout', 'remote'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, { zh: DICT.zh, en: DICT.en }))

        ctx.effect(() => {
          // Durable turn/end gives an immediate visible refresh when the Client
          // carrier forwards it. Host-published aggregate revisions arrive over
          // an authenticated EventSource; visibility covers a returning tab.
          let stopped = false
          let source = null
          let lastSignal = -1
          let dayTimer
          let watchedDay = localDayKey(Date.now())
          // `requestRefresh` is debounced and only touches mounted consumers.
          // Day changes never call a scan or rebuild route, so successful
          // aggregate revision/updatedAt stay untouched.
          const scheduleDayWatch = () => {
            if (stopped) return
            if (dayTimer !== undefined) {
              clearTimeout(dayTimer)
              dayTimer = undefined
            }
            const current = Date.now()
            const currentDay = localDayKey(current)
            if (currentDay !== watchedDay) {
              watchedDay = currentDay
              requestRefresh()
            }
            const delay = Math.min(Math.max(1, msUntilNextLocalMidnight(current)), DAY_WATCH_MAX_MS)
            dayTimer = setTimeout(() => {
              dayTimer = undefined
              if (stopped) return
              scheduleDayWatch()
            }, delay)
          }
          scheduleDayWatch()
          const onRevision = (event) => {
            if (stopped || !event || typeof event.data !== 'string') return
            let body
            try {
              body = JSON.parse(event.data)
            } catch {
              return
            }
            if (!body || typeof body !== 'object') return
            const signal = Number.isFinite(Number(body.signal))
              ? Number(body.signal)
              : Number(body.revision) || 0
            if (signal === lastSignal) return
            lastSignal = signal
            requestRefresh()
          }
          const connectSource = () => {
            if (stopped || typeof EventSource === 'undefined') return
            try {
              source = new EventSource(ROUTE_EVENTS)
              source.addEventListener('revision', onRevision)
              source.onmessage = onRevision
            } catch {
              source = null
            }
          }
          connectSource()
          let stopTurnEnd = () => {}
          try {
            if (typeof ctx.remote.$on === 'function') stopTurnEnd = ctx.remote.$on('turn/end', requestRefresh) || (() => {})
          } catch {
            // Not forwarded in this DSH build; SSE revisions still cover it.
          }
          const stopReset = ctx.on('connection/reset', () => {
            requestRefresh()
            scheduleDayWatch()
            if (!source) connectSource()
          })
          const onVisible = () => {
            if (stopped) return
            if (document.visibilityState === 'visible') {
              requestRefresh()
              scheduleDayWatch()
              if (!source) connectSource()
            }
          }
          document.addEventListener('visibilitychange', onVisible)
          return () => {
            stopped = true
            stopTurnEnd()
            stopReset()
            if (dayTimer !== undefined) {
              clearTimeout(dayTimer)
              dayTimer = undefined
            }
            if (source) {
              try {
                source.removeEventListener('revision', onRevision)
                source.close()
              } catch {
                // The EventSource may already be closed by the host.
              }
              source = null
            }
            document.removeEventListener('visibilitychange', onVisible)
            if (refreshTimer !== undefined) {
              clearTimeout(refreshTimer)
              refreshTimer = undefined
            }
          }
        })

        const t = ctx.locale.bind(NS)
        const openPanel = () => {
          try {
            ctx.layout.selectPanel(PANEL_KEY)
          } catch {
            // The panel key is registered below; a failure here means it is not mounted yet.
          }
        }
        const closePanel = () => {
          try {
            ctx.layout.selectPanel(null)
          } catch {
            // Nothing to restore.
          }
        }

        const Strip = createStrip(t, openPanel)
        const Panel = createPanel(t, closePanel)

        function GuardedPanel() {
          return h(PanelErrorBoundary, { label: t }, h(Panel))
        }

        ctx.slots.inject('shell.bottom', () => ctx.slots.register({
          name: 'shell.bottom',
          priority: SHELL_BOTTOM_PRIORITY,
        }, Strip))

        ctx.slots.inject('main', () => ctx.slots.register({
          name: 'main',
          key: PANEL_KEY,
        }, GuardedPanel))

        ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
          name: 'sidebar.panellist',
          id: PANEL_KEY,
          order: 20,
          label: () => t('panelTitle') === 'panelTitle' ? FALLBACK.panelTitle : t('panelTitle'),
        }, PanelIcon))
      },
    }
  },
})
