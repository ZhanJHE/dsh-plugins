/**
 * Client half of `@local/skills-manager`.
 *
 * One `main` panel plus a `sidebar.panellist` entry. The panel reads the Host
 * route for the global catalog or the current workspace, renders two
 * independent invocation switches from Host truth, shows read-only reasons and
 * same-name shadowing, and delegates "Open" to DSH's own session Remote so the
 * skill file is opened with the system default application.
 */
window.__ModuleLoader__.load({
  id: '@local/skills-manager',
  factory(require) {
    const React = require('react')
    const { useEffect, useState, useCallback } = React
    const h = React.createElement

    const NS = 'skills-manager'
    const API = '/skills-manager/api'
    const PANEL_KEY = 'skills-manager'
    const ORDER = 22

    const DICT = {
      en: {
        panelTitle: 'Skills manager',
        refresh: 'Refresh',
        total: 'Total skills',
        withPath: 'With file path',
        modelCount: 'Model auto-invocable',
        userCount: 'User manual',
        noPath: 'No file path',
        rootsTitle: 'Custom skill directories',
        rootsHint: 'Configured in the profile. The filesystem provider watches these directories for changes.',
        noRoots: 'No custom directories yet',
        rootsUnsupported: 'This DSH release does not expose customSkillDirs as an editable setting. Add skill-filesystem customSkillDirs in the profile configuration; the list below is read-only.',
        scopeWorkspace: 'Current workspace',
        scopeGlobal: 'Global',
        scopeHintGlobal: 'Global: custom roots and user roots',
        scopeHintWorkspace: 'Current workspace: project skills, custom roots and user roots; project skills win same-name conflicts',
        noCurrentSession: 'No current session is selected. Switch to Global or open a conversation, then refresh.',
        workspacePath: 'Workspace',
        globalBaselineCount: 'Global baseline',
        shadowedGlobal: 'Shadows a same-name global skill',
        shadowedGlobalList: 'Global skills hidden by a same-name workspace skill',
        shadowsNone: 'No same-name shadowing in this view',
        projectBadge: 'Project skill',
        overrideBadge: 'Override-backed',
        readonlyNoPath: 'Read-only · no file path',
        readonlyFile: 'Read-only · file is not writable',
        readonlyGeneric: 'Read-only',
        skillsTitle: 'Skills',
        open: 'Open',
        opening: 'Opening…',
        openFailed: 'The system opener rejected the skill file',
        remoteUnavailable: 'The session opener is unavailable',
        noSkills: 'No skills found',
        loading: 'Loading skills…',
        on: 'On',
        off: 'Off',
        saving: 'Saving…',
        saved: 'Saved. The switches show the state returned by the skill registry.',
        modelInvocable: 'Model auto-invocation',
        userInvocable: 'User manual invocation',
        note: 'Model auto-invocation and user manual invocation are independent switches. Writable skills update their YAML frontmatter; repository-pack skills store an override in the user config directory without changing checked-in files. After a switch, the registry returns the effective values shown here.',
        searchPlaceholder: 'Search name, description or path',
        filterAll: 'All sources',
        builtinGroup: 'Built-in',
        noDescription: 'No description',
        preview: 'Preview',
        previewTitle: 'Skill instructions',
        previewLoading: 'Loading…',
        noPreview: 'This skill has no readable body',
        truncated: 'Truncated at 8000 characters',
        closePreview: 'Close',
        scope: 'Scope',
        panelFailed: 'The skills panel could not be displayed. Reload the page.',
        actionFailed: 'The request could not be completed. Reload and try again.',
      },
      zh: {
        panelTitle: '技能管理',
        refresh: '刷新',
        total: '技能总数',
        withPath: '有文件路径',
        modelCount: '模型可自动调用',
        userCount: '用户可手动调用',
        noPath: '无文件路径',
        rootsTitle: '自定义技能目录',
        rootsHint: '在配置文件中设置。文件系统 provider 会监听这些目录的变化。',
        noRoots: '还没有自定义目录',
        rootsUnsupported: '当前 DSH 版本不提供可编辑的 customSkillDirs 设置。请在配置文件中配置 skill-filesystem 的 customSkillDirs；下方列表只读。',
        scopeWorkspace: '当前工作区',
        scopeGlobal: '全局',
        scopeHintGlobal: '全局：自定义目录与用户目录',
        scopeHintWorkspace: '当前工作区：项目技能、自定义目录与用户目录；同名时项目技能优先',
        noCurrentSession: '当前没有选中的会话。请切换到全局，或打开会话后刷新。',
        workspacePath: '工作区',
        globalBaselineCount: '全局基线',
        shadowedGlobal: '遮蔽同名全局技能',
        shadowedGlobalList: '被当前工作区同名技能遮蔽的全局技能',
        shadowsNone: '当前范围没有同名遮蔽',
        projectBadge: '项目技能',
        overrideBadge: '覆盖表',
        readonlyNoPath: '只读 · 无文件路径',
        readonlyFile: '只读 · 文件不可写',
        readonlyGeneric: '只读',
        skillsTitle: '技能列表',
        open: '打开',
        opening: '打开中…',
        openFailed: '系统打开程序拒绝了该技能文件',
        remoteUnavailable: '会话打开能力不可用',
        noSkills: '没有找到技能',
        loading: '正在读取技能…',
        on: '开',
        off: '关',
        saving: '正在保存…',
        saved: '已保存。开关显示技能注册表返回的实际状态。',
        modelInvocable: '模型自动调用',
        userInvocable: '用户可手动调用',
        note: '「模型自动调用」与「用户可手动调用」是两个独立开关。可写技能改写 YAML frontmatter；仓库随包技能只写入用户目录下的覆盖表，不改仓库文件。切换成功后以技能注册表返回的实际值为准。',
        searchPlaceholder: '搜索名称、描述或路径',
        filterAll: '全部来源',
        builtinGroup: '内置',
        noDescription: '没有说明',
        preview: '预览',
        previewTitle: '技能正文',
        previewLoading: '正在读取…',
        noPreview: '该技能没有可读取的正文',
        truncated: '已截断到 8000 字符',
        closePreview: '关闭',
        scope: '范围',
        panelFailed: '技能面板无法显示，请刷新页面。',
        actionFailed: '请求未完成，请刷新后重试。',
      },
    }
    const FALLBACK = DICT.zh

    function makeLabel(t) {
      return function label(key) {
        const text = t(key)
        return typeof text === 'string' && text !== key ? text : FALLBACK[key]
      }
    }

    function errorMessage(error) {
      return error instanceof Error ? error.message : String(error)
    }

    // The skill registry is flat. Locally installed skills prefix their
    // description with `【分组】`; the installed DSH skills do not, so they get
    // a stable Chinese label here instead of an English sentence.
    const BUILTIN_LABELS = {
      'diagnose-windows-sandbox-acl': 'Windows 沙箱权限诊断',
      'dsh-doc': 'DSH 使用说明与插件开发',
      'dsh-upgrade-plugin': 'DSH 升级兼容性排查',
      'semantic-scholar': 'Semantic Scholar 论文与作者检索',
      'office': 'Office 文件处理',
    }

    function describeSkill(skill) {
      const raw = typeof skill.description === 'string' ? skill.description.trim() : ''
      const match = /^【([^】]+)】\s*/u.exec(raw)
      const group = match ? match[1] : ''
      const rest = match ? raw.slice(match[0].length) : raw
      const summary = rest.replace(/^\d+\s*个技能[^：:]*[：:]\s*/u, '').trim()
      const builtin = BUILTIN_LABELS[skill.name]
      return {
        group,
        builtin: !group && typeof builtin === 'string',
        summary: group ? summary : (builtin || summary),
      }
    }

    const S = {
      page: {
        display: 'flex',
        flexDirection: 'column',
        gap: '14px',
        height: '100%',
        minHeight: 0,
        boxSizing: 'border-box',
        overflowX: 'hidden',
        overflowY: 'auto',
        padding: '12px 24px 28px',
        paddingTop: 'calc(var(--dsh-frame-top-clearance, 48px) + 12px)',
        color: 'var(--dsw-alias-label-primary)',
        fontSize: '12px',
      },
      header: { display: 'flex', alignItems: 'center', gap: '12px' },
      headerTitle: { fontSize: '16px', fontWeight: 600 },
      spacer: { flex: '1 1 auto' },
      button: {
        padding: '5px 12px',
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
      smallButton: {
        padding: '3px 9px',
        border: '1px solid var(--dsw-alias-border-l1)',
        borderRadius: '6px',
        background: 'transparent',
        color: 'var(--dsw-alias-brand-primary)',
        fontSize: '11px',
        lineHeight: '16px',
        cursor: 'pointer',
        outline: 'none',
        boxShadow: 'none',
      },
      buttonDisabled: { opacity: 0.5, cursor: 'default' },
      errorText: {
        margin: 0,
        color: 'var(--dsw-alias-state-error-primary)',
        fontSize: '12px',
        lineHeight: '18px',
        whiteSpace: 'pre-wrap',
      },
      noticeText: {
        margin: 0,
        color: 'var(--dsw-alias-state-success-primary)',
        fontSize: '12px',
        lineHeight: '18px',
      },
      emptyText: {
        padding: '12px 0',
        textAlign: 'center',
        color: 'var(--dsw-alias-label-secondary)',
        fontSize: '12px',
      },
      stats: {
        display: 'grid',
        gridTemplateColumns: 'repeat(auto-fit, minmax(132px, 1fr))',
        gap: '10px',
      },
      stat: {
        display: 'flex',
        flexDirection: 'column',
        gap: '2px',
        minWidth: 0,
        padding: '8px 12px',
        border: '1px solid var(--dsw-alias-border-l1)',
        borderRadius: '10px',
        background: 'var(--dsw-alias-bg-layer-1)',
      },
      statKey: {
        color: 'var(--dsw-alias-label-secondary)',
        fontSize: '12px',
        overflow: 'hidden',
        textOverflow: 'ellipsis',
        whiteSpace: 'nowrap',
      },
      statValue: { fontSize: '18px', fontWeight: 600, fontVariantNumeric: 'tabular-nums' },
      statValueAccent: {
        fontSize: '18px',
        fontWeight: 600,
        color: 'var(--dsw-alias-brand-primary)',
        fontVariantNumeric: 'tabular-nums',
      },
      card: {
        display: 'flex',
        flexDirection: 'column',
        gap: '8px',
        padding: '12px',
        border: '1px solid var(--dsw-alias-border-l1)',
        borderRadius: '12px',
        background: 'var(--dsw-alias-bg-layer-1)',
      },
      cardTitle: { color: 'var(--dsw-alias-label-primary)', fontSize: '13px', fontWeight: 600 },
      cardHint: { color: 'var(--dsw-alias-label-secondary)', fontSize: '11px', lineHeight: '16px' },
      rootList: { display: 'flex', flexDirection: 'column', gap: '4px' },
      rootPath: {
        padding: '5px 8px',
        border: '1px solid var(--dsw-alias-border-l1)',
        borderRadius: '8px',
        color: 'var(--dsw-alias-label-primary)',
        overflow: 'hidden',
        textOverflow: 'ellipsis',
        whiteSpace: 'nowrap',
        fontFamily: 'ui-monospace, monospace',
      },
      rootInput: {
        flex: '1 1 auto',
        minWidth: 0,
        padding: '5px 8px',
        border: '1px solid var(--dsw-alias-border-l1)',
        borderRadius: '6px',
        background: 'transparent',
        color: 'var(--dsw-alias-label-primary)',
        fontSize: '12px',
        outline: 'none',
      },
      cardGrid: {
        display: 'grid',
        gridTemplateColumns: 'repeat(auto-fill, minmax(min(248px, 100%), 1fr))',
        gap: '10px',
        width: '100%',
      },
      skillCard: {
        display: 'flex',
        flexDirection: 'column',
        gap: '8px',
        minWidth: 0,
        padding: '12px',
        border: '1px solid var(--dsw-alias-border-l1)',
        borderRadius: '12px',
        background: 'var(--dsw-alias-bg-layer-1)',
      },
      skillCardOff: { opacity: 0.6 },
      skillTop: { display: 'flex', alignItems: 'flex-start', gap: '8px' },
      skillNameBlock: { flex: '1 1 auto', minWidth: 0, display: 'flex', flexDirection: 'column', gap: '2px' },
      skillSummary: {
        color: 'var(--dsw-alias-label-primary)',
        fontWeight: 500,
        fontSize: '12px',
        lineHeight: '17px',
        display: '-webkit-box',
        WebkitBoxOrient: 'vertical',
        WebkitLineClamp: 2,
        overflow: 'hidden',
      },
      skillId: {
        color: 'var(--dsw-alias-label-secondary)',
        fontSize: '11px',
        fontFamily: 'ui-monospace, monospace',
        overflow: 'hidden',
        textOverflow: 'ellipsis',
        whiteSpace: 'nowrap',
      },
      groupBadge: {
        alignSelf: 'flex-start',
        padding: '1px 6px',
        borderRadius: '4px',
        background: 'var(--dsw-alias-bg-layer-2)',
        color: 'var(--dsw-alias-label-secondary)',
        fontSize: '10px',
        lineHeight: '15px',
        whiteSpace: 'nowrap',
      },
      skillMeta: {
        color: 'var(--dsw-alias-label-secondary)',
        fontSize: '11px',
        lineHeight: '16px',
        display: '-webkit-box',
        WebkitBoxOrient: 'vertical',
        WebkitLineClamp: 2,
        overflow: 'hidden',
      },
      skillMetaRow: { display: 'flex', gap: '6px', flexWrap: 'wrap', alignItems: 'center' },
      pill: {
        padding: '1px 6px',
        borderRadius: '4px',
        background: 'var(--dsw-alias-bg-layer-2)',
        color: 'var(--dsw-alias-label-secondary)',
        fontSize: '10px',
        lineHeight: '15px',
        whiteSpace: 'nowrap',
      },
      skillActions: { display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap', marginTop: 'auto' },
      switchGroup: { display: 'flex', flexDirection: 'column', gap: '5px', width: '100%' },
      switchRow: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' },
      switchLabel: { color: 'var(--dsw-alias-label-primary)', fontSize: '11px', lineHeight: '16px' },
      scopeBar: { display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' },
      toggleOn: {
        padding: '3px 9px',
        border: 'none',
        borderRadius: '999px',
        background: 'var(--dsw-alias-brand-primary)',
        color: 'var(--dsw-alias-bg-base, #1f2024)',
        fontSize: '11px',
        lineHeight: '16px',
        cursor: 'pointer',
        outline: 'none',
        boxShadow: 'none',
      },
      toggleOff: {
        padding: '3px 9px',
        border: '1px solid var(--dsw-alias-border-l1)',
        borderRadius: '999px',
        background: 'transparent',
        color: 'var(--dsw-alias-label-secondary)',
        fontSize: '11px',
        lineHeight: '16px',
        cursor: 'pointer',
        outline: 'none',
        boxShadow: 'none',
      },
      note: { color: 'var(--dsw-alias-label-secondary)', fontSize: '11px', lineHeight: '16px' },
      errorPage: {
        padding: '24px',
        color: 'var(--dsw-alias-state-error-primary)',
        fontSize: '12px',
        lineHeight: '18px',
        whiteSpace: 'pre-wrap',
      },
    }

    class PanelErrorBoundary extends React.Component {
      constructor(props) {
        super(props)
        this.state = { error: null }
      }

      componentDidCatch(error) {
        this.setState({ error })
      }

      render() {
        if (this.state.error) {
          const label = this.props.label
          return h('div', { style: S.errorPage }, label ? label('panelFailed') : FALLBACK.panelFailed)
        }
        return this.props.children
      }
    }

    function Stat(props) {
      return h('div', { style: S.stat }, [
        h('span', { key: 'k', style: S.statKey }, props.label),
        h('span', { key: 'v', style: props.accent ? S.statValueAccent : S.statValue }, props.value),
      ])
    }

    function ToggleButton(props) {
      return h('button', {
        type: 'button',
        role: 'switch',
        style: props.on ? S.toggleOn : S.toggleOff,
        'aria-checked': props.on ? 'true' : 'false',
        'aria-label': props.ariaLabel,
        disabled: !!props.disabled,
        onClick: props.onClick,
      }, props.label)
    }

    function readCurrentSessionId(observable) {
      try {
        const snapshot = observable && typeof observable.getSnapshot === 'function'
          ? observable.getSnapshot()
          : undefined
        return snapshot && typeof snapshot.key === 'string' ? snapshot.key : ''
      } catch {
        return ''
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
        h('path', {
          key: 'a',
          d: 'M14 12h20l12 12v28a4 4 0 0 1-4 4H14a4 4 0 0 1-4-4V16a4 4 0 0 1 4-4z',
          fill: 'none',
          stroke: color,
          'stroke-width': 5,
          'stroke-linejoin': 'round',
        }),
        h('path', { key: 'b', d: 'M34 12v12h12', fill: 'none', stroke: color, 'stroke-width': 5, 'stroke-linejoin': 'round' }),
        h('path', { key: 'c', d: 'M21 36h18M21 44h12', stroke: color, 'stroke-width': 4, 'stroke-linecap': 'round' }),
      ])
    }

    function createPanel(ctx, label) {
      return function SkillsManagerPanel() {
        const [data, setData] = useState(null)
        const [loading, setLoading] = useState(true)
        const [error, setError] = useState('')
        const [notice, setNotice] = useState('')
        const [busy, setBusy] = useState('')
        const [query, setQuery] = useState('')
        const [sourceFilter, setSourceFilter] = useState('')
        const [preview, setPreview] = useState(null)
        const [scopeMode, setScopeMode] = useState('global')
        const sessionObservable = ctx.uiSession && ctx.uiSession.adapter
          ? ctx.uiSession.adapter.current
          : undefined
        const [currentSessionId, setCurrentSessionId] = useState(() => readCurrentSessionId(sessionObservable))

        useEffect(() => {
          if (!sessionObservable || typeof sessionObservable.subscribe !== 'function') return undefined
          const update = () => setCurrentSessionId(readCurrentSessionId(sessionObservable))
          update()
          return sessionObservable.subscribe(update)
        }, [sessionObservable])

        const load = useCallback(async () => {
          if (scopeMode === 'workspace' && currentSessionId === '') {
            setData(null)
            setLoading(false)
            setError(label('noCurrentSession'))
            return
          }
          setLoading(true)
          setError('')
          try {
            let url = API
            if (scopeMode === 'workspace') {
              url = `${API}?${new URLSearchParams({ sessionId: currentSessionId }).toString()}`
            }
            const response = await fetch(url, { credentials: 'same-origin', cache: 'no-store' })
            let body
            try {
              body = await response.json()
            } catch {
              body = {}
            }
            if (!response.ok || !body || body.ok !== true) {
              throw new Error((body && typeof body.error === 'string' && body.error) || label('actionFailed'))
            }
            setData(body)
          } catch (cause) {
            setData(null)
            setError(errorMessage(cause))
          } finally {
            setLoading(false)
          }
        }, [scopeMode, currentSessionId])

        useEffect(() => { void load() }, [load])

        const post = useCallback(async (payload) => {
          const response = await fetch(API, {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(payload),
          })
          let body
          try {
            body = await response.json()
          } catch {
            body = {}
          }
          if (!response.ok || !body || body.ok !== true) {
            throw new Error((body && body.error) || `HTTP ${response.status}`)
          }
          return body
        }, [])

        const run = useCallback(async (key, work, success) => {
          setBusy(key)
          setError('')
          setNotice('')
          try {
            await work()
            if (success) setNotice(success)
          } catch (cause) {
            setError(errorMessage(cause))
          } finally {
            setBusy('')
          }
        }, [])

        const skills = data && Array.isArray(data.skills) ? data.skills : []
        const roots = data && data.roots && Array.isArray(data.roots.customSkillDirs)
          ? data.roots.customSkillDirs
          : []
        const view = data && data.view && typeof data.view === 'object' ? data.view : null
        const isWorkspace = !!view && view.mode === 'workspace'
        const viewPath = view && typeof view.cwd === 'string' ? view.cwd : ''
        const shadows = data && Array.isArray(data.shadows) ? data.shadows : []
        const shadowByName = new Map(shadows
          .filter(item => item && typeof item.name === 'string')
          .map(item => [item.name, item]))
        const globalCount = data && Array.isArray(data.globalSkills) ? data.globalSkills.length : 0

        const isReadOnly = skill => skill.readOnly === true
          || (skill.readOnly === undefined && skill.writable !== true && skill.overrideSupported !== true)
        const canToggle = skill => !isReadOnly(skill)
          && (skill.writable === true || skill.overrideSupported === true)
        const readOnlyText = skill => skill.readOnlyReason === 'no-path'
          ? label('readonlyNoPath')
          : (skill.readOnlyReason === 'not-writable' || skill.writable !== true)
            ? label('readonlyFile')
            : label('readonlyGeneric')

        const scopeFields = () => {
          const loadedMode = view && view.mode === 'workspace' ? 'workspace' : 'global'
          if (loadedMode !== 'workspace') return { scope: 'global' }
          const sessionId = view && typeof view.sessionId === 'string' && view.sessionId
            ? view.sessionId
            : currentSessionId
          return sessionId ? { scope: 'workspace', sessionId } : { scope: 'workspace' }
        }

        const toggle = (skill, field) => {
          if (!canToggle(skill)) return
          const next = skill[field] !== true
          const switchKey = `toggle:${skill.path || skill.name}:${field}`
          void run(switchKey, async () => {
            const result = await post({
              action: 'setInvocation',
              name: skill.name,
              ...(typeof skill.path === 'string' && skill.path.length > 0 ? { path: skill.path } : {}),
              ...(field === 'modelInvocable' ? { modelInvocable: next } : { userInvocable: next }),
              ...scopeFields(),
            })
            const policy = result && result.invocation
            if (!policy || typeof policy.modelInvocable !== 'boolean' || typeof policy.userInvocable !== 'boolean') {
              throw new Error(label('actionFailed'))
            }
            const resultName = typeof result.name === 'string' ? result.name : skill.name
            const resultPath = typeof result.path === 'string' ? result.path : ''
            const updateRows = rows => Array.isArray(rows) ? rows.map(item => {
              if (!item || item.name !== resultName) return item
              if (resultPath.length > 0 && item.path !== resultPath) return item
              return {
                ...item,
                invocation: { modelInvocable: policy.modelInvocable, userInvocable: policy.userInvocable },
                modelInvocable: policy.modelInvocable,
                userInvocable: policy.userInvocable,
              }
            }) : rows
            setData(current => {
              if (!current) return current
              return {
                ...current,
                skills: updateRows(current.skills),
                globalSkills: updateRows(current.globalSkills),
                customSkills: updateRows(current.customSkills),
                projectSkills: updateRows(current.projectSkills),
              }
            })
          }, label('saved'))
        }

        const chooseScope = mode => {
          if (busy || mode === scopeMode) return
          setScopeMode(mode)
          setSourceFilter('')
          setPreview(null)
          setNotice('')
          setError('')
          setData(null)
          setLoading(true)
        }

        const open = (skill) => {
          void run(`open:${skill.path || skill.name}`, async () => {
            if (!ctx.remote || !ctx.remote.desktopFiles || typeof ctx.remote.desktopFiles.open !== 'function') {
              throw new Error(label('remoteUnavailable'))
            }
            const body = await post({ action: 'open', path: skill.path, ...scopeFields() })
            const result = await ctx.remote.desktopFiles.open(
              { path: body.path },
              new AbortController().signal,
            )
            if (!result || result.ok !== true) throw new Error(label('openFailed'))
          })
        }

        const showPreview = (skill) => {
          setPreview({ name: skill.name, content: '', loading: true, truncated: false })
          void run(`preview:${skill.path || skill.name}`, async () => {
            const body = await post({ action: 'read', name: skill.name, ...scopeFields() })
            setPreview({
              name: skill.name,
              content: typeof body.content === 'string' ? body.content : '',
              truncated: body.truncated === true,
              loading: false,
            })
          })
        }

        const total = skills.length
        const withPath = skills.filter(skill => typeof skill.path === 'string' && skill.path.length > 0).length
        const modelCount = skills.filter(skill => skill.modelInvocable === true).length
        const userCount = skills.filter(skill => skill.userInvocable === true).length
        const sources = [...new Set(skills.map(skill => skill.source).filter(Boolean))].sort()
        const descriptions = new Map(skills.map(skill => [skill.name, describeSkill(skill)]))
        const groupOf = skill => {
          const info = descriptions.get(skill.name)
          if (!info) return ''
          return info.group || (info.builtin ? label('builtinGroup') : '')
        }
        const needle = query.trim().toLowerCase()
        const visibleSkills = skills.filter(skill => {
          if (sourceFilter && skill.source !== sourceFilter) return false
          if (!needle) return true
          const info = descriptions.get(skill.name)
          return [skill.name, skill.description, skill.whenToUse, skill.path,
            info?.summary, groupOf(skill)]
            .some(value => typeof value === 'string' && value.toLowerCase().includes(needle))
        }).sort((a, b) => {
          const left = groupOf(a) || '\uffff'
          const right = groupOf(b) || '\uffff'
          if (left !== right) return left.localeCompare(right, 'zh-CN')
          return (a.name || '').localeCompare(b.name || '')
        })

        return h('div', { style: S.page }, [
          h('div', { key: 'header', style: S.header }, [
            h('span', { key: 'title', style: S.headerTitle }, label('panelTitle')),
            h('span', { key: 'spacer', style: S.spacer }),
            h('button', {
              key: 'refresh',
              type: 'button',
              style: busy ? { ...S.button, ...S.buttonDisabled } : S.button,
              disabled: !!busy,
              onClick: () => { void load() },
            }, label('refresh')),
          ]),
          h('p', {
            key: 'status',
            style: {
              ...S.noticeText,
              minHeight: '18px',
              color: error ? 'var(--dsw-alias-state-error-primary)' : 'var(--dsw-alias-state-success-primary)',
            },
            role: error ? 'alert' : 'status',
          }, error || notice || ''),
          h('div', { key: 'stats', style: S.stats }, [
            h(Stat, { key: 'total', label: label('total'), value: total, accent: true }),
            h(Stat, { key: 'model', label: label('modelCount'), value: modelCount }),
            h(Stat, { key: 'user', label: label('userCount'), value: userCount }),
            h(Stat, { key: 'withPath', label: label('withPath'), value: withPath }),
          ]),
          h('section', { key: 'roots', style: S.card }, [
            h('div', { key: 'title', style: S.cardTitle }, label('rootsTitle')),
            h('div', { key: 'hint', style: S.cardHint }, label('rootsUnsupported')),
            h('div', { key: 'watch', style: S.cardHint }, label('rootsHint')),
            roots.length === 0
              ? h('div', { key: 'none', style: S.emptyText }, label('noRoots'))
              : h('div', { key: 'list', style: S.rootList }, roots.map((root, index) => h('div', {
                  key: `${index}:${root}`,
                  style: S.rootPath,
                  title: root,
                }, root))),
          ]),
          h('section', { key: 'skills', style: S.card }, [
            h('div', { key: 'title', style: S.cardTitle }, label('skillsTitle')),
            h('div', { key: 'scopeBar', style: S.scopeBar }, [
              h('span', { key: 'label', style: S.cardHint }, label('scope')),
              h('button', {
                key: 'workspace',
                type: 'button',
                style: {
                  ...S.smallButton,
                  ...(busy ? S.buttonDisabled : {}),
                  background: scopeMode === 'workspace' ? 'var(--dsw-alias-bg-layer-2)' : 'transparent',
                },
                'aria-pressed': scopeMode === 'workspace',
                disabled: !!busy,
                onClick: () => chooseScope('workspace'),
              }, label('scopeWorkspace')),
              h('button', {
                key: 'global',
                type: 'button',
                style: {
                  ...S.smallButton,
                  ...(busy ? S.buttonDisabled : {}),
                  background: scopeMode === 'global' ? 'var(--dsw-alias-bg-layer-2)' : 'transparent',
                },
                'aria-pressed': scopeMode === 'global',
                disabled: !!busy,
                onClick: () => chooseScope('global'),
              }, label('scopeGlobal')),
              isWorkspace ? h('span', { key: 'baseline', style: S.pill },
                `${label('globalBaselineCount')} ${globalCount}`) : null,
            ]),
            h('div', { key: 'scopeHint', style: S.cardHint },
              isWorkspace
                ? `${label('scopeHintWorkspace')}${viewPath ? ` · ${label('workspacePath')}: ${viewPath}` : ''}`
                : label('scopeHintGlobal')),
            isWorkspace ? h('div', { key: 'shadowList', style: S.note },
              shadows.length > 0
                ? `${label('shadowedGlobalList')}: ${shadows.map(item => item.name).join(', ')}`
                : label('shadowsNone')) : null,
            h('div', {
              key: 'filters',
              style: { display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' },
            }, [
              h('input', {
                key: 'search',
                type: 'text',
                value: query,
                placeholder: label('searchPlaceholder'),
                'aria-label': label('searchPlaceholder'),
                style: { ...S.rootInput, flex: '1 1 180px' },
                onChange: event => setQuery(event.target.value),
              }),
              ...[['', label('filterAll')], ...sources.map(source => [source, source])].map(([value, text]) => h('button', {
                key: value || 'all',
                type: 'button',
                style: {
                  ...S.smallButton,
                  background: sourceFilter === value ? 'var(--dsw-alias-bg-layer-2)' : 'transparent',
                },
                'aria-pressed': sourceFilter === value,
                onClick: () => setSourceFilter(value),
              }, text)),
            ]),
            loading
              ? h('div', { key: 'loading', style: S.emptyText }, label('loading'))
              : visibleSkills.length === 0
                ? h('div', { key: 'empty', style: S.emptyText }, label('noSkills'))
                : h('div', { key: 'grid', style: S.cardGrid }, visibleSkills.map((skill, index) => {
                    const inactive = skill.modelInvocable !== true && skill.userInvocable !== true
                    const readOnly = isReadOnly(skill)
                    const shadowInfo = shadowByName.get(skill.name)
                    const switchDisabled = !!busy || !canToggle(skill)
                    const modelBusy = busy === `toggle:${skill.path || skill.name}:modelInvocable`
                    const userBusy = busy === `toggle:${skill.path || skill.name}:userInvocable`
                    const summary = descriptions.get(skill.name)?.summary || label('noDescription')
                    const extra = skill.description && skill.description !== summary
                      ? skill.description
                      : (skill.whenToUse || '')
                    return h('article', {
                      key: `${index}:${skill.path || skill.name}`,
                      style: inactive ? { ...S.skillCard, ...S.skillCardOff } : S.skillCard,
                    }, [
                      h('div', { key: 'top', style: S.skillTop }, [
                        h('div', {
                          key: 'nameBlock',
                          style: S.skillNameBlock,
                          title: skill.description || undefined,
                        }, [
                          h('div', { key: 'summary', style: S.skillSummary }, summary),
                          h('div', { key: 'id', style: S.skillId }, skill.name || '—'),
                        ]),
                        groupOf(skill) ? h('span', { key: 'group', style: S.groupBadge }, groupOf(skill)) : null,
                      ]),
                      extra ? h('div', { key: 'desc', style: S.skillMeta }, extra) : null,
                      h('div', { key: 'meta', style: S.skillMetaRow }, [
                        skill.bucket === 'project'
                          ? h('span', { key: 'project', style: S.pill }, label('projectBadge'))
                          : null,
                        skill.shadowedGlobal === true || (isWorkspace && shadowInfo)
                          ? h('span', { key: 'shadow', style: S.pill }, label('shadowedGlobal'))
                          : null,
                        h('span', { key: 'source', style: S.pill }, skill.source || '—'),
                        h('span', { key: 'provider', style: S.pill }, skill.provider || '—'),
                        skill.overrideSupported === true
                          ? h('span', { key: 'override', style: S.pill }, label('overrideBadge'))
                          : null,
                        !skill.path ? h('span', { key: 'noPath', style: S.pill }, label('noPath')) : null,
                        readOnly
                          ? h('span', { key: 'readonly', style: S.pill }, readOnlyText(skill))
                          : null,
                      ]),
                      skill.path ? h('div', { key: 'path', style: S.skillId, title: skill.path }, skill.path) : null,
                      h('div', { key: 'actions', style: S.skillActions }, [
                        h('div', { key: 'switches', style: S.switchGroup }, [
                          h('div', { key: 'model', style: S.switchRow }, [
                            h('span', { key: 'label', style: S.switchLabel }, label('modelInvocable')),
                            h(ToggleButton, {
                              key: 'toggle',
                              on: skill.modelInvocable === true,
                              disabled: switchDisabled,
                              ariaLabel: `${skill.name}: ${label('modelInvocable')}`,
                              label: modelBusy ? label('saving')
                                : (skill.modelInvocable === true ? label('on') : label('off')),
                              onClick: () => toggle(skill, 'modelInvocable'),
                            }),
                          ]),
                          h('div', { key: 'user', style: S.switchRow }, [
                            h('span', { key: 'label', style: S.switchLabel }, label('userInvocable')),
                            h(ToggleButton, {
                              key: 'toggle',
                              on: skill.userInvocable === true,
                              disabled: switchDisabled,
                              ariaLabel: `${skill.name}: ${label('userInvocable')}`,
                              label: userBusy ? label('saving')
                                : (skill.userInvocable === true ? label('on') : label('off')),
                              onClick: () => toggle(skill, 'userInvocable'),
                            }),
                          ]),
                        ]),
                        h('div', { key: 'buttons', style: { display: 'flex', gap: '6px', flexWrap: 'wrap' } }, [
                          h('button', {
                            key: 'preview',
                            type: 'button',
                            style: busy ? { ...S.smallButton, ...S.buttonDisabled } : S.smallButton,
                            disabled: !!busy,
                            onClick: () => showPreview(skill),
                          }, label('preview')),
                          h('button', {
                            key: 'open',
                            type: 'button',
                            style: busy || skill.writable !== true ? { ...S.smallButton, ...S.buttonDisabled } : S.smallButton,
                            disabled: !!busy || skill.writable !== true,
                            onClick: () => open(skill),
                          }, busy === `open:${skill.path || skill.name}` ? label('opening') : label('open')),
                        ]),
                      ]),
                    ])
                  })),
            h('div', { key: 'note', style: S.note }, label('note')),
          ]),
          preview ? h('section', { key: 'preview', style: S.card }, [
            h('div', {
              key: 'head',
              style: { display: 'flex', alignItems: 'center', gap: '8px' },
            }, [
              h('span', {
                key: 'title',
                style: { fontSize: '12px', fontWeight: 600, color: 'var(--dsw-alias-label-primary)' },
              }, `${label('previewTitle')} · ${preview.name}`),
              h('span', { key: 'spacer', style: { flex: '1 1 auto' } }),
              preview.truncated ? h('span', { key: 'truncated', style: S.note }, label('truncated')) : null,
              h('button', {
                key: 'close', type: 'button', style: S.smallButton,
                onClick: () => setPreview(null),
              }, label('closePreview')),
            ]),
            h('pre', {
              key: 'body',
              style: {
                margin: '8px 0 0', maxHeight: '360px', overflow: 'auto',
                padding: '10px 12px', borderRadius: '8px',
                border: '1px solid var(--dsw-alias-border-l1)',
                background: 'var(--dsw-alias-bg-base)',
                color: 'var(--dsw-alias-label-primary)',
                fontSize: '12px', lineHeight: '18px', whiteSpace: 'pre-wrap',
                wordBreak: 'break-word',
              },
            }, preview.loading ? label('previewLoading') : (preview.content || label('noPreview'))),
          ]) : null,
        ])
      }
    }
    return {
      inject: ['slots', 'locale', 'remote', 'remote.desktopFiles', 'uiSession'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, { zh: DICT.zh, en: DICT.en }))

        const t = ctx.locale.bind(NS)
        const label = makeLabel(t)
        const RawPanel = createPanel(ctx, label)

        function Panel() {
          return h(PanelErrorBoundary, { label }, h(RawPanel))
        }

        ctx.slots.inject('main', () => ctx.slots.register({
          name: 'main',
          key: PANEL_KEY,
        }, Panel))

        ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
          name: 'sidebar.panellist',
          id: PANEL_KEY,
          order: ORDER,
          label: () => label('panelTitle'),
        }, PanelIcon))
      },
    }
  },
})
