/**
 * Client half of `@local/mcp-console`.
 *
 * One sidebar entry at `sidebar.panellist` and its view at the `main` slot.
 * Everything is drawn with inline styles and DSH theme variables; no CSS file
 * and no stylesheet tag is injected.
 */
window.__ModuleLoader__.load({
  id: '@local/mcp-console',
  factory(require) {
    const React = require('react')
    const { useEffect, useState, useCallback } = React
    const h = React.createElement

    const NS = 'mcp-console'
    const API = '/mcp-console/api'
    const PANEL_KEY = 'mcp-console'

    const DICT = {
      en: {
        panelTitle: 'MCP manager',
        title: 'MCP server manager',
        hint: 'View live status, add / edit / remove configured servers, toggle, restart and probe.',
        live: 'Live',
        streamFailed: 'Status stream failed',
        nsHint: 'Settings namespace',
        refresh: 'Refresh',
        add: 'Add server',
        edit: 'Edit',
        save: 'Save',
        cancel: 'Cancel',
        restart: 'Restart',
        probe: 'Probe',
        remove: 'Delete',
        confirmDelete: 'Delete this MCP server configuration?',
        name: 'Name',
        transport: 'Transport',
        status: 'Status',
        enabled: 'Enabled',
        actions: 'Actions',
        command: 'Command',
        args: 'Arguments (one per line)',
        cwd: 'Working directory',
        url: 'URL',
        headers: 'Headers (JSON)',
        env: 'Environment (JSON)',
        startupTimeoutMs: 'Startup timeout (ms)',
        toolCallTimeoutMs: 'Tool call timeout (ms)',
        closeTimeoutMs: 'Close timeout (ms)',
        reconnect: 'Reconnect policy (JSON)',
        probeResult: 'Probe result',
        loading: 'Loading…',
        empty: 'No MCP servers yet. Use “Add server” to create one.',
        saved: 'saved',
        deleted: 'deleted',
        restarted: 'restarted',
        enable: 'Enable',
        disable: 'Disable',
        on: 'on',
        off: 'off',
        configured: 'from settings',
        profileRow: 'profile row',
        plugin: 'plugin-registered',
        nameRequired: 'Enter a server name first',
        loadFailed: 'The server list could not be loaded. Please retry.',
        operationFailed: 'The operation failed. Please retry.',
        probeFailed: 'The probe failed. Please retry.',
      },
      zh: {
        panelTitle: 'MCP 管理',
        title: 'MCP 服务器管理',
        hint: '查看实时状态，增删改配置来源的服务器，并可启停、重启与探测。',
        live: '实时',
        streamFailed: '状态推送中断',
        nsHint: '设置命名空间',
        refresh: '刷新',
        add: '新增服务器',
        edit: '编辑',
        save: '保存',
        cancel: '取消',
        restart: '重启',
        probe: '探测',
        remove: '删除',
        confirmDelete: '确定删除这个 MCP 服务器配置？',
        name: '名称',
        transport: '传输',
        status: '状态',
        enabled: '启用',
        actions: '操作',
        command: '命令',
        args: '参数（每行一个）',
        cwd: '工作目录',
        url: 'URL',
        headers: '请求头（JSON）',
        env: '环境变量（JSON）',
        startupTimeoutMs: '启动超时（毫秒）',
        toolCallTimeoutMs: '工具调用超时（毫秒）',
        closeTimeoutMs: '关闭超时（毫秒）',
        reconnect: '重连策略（JSON）',
        probeResult: '探测结果',
        loading: '正在读取…',
        empty: '还没有 MCP 服务器。点击「新增服务器」创建一条配置。',
        saved: '已保存',
        deleted: '已删除',
        restarted: '已重启',
        enable: '启用',
        disable: '停用',
        on: '开',
        off: '关',
        configured: '配置来源',
        profileRow: '配置文件',
        plugin: '插件注册',
        nameRequired: '请先填写服务器名称',
        loadFailed: '无法读取服务器列表，请重试。',
        operationFailed: '操作失败，请重试。',
        probeFailed: '探测失败，请重试。',
      },
    }

    const S = {
      root: {
        display: 'flex', flexDirection: 'column', gap: '12px',
        padding: '16px 20px 28px', height: '100%', minHeight: 0, boxSizing: 'border-box',
        overflowX: 'hidden', overflowY: 'auto',
        color: 'var(--dsw-alias-label-primary, #e6e6e6)',
      },
      head: { display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap' },
      title: { margin: 0, fontSize: '16px', fontWeight: 600 },
      hint: { margin: 0, fontSize: '12px', lineHeight: 1.6, color: 'var(--dsw-alias-label-secondary, #9aa0aa)' },
      error: { margin: 0, fontSize: '12px', color: 'var(--dsw-alias-state-error-primary, #ff8b8b)' },
      notice: { margin: 0, fontSize: '12px', color: 'var(--dsw-alias-state-success-primary, #79d3a4)' },
      toolbar: { display: 'flex', gap: '8px', flexWrap: 'wrap' },
      button: {
        padding: '5px 10px', border: '1px solid var(--dsw-alias-border-l1, rgba(255,255,255,.12))',
        borderRadius: '6px', background: 'transparent', color: 'var(--dsw-alias-label-primary, #e6e6e6)',
        fontSize: '12px', cursor: 'pointer', fontFamily: 'inherit',
      },
      primary: {
        padding: '5px 12px', border: '1px solid var(--dsw-alias-brand-primary, #4f7cff)',
        borderRadius: '6px', background: 'var(--dsw-alias-brand-primary, #4f7cff)',
        color: 'var(--dsw-alias-bg-base, #1f2024)', fontSize: '12px', cursor: 'pointer', fontFamily: 'inherit',
      },
      danger: {
        padding: '4px 8px', border: '1px solid var(--dsw-alias-state-error-primary, #ff8b8b)',
        borderRadius: '6px', background: 'transparent', color: 'var(--dsw-alias-state-error-primary, #ff8b8b)',
        fontSize: '11px', cursor: 'pointer', fontFamily: 'inherit',
      },
      mini: {
        padding: '4px 8px', border: '1px solid var(--dsw-alias-border-l1, rgba(255,255,255,.12))',
        borderRadius: '6px', background: 'transparent', color: 'var(--dsw-alias-label-primary, #e6e6e6)',
        fontSize: '11px', cursor: 'pointer', fontFamily: 'inherit',
      },
      disabled: { opacity: 0.45, cursor: 'default' },
      tableWrap: {
        border: '1px solid var(--dsw-alias-border-l1, rgba(255,255,255,.12))', borderRadius: '8px',
        background: 'var(--dsw-alias-bg-layer-1, rgba(255,255,255,.04))', overflow: 'auto',
      },
      table: { width: '100%', borderCollapse: 'collapse', fontSize: '12px' },
      th: {
        textAlign: 'left', padding: '8px 10px', whiteSpace: 'nowrap', fontWeight: 500,
        borderBottom: '1px solid var(--dsw-alias-border-l1, rgba(255,255,255,.12))',
        color: 'var(--dsw-alias-label-secondary, #9aa0aa)',
      },
      td: {
        padding: '8px 10px', verticalAlign: 'middle',
        borderBottom: '1px solid var(--dsw-alias-border-l1, rgba(255,255,255,.08))',
      },
      nameCell: { fontWeight: 500, wordBreak: 'break-all' },
      subCell: { marginTop: '2px', fontSize: '11px', color: 'var(--dsw-alias-label-secondary, #9aa0aa)' },
      statusOk: { color: 'var(--dsw-alias-state-success-primary, #79d3a4)' },
      statusBad: { color: 'var(--dsw-alias-state-error-primary, #ff8b8b)' },
      statusIdle: { color: 'var(--dsw-alias-label-secondary, #9aa0aa)' },
      actionBar: { display: 'flex', gap: '6px', flexWrap: 'wrap' },
      empty: { padding: '18px', textAlign: 'center', fontSize: '12px', color: 'var(--dsw-alias-label-secondary, #9aa0aa)' },
      toggle: {
        position: 'relative', flex: '0 0 auto', width: '34px', height: '20px',
        boxSizing: 'border-box', border: '1px solid var(--dsw-alias-label-secondary, #9aa0aa)',
        borderRadius: '999px', padding: 0,
        background: 'var(--dsw-alias-bg-layer-2, rgba(128,128,128,.35))', cursor: 'pointer',
      },
      toggleOn: {
        background: 'var(--dsw-alias-brand-primary, #4f7cff)',
        borderColor: 'var(--dsw-alias-brand-primary, #4f7cff)',
      },
      knob: {
        position: 'absolute', top: '3px', left: '3px', width: '14px', height: '14px',
        borderRadius: '50%', background: 'var(--dsw-alias-label-secondary, #9aa0aa)',
      },
      knobOn: {
        transform: 'translateX(14px)',
        background: 'var(--dsw-alias-bg-base, #1f2024)',
      },
      form: {
        display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: '10px 14px',
        padding: '12px', border: '1px solid var(--dsw-alias-border-l1, rgba(255,255,255,.12))',
        borderRadius: '8px', background: 'var(--dsw-alias-bg-layer-1, rgba(255,255,255,.04))',
      },
      full: { gridColumn: '1 / -1' },
      field: { display: 'flex', flexDirection: 'column', gap: '4px', minWidth: 0 },
      label: { fontSize: '11px', color: 'var(--dsw-alias-label-secondary, #9aa0aa)' },
      input: {
        width: '100%', boxSizing: 'border-box', padding: '5px 7px',
        border: '1px solid var(--dsw-alias-border-l1, rgba(255,255,255,.12))', borderRadius: '4px',
        background: 'transparent', color: 'var(--dsw-alias-label-primary, #e6e6e6)',
        fontSize: '12px', fontFamily: 'inherit',
      },
      readOnly: { opacity: 0.6, cursor: 'default' },
      textarea: {
        minHeight: '66px', resize: 'vertical', fontFamily: 'monospace', lineHeight: 1.5,
      },
      checkboxRow: { display: 'flex', alignItems: 'center', gap: '6px', fontSize: '12px' },
      formActions: { gridColumn: '1 / -1', display: 'flex', gap: '8px', flexWrap: 'wrap' },
      probeWrap: { display: 'flex', flexDirection: 'column', gap: '4px' },
      probeBox: {
        margin: 0, padding: '10px', maxHeight: '220px', overflow: 'auto',
        border: '1px solid var(--dsw-alias-border-l1, rgba(255,255,255,.12))', borderRadius: '6px',
        background: 'var(--dsw-alias-bg-layer-1, rgba(255,255,255,.04))',
        color: 'var(--dsw-alias-label-secondary, #9aa0aa)',
        fontSize: '11px', lineHeight: 1.5, whiteSpace: 'pre-wrap', wordBreak: 'break-all',
      },
    }

    function transportOf(row) {
      if (row?.transport === 'stdio' || row?.transport === 'streamable-http') return row.transport
      if (typeof row?.url === 'string' && row.url) return 'streamable-http'
      if (typeof row?.command === 'string' && row.command) return 'stdio'
      return '—'
    }

    function statusStyle(status, base) {
      const text = typeof status === 'string' ? status : ''
      if (text.includes('connected') && !text.includes('dis')) return { ...base, ...S.statusOk }
      if (text.includes('failed') || text.includes('error')) return { ...base, ...S.statusBad }
      return { ...base, ...S.statusIdle }
    }

    function Toggle({ checked, disabled, busy, label, onClick }) {
      return h('button', {
        type: 'button', role: 'switch', 'aria-checked': checked ? 'true' : 'false',
        'aria-label': label, title: label, disabled: disabled || busy,
        style: {
          ...S.toggle,
          ...(checked ? S.toggleOn : null),
          ...(disabled || busy ? S.disabled : null),
        },
        onClick,
      }, h('span', { style: { ...S.knob, ...(checked ? S.knobOn : null) } }))
    }

    function PanelIcon({ size, active }) {
      const edge = Math.round(Number(size) || 18)
      const color = active ? 'var(--dsw-alias-label-primary)' : 'var(--dsw-alias-label-secondary)'
      return h('svg', {
        viewBox: '0 0 64 64', width: edge, height: edge,
        style: { display: 'block' }, 'aria-hidden': true,
      }, [
        h('rect', { key: 'box', x: 10, y: 12, width: 44, height: 38, rx: 7, fill: 'none', stroke: color, 'stroke-width': 5 }),
        h('circle', { key: 'dot1', cx: 22, cy: 25, r: 3.5, fill: color }),
        h('circle', { key: 'dot2', cx: 22, cy: 37, r: 3.5, fill: color, opacity: 0.6 }),
        h('path', { key: 'lines', d: 'M33 25h13M33 37h13', stroke: color, 'stroke-width': 4, 'stroke-linecap': 'round' }),
      ])
    }

    const emptyForm = () => ({
      name: '', transport: 'stdio', command: '', args: '',
      cwd: '', url: '', headers: '', env: '', enabled: true,
      startupTimeoutMs: '', toolCallTimeoutMs: '', closeTimeoutMs: '', reconnect: '',
    })

    function Panel({ t, ctx }) {
      const [rows, setRows] = useState([])
      const [ns, setNs] = useState('')
      const [loading, setLoading] = useState(true)
      const [error, setError] = useState('')
      const [notice, setNotice] = useState('')
      const [busy, setBusy] = useState('')
      const [showForm, setShowForm] = useState(false)
      const [editing, setEditing] = useState(null)
      const [form, setForm] = useState(emptyForm)
      const [probeResult, setProbeResult] = useState('')
      const [live, setLive] = useState(false)

      const fetchRows = useCallback(async () => {
        const response = await fetch(API, { credentials: 'same-origin' })
        let data = {}
        try { data = await response.json() } catch { /* keep empty */ }
        if (!response.ok || !data.ok) throw new Error(data.error || `HTTP ${response.status}`)
        setRows(Array.isArray(data.servers) ? data.servers : [])
        setNs(typeof data.ns === 'string' ? data.ns : '')
      }, [])

      const load = useCallback(async () => {
        setLoading(true)
        setError('')
        try {
          await fetchRows()
        } catch {
          setError(t('loadFailed'))
        } finally {
          setLoading(false)
        }
      }, [fetchRows, t])

      useEffect(() => { void load() }, [load])

      // The built-in manager already publishes status through Remote. Ride that
      // stream instead of polling; `watch` yields the full list on subscribe
      // and again after every status or entry change.
      useEffect(() => {
        const remote = ctx && ctx.remote && ctx.remote.mcpManager
        if (!remote || typeof remote.watch !== 'function') return undefined
        const controller = new AbortController()
        let timer = null
        void (async () => {
          try {
            for await (const batch of remote.watch(controller.signal)) {
              if (controller.signal.aborted) break
              setLive(true)
              if (Array.isArray(batch)) {
                setRows(previous => previous.map(row => {
                  const view = batch.find(item => item && item.name === row.name)
                  if (!view) return row
                  const status = view.status && typeof view.status === 'object'
                    ? (typeof view.status.state === 'string' ? view.status.state : '')
                    : (typeof view.status === 'string' ? view.status : '')
                  return {
                    ...row,
                    configured: row.configured === true || view.configured === true,
                    status: status || row.status,
                  }
                }))
              }
              if (timer) clearTimeout(timer)
              timer = setTimeout(() => { void fetchRows() }, 200)
            }
          } catch {
            if (!controller.signal.aborted) {
              setLive(false)
              setError(t('streamFailed'))
            }
          }
        })()
        return () => {
          controller.abort()
          if (timer) clearTimeout(timer)
        }
      }, [ctx, fetchRows, t])

      const post = useCallback(async (body) => {
        const response = await fetch(API, {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body),
        })
        let data = {}
        try { data = await response.json() } catch { /* keep empty */ }
        if (!response.ok || !data.ok) throw new Error(data.error || `HTTP ${response.status}`)
        return data
      }, [])

      const run = useCallback(async (key, body, successText) => {
        setBusy(key)
        setError('')
        setNotice('')
        try {
          await post(body)
          if (successText) setNotice(successText)
          await fetchRows()
        } catch {
          setError(t('operationFailed'))
        } finally {
          setBusy('')
        }
      }, [post, fetchRows, t])

      const toggle = useCallback(async (row) => {
        const next = !row.enabled
        setRows(items => items.map(item => item.name === row.name ? { ...item, enabled: next } : item))
        setBusy(`toggle:${row.name}`)
        setError('')
        setNotice('')
        try {
          if (row.source === 'profile' && row.rowId) {
            await post({ action: 'setRowEnabled', rowId: row.rowId, enabled: next })
          } else {
            await post({ action: 'toggle', name: row.name, enabled: next })
          }
          setNotice(`${row.name} ${next ? t('on') : t('off')}`)
          await fetchRows()
        } catch {
          // Revert only the optimistic toggle; keep any stream updates that
          // arrived while the request was in flight.
          setRows(items => items.map(item => item.name === row.name ? { ...item, enabled: !next } : item))
          setError(t('operationFailed'))
        } finally {
          setBusy('')
        }
      }, [post, fetchRows, t])

      const remove = useCallback(async (row) => {
        if (!window.confirm(`${t('confirmDelete')}\n${row.name}`)) return
        await run(`delete:${row.name}`, { action: 'delete', name: row.name }, `${row.name} ${t('deleted')}`)
      }, [run, t])

      const restart = useCallback((row) => {
        void run(`restart:${row.name}`, { action: 'restart', name: row.name }, `${row.name} ${t('restarted')}`)
      }, [run, t])

      const probe = useCallback(async (row) => {
        setBusy(`probe:${row.name}`)
        setError('')
        setNotice('')
        try {
          const data = await post({ action: 'probe', name: row.name })
          const result = data.result
          setProbeResult(typeof result === 'string' ? result : (result === undefined ? '' : JSON.stringify(result, null, 2)))
          setShowForm(true)
        } catch {
          setProbeResult('')
          setError(t('probeFailed'))
        } finally {
          setBusy('')
        }
      }, [post, t])

      const setField = useCallback((key, value) => {
        setForm(previous => ({ ...previous, [key]: value }))
      }, [])

      const startAdd = () => {
        setEditing(null)
        setForm(emptyForm())
        setProbeResult('')
        setShowForm(true)
        setError('')
        setNotice('')
      }

      const startEdit = (row) => {
        setEditing(row.name)
        setForm({
          name: typeof row.name === 'string' ? row.name : '',
          transport: transportOf(row) === 'streamable-http' ? 'streamable-http' : 'stdio',
          command: row.command || '',
          args: Array.isArray(row.args) ? row.args.join('\n') : '',
          cwd: row.cwd || '',
          url: row.url || '',
          headers: row.headers && typeof row.headers === 'object' ? JSON.stringify(row.headers, null, 2) : '',
          env: row.env && typeof row.env === 'object' ? JSON.stringify(row.env, null, 2) : '',
          enabled: row.enabled !== false,
          startupTimeoutMs: row.startupTimeoutMs ? String(row.startupTimeoutMs) : '',
          toolCallTimeoutMs: row.toolCallTimeoutMs ? String(row.toolCallTimeoutMs) : '',
          closeTimeoutMs: row.closeTimeoutMs ? String(row.closeTimeoutMs) : '',
          reconnect: row.reconnect && typeof row.reconnect === 'object' && Object.keys(row.reconnect).length
            ? JSON.stringify(row.reconnect, null, 2) : '',
        })
        setProbeResult('')
        setShowForm(true)
        setError('')
        setNotice('')
      }

      const cancelForm = () => {
        setShowForm(false)
        setEditing(null)
        setForm(emptyForm())
      }

      const save = useCallback(async () => {
        const name = typeof form.name === 'string' ? form.name.trim() : ''
        if (!name) {
          setError(t('nameRequired'))
          return
        }
        const body = {
          action: 'save',
          name,
          transport: form.transport,
          command: form.command,
          args: typeof form.args === 'string'
            ? form.args.split(/\r?\n/).map(part => part.trim()).filter(Boolean)
            : [],
          cwd: form.cwd,
          url: form.url,
          headers: form.headers,
          env: form.env,
          enabled: !!form.enabled,
          startupTimeoutMs: form.startupTimeoutMs,
          toolCallTimeoutMs: form.toolCallTimeoutMs,
          closeTimeoutMs: form.closeTimeoutMs,
          reconnect: form.reconnect,
        }
        setBusy('save')
        setError('')
        setNotice('')
        try {
          await post(body)
          setShowForm(false)
          setEditing(null)
          setForm(emptyForm())
          setNotice(`${name} ${t('saved')}`)
          await fetchRows()
        } catch {
          setError(t('operationFailed'))
        } finally {
          setBusy('')
        }
      }, [form, post, fetchRows, t])

      const field = (key, label, control, full) => h('div', {
        key,
        style: { ...S.field, ...(full ? S.full : null) },
      }, [
        h('label', { key: 'label', style: S.label }, label),
        control,
      ])

      const textInput = (key, value, onChange, extra = {}) => {
        const { style: extraStyle, ...rest } = extra
        return h('input', {
          key,
          type: 'text',
          value: value ?? '',
          style: { ...S.input, ...(extraStyle ?? null) },
          onChange: event => onChange(event.target.value),
          ...rest,
        })
      }

      const textArea = (key, value, onChange) => h('textarea', {
        key,
        value: value ?? '',
        style: { ...S.input, ...S.textarea },
        spellCheck: false,
        onChange: event => onChange(event.target.value),
      })

      const header = h('header', { key: 'head', style: S.head }, [
        h('h1', { key: 'title', style: S.title }, t('title')),
        live ? h('span', {
          key: 'live',
          style: { fontSize: '11px', color: 'var(--dsw-alias-state-success-primary, #79d3a4)' },
        }, `● ${t('live')}`) : null,
        h('button', {
          key: 'refresh', type: 'button', style: S.button,
          disabled: busy === 'refresh', onClick: () => { void load() },
        }, t('refresh')),
      ])

      const hintText = ns ? `${t('hint')}  ${t('nsHint')}: ${ns}` : t('hint')

      return h('div', { style: S.root }, [
        header,
        h('p', { key: 'hint', style: S.hint }, hintText),
        h('p', {
          key: 'status',
          style: {
            ...S.notice,
            minHeight: '18px',
            color: error ? 'var(--dsw-alias-state-error-primary, #ff8b8b)' : 'var(--dsw-alias-state-success-primary, #79d3a4)',
          },
          role: error ? 'alert' : 'status',
        }, error || notice || ''),
        h('div', { key: 'toolbar', style: S.toolbar },
          h('button', { type: 'button', style: S.primary, onClick: startAdd }, t('add')),
        ),
        showForm ? h('section', { key: 'form', style: S.form }, [
          field('name', t('name'), textInput('name', form.name, value => setField('name', value), {
            readOnly: !!editing,
            style: editing ? S.readOnly : null,
          })),
          field('transport', t('transport'), h('select', {
            key: 'transport', value: form.transport, style: S.input,
            onChange: event => setField('transport', event.target.value),
          }, [
            h('option', { key: 'stdio', value: 'stdio' }, 'stdio'),
            h('option', { key: 'http', value: 'streamable-http' }, 'streamable-http'),
          ])),
          field('command', t('command'), textInput('command', form.command, value => setField('command', value))),
          field('url', t('url'), textInput('url', form.url, value => setField('url', value))),
          field('args', t('args'), textArea('args', form.args, value => setField('args', value)), true),
          field('cwd', t('cwd'), textInput('cwd', form.cwd, value => setField('cwd', value))),
          field('headers', t('headers'), textArea('headers', form.headers, value => setField('headers', value))),
          field('env', t('env'), textArea('env', form.env, value => setField('env', value))),
          field('startupTimeoutMs', t('startupTimeoutMs'), textInput('startupTimeoutMs', form.startupTimeoutMs, value => setField('startupTimeoutMs', value), { type: 'number', min: 0, step: 1000 })),
          field('toolCallTimeoutMs', t('toolCallTimeoutMs'), textInput('toolCallTimeoutMs', form.toolCallTimeoutMs, value => setField('toolCallTimeoutMs', value), { type: 'number', min: 0, step: 1000 })),
          field('closeTimeoutMs', t('closeTimeoutMs'), textInput('closeTimeoutMs', form.closeTimeoutMs, value => setField('closeTimeoutMs', value), { type: 'number', min: 0, step: 1000 })),
          field('reconnect', t('reconnect'), textArea('reconnect', form.reconnect, value => setField('reconnect', value))),
          field('enabled', t('enabled'), h('label', { key: 'enabled', style: S.checkboxRow }, [
            h('input', {
              key: 'check', type: 'checkbox', checked: !!form.enabled,
              onChange: event => setField('enabled', event.target.checked),
            }),
            h('span', { key: 'text' }, form.enabled ? t('on') : t('off')),
          ])),
          h('div', { key: 'formActions', style: S.formActions }, [
            h('button', {
              key: 'save', type: 'button', style: S.primary,
              disabled: busy === 'save', onClick: () => { void save() },
            }, busy === 'save' ? `${t('save')}…` : t('save')),
            h('button', {
              key: 'cancel', type: 'button', style: S.button, onClick: cancelForm,
            }, t('cancel')),
          ]),
        ]) : null,
        probeResult ? h('section', { key: 'probe', style: S.probeWrap }, [
          h('div', { key: 'label', style: S.label }, t('probeResult')),
          h('pre', { key: 'box', style: S.probeBox }, probeResult || '—'),
        ]) : null,
        h('div', { key: 'tableWrap', style: S.tableWrap }, h('table', { style: S.table }, [
          h('thead', { key: 'head' }, h('tr', null, [
            h('th', { key: 'name', style: S.th }, t('name')),
            h('th', { key: 'transport', style: S.th }, t('transport')),
            h('th', { key: 'status', style: S.th }, t('status')),
            h('th', { key: 'enabled', style: S.th }, t('enabled')),
            h('th', { key: 'actions', style: S.th }, t('actions')),
          ])),
          h('tbody', { key: 'body' }, rows.length === 0
            ? h('tr', { key: 'empty' }, h('td', {
              colSpan: 5, style: S.empty,
            }, loading ? t('loading') : t('empty')))
            : rows.map((row, index) => {
              const editable = row?.configured === true
              const isProfile = row?.source === 'profile'
              const name = typeof row?.name === 'string' && row.name ? row.name : `(${index})`
              const status = typeof row?.status === 'string' ? row.status : ''
              const detail = typeof row?.statusDetail === 'string' ? row.statusDetail : ''
              const description = [
                row?.command ? `${t('command')}: ${row.command}` : '',
                row?.url ? `${t('url')}: ${row.url}` : '',
                Array.isArray(row?.args) && row.args.length ? `args: ${row.args.join(' ')}` : '',
                detail,
              ].filter(Boolean).join('\n')
              return h('tr', { key: name }, [
                h('td', { key: 'name', style: S.td }, [
                  h('div', { key: 'value', style: S.nameCell }, name),
                  h('div', { key: 'source', style: S.subCell }, isProfile ? t('profileRow') : (editable ? t('configured') : t('plugin'))),
                ]),
                h('td', { key: 'transport', style: S.td }, transportOf(row)),
                h('td', {
                  key: 'status', style: statusStyle(status, S.td), title: description || undefined,
                }, status || '—'),
                h('td', { key: 'enabled', style: S.td }, h(Toggle, {
                  checked: row?.enabled === true,
                  disabled: !editable && !isProfile,
                  busy: busy === `toggle:${row?.name}`,
                  label: row?.enabled ? t('disable') : t('enable'),
                  onClick: () => { void toggle(row) },
                })),
                h('td', { key: 'actions', style: S.td }, h('div', { style: S.actionBar }, [
                  h('button', {
                    key: 'edit', type: 'button', style: { ...S.mini, ...(editable ? null : S.disabled) },
                    disabled: !editable, title: editable ? t('edit') : t('plugin'),
                    onClick: () => startEdit(row),
                  }, t('edit')),
                  h('button', {
                    key: 'restart', type: 'button',
                    style: { ...S.mini, ...(busy === `restart:${row?.name}` ? S.disabled : null) },
                    disabled: isProfile || busy === `restart:${row?.name}`, onClick: () => restart(row),
                  }, busy === `restart:${row?.name}` ? '…' : t('restart')),
                  h('button', {
                    key: 'probe', type: 'button',
                    style: { ...S.mini, ...(busy === `probe:${row?.name}` ? S.disabled : null) },
                    disabled: isProfile || busy === `probe:${row?.name}`, onClick: () => { void probe(row) },
                  }, busy === `probe:${row?.name}` ? '…' : t('probe')),
                  h('button', {
                    key: 'delete', type: 'button', style: { ...S.danger, ...(editable ? null : S.disabled) },
                    disabled: !editable, title: editable ? t('remove') : t('plugin'),
                    onClick: () => { void remove(row) },
                  }, t('remove')),
                ])),
              ])
            }),
        )])),
      ])
    }

    return {
      inject: ['slots', 'locale', 'remote', 'remote.mcpManager'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, { en: DICT.en, zh: DICT.zh }))

        const t = ctx.locale.bind(NS)
        const label = () => t('panelTitle')
        const PanelView = () => h(Panel, { t, ctx })

        ctx.slots.inject('main', () => ctx.slots.register({
          name: 'main',
          key: PANEL_KEY,
          locale: NS,
        }, PanelView))

        ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
          name: 'sidebar.panellist',
          id: PANEL_KEY,
          order: 23,
          label,
          locale: NS,
        }, PanelIcon))
      },
    }
  },
})
