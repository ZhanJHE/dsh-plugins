/**
 * Client half of `@local/skills-manager`.
 *
 * One `main` panel plus a `sidebar.panellist` entry. The panel reads the Host
 * route on mount and on refresh, manages `customSkillDirs`, toggles the two
 * invocation flags, and delegates "Open" to DSH's own session Remote so the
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
        enabled: 'Enabled',
        disabled: 'Disabled',
        enable: 'Enable',
        disable: 'Disable',
        enabledCount: 'Enabled skills',
        noPath: 'No file path',
        rootsTitle: 'Custom skill directories',
        rootsHint: 'Absolute paths only. The filesystem provider watches these directories for changes.',
        rootPlaceholder: '/absolute/path/to/skills',
        addRoot: 'Add',
        removeRoot: 'Remove',
        noRoots: 'No custom directories yet',
        invalidRoot: 'Enter a non-empty absolute path',
        rootExists: 'This directory is already in the list',
        rootsUnsupported: 'Custom roots are not editable through Settings in this DSH release. Add skill-filesystem customSkillDirs in the profile configuration instead; the list below still shows every discovered skill.',
        skillsTitle: 'Skills',
        open: 'Open',
        opening: 'Opening…',
        openFailed: 'The system opener rejected the skill file',
        remoteUnavailable: 'The session opener is unavailable',
        noSkills: 'No skills found',
        loading: 'Loading skills…',
        on: 'On',
        off: 'Off',
        note: 'The switch writes both disable-model-invocation and user-invocable in the YAML frontmatter. Skills without a file path or frontmatter cannot be toggled.',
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
        scopeGlobal: 'Global: custom roots and user roots',
        panelFailed: 'The skills panel could not be displayed. Reload the page.',
        actionFailed: 'The request could not be completed. Reload and try again.',
      },
      zh: {
        panelTitle: '技能管理',
        refresh: '刷新',
        total: '技能总数',
        withPath: '有文件路径',
        enabled: '已启用',
        disabled: '已停用',
        enable: '启用',
        disable: '停用',
        enabledCount: '已启用技能',
        noPath: '无文件路径',
        rootsTitle: '自定义技能目录',
        rootsHint: '只接受绝对路径。文件系统 provider 会监听这些目录的变化。',
        rootPlaceholder: '/绝对路径/到/skills',
        addRoot: '添加',
        removeRoot: '删除',
        noRoots: '还没有自定义目录',
        invalidRoot: '请输入非空的绝对路径',
        rootExists: '这个目录已经在列表中',
        rootsUnsupported: '自定义目录暂不支持在设置中修改，需在配置文件中配置。下方显示所有已发现的技能。',
        skillsTitle: '技能列表',
        open: '打开',
        opening: '打开中…',
        openFailed: '系统打开程序拒绝了该技能文件',
        remoteUnavailable: '会话打开能力不可用',
        noSkills: '没有找到技能',
        loading: '正在读取技能…',
        on: '开',
        off: '关',
        note: '切换会修改技能的启用标记。没有文件或缺少元数据的技能不可切换。',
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
        scopeGlobal: '全局：自定义目录与用户目录',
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

    function isAbsoluteLike(value) {
      return value.startsWith('/') || /^[A-Za-z]:[\\/]/.test(value) || value.startsWith('\\\\')
    }

    // The skill registry is flat. Locally installed skills prefix their
    // description with `【分组】`; the installed DSH skills do not, so they get
    // a stable Chinese label here instead of an English sentence.
    const BUILTIN_LABELS = {
      'diagnose-windows-sandbox-acl': 'Windows 沙箱权限诊断',
      'dsh-doc': 'DSH 使用说明与插件开发',
      'semantic-scholar': 'Semantic Scholar 论文与作者检索',
      'office': 'Office 文件处理',
      'office-docx': 'Word 文档读写与校验',
      'office-pptx': 'PowerPoint 演示文稿读写与校验',
      'office-xlsx': 'Excel 工作簿与公式读写',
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
      buttonPrimary: {
        padding: '5px 12px',
        border: 'none',
        borderRadius: '6px',
        background: 'var(--dsw-alias-brand-primary)',
        color: 'var(--dsw-alias-bg-base, #1f2024)',
        fontSize: '12px',
        lineHeight: '18px',
        cursor: 'pointer',
        outline: 'none',
        boxShadow: 'none',
      },
      buttonDanger: {
        padding: '3px 9px',
        border: '1px solid var(--dsw-alias-border-l1)',
        borderRadius: '6px',
        background: 'transparent',
        color: 'var(--dsw-alias-state-error-primary)',
        fontSize: '11px',
        lineHeight: '16px',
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
      rootRow: {
        display: 'flex',
        alignItems: 'center',
        gap: '8px',
        padding: '5px 8px',
        border: '1px solid var(--dsw-alias-border-l1)',
        borderRadius: '8px',
      },
      rootPath: {
        flex: '1 1 auto',
        minWidth: 0,
        color: 'var(--dsw-alias-label-primary)',
        overflow: 'hidden',
        textOverflow: 'ellipsis',
        whiteSpace: 'nowrap',
        fontFamily: 'ui-monospace, monospace',
      },
      rootForm: { display: 'flex', alignItems: 'center', gap: '8px' },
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
        style: props.on ? S.toggleOn : S.toggleOff,
        'aria-pressed': props.on ? 'true' : 'false',
        'aria-label': props.ariaLabel,
        disabled: !!props.disabled,
        onClick: props.onClick,
      }, props.on ? props.labelOn : props.labelOff)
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
        const [rootDraft, setRootDraft] = useState('')
        const [query, setQuery] = useState('')
        const [sourceFilter, setSourceFilter] = useState('')
        const [preview, setPreview] = useState(null)

        const load = useCallback(async () => {
          setLoading(true)
          setError('')
          try {
            const response = await fetch(API, { credentials: 'same-origin', cache: 'no-store' })
            let body
            try {
              body = await response.json()
            } catch {
              body = {}
            }
            if (!response.ok || !body || body.ok !== true) {
              throw new Error(label('actionFailed'))
            }
            setData(body)
          } catch (cause) {
            setError(errorMessage(cause))
          } finally {
            setLoading(false)
          }
        }, [])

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
        const rootsSupported = !!(data && data.roots && typeof data.roots.ns === 'string' && data.roots.ns.length > 0)

        const addRoot = () => {
          const value = rootDraft.trim()
          if (value.length === 0 || !isAbsoluteLike(value)) {
            setError(label('invalidRoot'))
            return
          }
          if (roots.includes(value)) {
            setError(label('rootExists'))
            return
          }
          void run('roots', async () => {
            await post({ action: 'setRoots', roots: [...roots, value] })
            setRootDraft('')
            await load()
          })
        }

        const removeRoot = (index) => {
          const next = roots.filter((_, position) => position !== index)
          void run('roots', async () => {
            await post({ action: 'setRoots', roots: next })
            await load()
          })
        }

        const isEnabled = skill => skill.modelInvocable === true && skill.userInvocable === true

        const toggle = (skill) => {
          const enabled = !isEnabled(skill)
          void run(`toggle:${skill.name}`, async () => {
            await post({ action: 'setEnabled', name: skill.name, enabled })
            setData(current => {
              if (!current || !Array.isArray(current.skills)) return current
              return {
                ...current,
                skills: current.skills.map(item => item.name === skill.name
                  ? { ...item, modelInvocable: enabled, userInvocable: enabled }
                  : item),
              }
            })
          })
        }

        const open = (skill) => {
          void run(`open:${skill.name}`, async () => {
            if (!ctx.remote || !ctx.remote.session || typeof ctx.remote.session.openWorkspacePath !== 'function') {
              throw new Error(label('remoteUnavailable'))
            }
            const body = await post({ action: 'open', path: skill.path })
            const result = await ctx.remote.session.openWorkspacePath(
              { path: body.path },
              new AbortController().signal,
            )
            if (result && result.opened === false) throw new Error(label('openFailed'))
          })
        }

        const showPreview = (skill) => {
          setPreview({ name: skill.name, content: '', loading: true, truncated: false })
          void run(`preview:${skill.name}`, async () => {
            const body = await post({ action: 'read', name: skill.name })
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
        const enabledCount = skills.filter(isEnabled).length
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
          return [skill.name, skill.description, skill.whenToUse, skill.path]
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
            h(Stat, { key: 'enabled', label: label('enabledCount'), value: enabledCount }),
            h(Stat, { key: 'withPath', label: label('withPath'), value: withPath }),
          ]),
          rootsSupported ? h('section', { key: 'roots', style: S.card }, [
            h('div', { key: 'title', style: S.cardTitle }, label('rootsTitle')),
            h('div', { key: 'hint', style: S.cardHint }, label('rootsHint')),
            roots.length === 0
              ? h('div', { key: 'none', style: S.emptyText }, label('noRoots'))
              : h('div', { key: 'list', style: S.rootList }, roots.map((root, index) => h('div', {
                  key: `${index}:${root}`,
                  style: S.rootRow,
                }, [
                  h('span', { key: 'path', style: S.rootPath, title: root }, root),
                  h('button', {
                    key: 'remove',
                    type: 'button',
                    style: busy ? { ...S.buttonDanger, ...S.buttonDisabled } : S.buttonDanger,
                    disabled: !!busy,
                    onClick: () => removeRoot(index),
                  }, label('removeRoot')),
                ]))),
            h('div', { key: 'form', style: S.rootForm }, [
              h('input', {
                key: 'input',
                type: 'text',
                style: S.rootInput,
                value: rootDraft,
                placeholder: label('rootPlaceholder'),
                'aria-label': label('rootsTitle'),
                onChange: event => setRootDraft(event.target.value),
                onKeyDown: event => { if (event.key === 'Enter') addRoot() },
              }),
              h('button', {
                key: 'add',
                type: 'button',
                style: busy ? { ...S.buttonPrimary, ...S.buttonDisabled } : S.buttonPrimary,
                disabled: !!busy,
                onClick: addRoot,
              }, label('addRoot')),
            ]),
          ]) : h('div', { key: 'rootsUnsupported', style: S.note }, label('rootsUnsupported')),
          h('section', { key: 'skills', style: S.card }, [
            h('div', { key: 'title', style: S.cardTitle }, label('skillsTitle')),
            h('div', { key: 'scope', style: S.cardHint }, `${label('scope')}: ${label('scopeGlobal')}`),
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
                    const enabled = isEnabled(skill)
                    const summary = descriptions.get(skill.name)?.summary || label('noDescription')
                    const extra = skill.description && skill.description !== summary
                      ? skill.description
                      : (skill.whenToUse || '')
                    return h('article', {
                      key: `${index}:${skill.name}`,
                      style: enabled ? S.skillCard : { ...S.skillCard, ...S.skillCardOff },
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
                        h('span', { key: 'state', style: enabled ? S.toggleOn : S.toggleOff },
                          enabled ? label('enabled') : label('disabled')),
                        h('span', { key: 'source', style: S.pill }, skill.source || '—'),
                        h('span', { key: 'provider', style: S.pill }, skill.provider || '—'),
                        !skill.path ? h('span', { key: 'noPath', style: S.pill }, label('noPath')) : null,
                      ]),
                      skill.path ? h('div', { key: 'path', style: S.skillId, title: skill.path }, skill.path) : null,
                      h('div', { key: 'actions', style: S.skillActions }, [
                        h(ToggleButton, {
                          key: 'switch',
                          on: enabled,
                          disabled: !!busy || !skill.path,
                          ariaLabel: `${skill.name}: ${enabled ? label('enabled') : label('disabled')}`,
                          labelOn: label('disable'),
                          labelOff: label('enable'),
                          onClick: () => toggle(skill),
                        }),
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
                          style: busy || !skill.path ? { ...S.smallButton, ...S.buttonDisabled } : S.smallButton,
                          disabled: !!busy || !skill.path,
                          onClick: () => open(skill),
                        }, busy === `open:${skill.name}` ? label('opening') : label('open')),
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
      inject: ['slots', 'locale', 'remote', 'remote.session'],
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
