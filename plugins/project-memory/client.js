/**
 * Client half of Project + Memory.
 *
 * One sidebar entry and one main panel. The panel exposes workspace-derived
 * projects, saved project/global memories (with an explicit "all auto-saved"
 * filter), pending candidates, project instructions, the text index, the
 * auto-save activity log and memory settings/token usage.
 */
window.__ModuleLoader__.load({
  id: '@local/project-memory',
  factory(require) {
    const React = require('react')
    const { useCallback, useEffect, useMemo, useState } = React
    const h = React.createElement
    const NS = 'project-memory'
    const PANEL_KEY = 'project-memory'
    const API = '/project-memory/api'
    const BUNDLE_PACKAGE = '@zhanjhe/dsh-plugins'
    const ROW_CONFIG_KEY = `${BUNDLE_PACKAGE}#${PANEL_KEY}`

    const DICT = {
      en: {
        'sidebar.label': 'Project & Memory',
        title: 'Project & Memory',
        subtitle: 'Workspace-derived projects, durable memories and bounded local retrieval.',
        refresh: 'Refresh',
        refreshing: 'Refreshing…',
        loading: 'Loading project data…',
        noProjects: 'Create a workspace in DSH first. Each workspace appears here as a project automatically.',
        project: 'Project',
        selectProject: 'Project',
        'tab.memory': 'Memories',
        'tab.candidates': 'Pending',
        'tab.project': 'Project settings',
        'tab.index': 'Content index',
        'tab.activity': 'Activity',
        'tab.settings': 'Settings',
        save: 'Save',
        saving: 'Saving…',
        cancel: 'Cancel',
        edit: 'Edit',
        delete: 'Delete',
        pin: 'Pin',
        unpin: 'Unpin',
        pause: 'Pause',
        resume: 'Resume',
        suppress: 'Never mention',
        add: 'Add memory',
        allAuto: 'All auto-saved',
        export: 'Export JSON',
        search: 'Search memories…',
        'filter.status': 'Status',
        'filter.source': 'Source',
        'filter.scope': 'Scope',
        'status.all': 'All statuses',
        'status.active': 'Active',
        'status.paused': 'Paused',
        'status.archived': 'Archived',
        'status.superseded': 'Superseded',
        'status.expired': 'Expired',
        'source.all': 'All sources',
        'source.auto': 'Auto-saved',
        'source.manual': 'Manual',
        'scope.project': 'Project',
        'scope.global': 'Global',
        noMemories: 'No memories match this filter.',
        noCandidates: 'No pending candidates for this project.',
        noActivity: 'No memory activity yet.',
        scope: 'Scope',
        kind: 'Kind',
        'kind.fact': 'Fact',
        'kind.decision': 'Decision',
        'kind.constraint': 'Constraint',
        'kind.preference': 'Preference',
        'kind.open_question': 'Open question',
        titleField: 'Title',
        contentField: 'Content',
        tagsField: 'Tags (comma separated)',
        pinned: 'Pin to prompt priority',
        'origin.auto': 'Auto',
        'origin.manual': 'Manual',
        projectMode: 'Memory mode',
        'mode.default': 'Default memory',
        'mode.projectOnly': 'Project-only memory',
        description: 'Project description',
        instructions: 'Project instructions',
        workspacePath: 'Workspace path',
        sessions: 'Sessions',
        activeMemories: 'Active memories',
        autoSaved: 'Auto-saved',
        pending: 'Pending candidates',
        projectSaved: 'Project settings saved.',
        indexTitle: 'Workspace text index',
        indexHint: 'Text files are indexed automatically. PDF, Office, images, binaries and ignored build folders are skipped.',
        indexRefresh: 'Refresh index',
        indexNotReady: 'No index has been built for this project yet.',
        indexFiles: 'Files indexed',
        indexSkipped: 'Files skipped',
        indexChunks: 'Text chunks',
        indexBytes: 'Bytes indexed',
        indexAt: 'Indexed at',
        indexTruncated: 'Index truncated at safety limits.',
        indexRoot: 'Workspace available',
        candidateEvidence: 'Evidence',
        candidateReason: 'Reason',
        confidence: 'Confidence',
        accept: 'Save memory',
        ignore: 'Ignore once',
        suppressCandidate: 'Never suggest this again',
        replaces: 'Replaces an existing memory',
        activityAuto: 'Auto-saved',
        activityManual: 'Manual save',
        activityCandidate: 'Candidate accepted',
        activityRejected: 'Candidate rejected',
        activityUpdated: 'Memory updated',
        activityDeleted: 'Memory deleted',
        activityPaused: 'Memory paused',
        activitySuppressed: 'Never mention again',
        activityResumed: 'Memory resumed',
        activityUndone: 'Auto-save undone',
        activityGeneric: 'Memory activity',
        undo: 'Undo',
        undone: 'Undone',
        settingsTitle: 'Memory settings',
        memoryEnabled: 'Memory enabled',
        autoExtract: 'Automatic extraction',
        autoSaveProject: 'Automatically save safe project memories',
        referenceSavedMemories: 'Reference saved global memories',
        referenceChatHistory: 'Reference same-project chat history',
        autoIndex: 'Automatically index workspace text',
        injectBudget: 'Injected memory budget (characters)',
        extractionEvery: 'Extract every N completed turns',
        maxPerHour: 'Maximum extraction calls per hour',
        usageTitle: 'Automatic extraction usage',
        usageCalls: 'Calls',
        usageInput: 'Input tokens',
        usageOutput: 'Output tokens',
        usageFailed: 'Failed calls',
        saveSettings: 'Save settings',
        settingsHint: 'Automatic extraction uses the current session model and consumes tokens. Global memories are never auto-saved.',
        pluginSettingsHeading: 'Project & Memory global settings',
        pluginSettingsHint: 'These global settings apply to every project and Session. Per-project description, instructions and memory mode live in the project panel. Feature switches stay in the Components list above.',
        pluginSettingsSaved: 'Plugin settings saved.',
        errorPrefix: 'Could not complete: ',
        requestError: 'Could not load Project & Memory.',
        exported: 'Exported local project data.',
        noExport: 'Nothing to export for this project.',
        confirmDelete: 'Delete this memory? This only affects future context; past chats remain.',
        source: 'Source',
        edited: 'Edited',
      },
      zh: {
        'sidebar.label': '项目与记忆',
        title: '项目与记忆',
        subtitle: '按工作区自动推导项目，保存长期记忆，并对本地内容做有界检索。',
        refresh: '刷新',
        refreshing: '刷新中…',
        loading: '正在读取项目数据…',
        noProjects: '请先在 DSH 中创建工作区。每个工作区会自动出现在这里作为项目。',
        project: '项目',
        selectProject: '项目',
        'tab.memory': '记忆',
        'tab.candidates': '待确认',
        'tab.project': '项目设置',
        'tab.index': '内容索引',
        'tab.activity': '活动',
        'tab.settings': '设置',
        save: '保存',
        saving: '保存中…',
        cancel: '取消',
        edit: '编辑',
        delete: '删除',
        pin: '置顶',
        unpin: '取消置顶',
        pause: '停用',
        resume: '恢复',
        suppress: '以后不要提及',
        add: '新增记忆',
        allAuto: '全部自动保存',
        export: '导出 JSON',
        search: '搜索记忆…',
        'filter.status': '状态',
        'filter.source': '来源',
        'filter.scope': '范围',
        'status.all': '全部状态',
        'status.active': '活跃',
        'status.paused': '已停用',
        'status.archived': '已归档',
        'status.superseded': '已替代',
        'status.expired': '已过期',
        'source.all': '全部来源',
        'source.auto': '自动保存',
        'source.manual': '手动保存',
        'scope.project': '项目',
        'scope.global': '全局',
        noMemories: '当前筛选下没有记忆。',
        noCandidates: '这个项目没有待确认候选。',
        noActivity: '还没有记忆活动记录。',
        scope: '范围',
        kind: '类型',
        'kind.fact': '事实',
        'kind.decision': '决定',
        'kind.constraint': '约束',
        'kind.preference': '偏好',
        'kind.open_question': '未决问题',
        titleField: '标题',
        contentField: '正文',
        tagsField: '标签（逗号分隔）',
        pinned: '置顶优先注入',
        'origin.auto': '自动',
        'origin.manual': '手动',
        projectMode: '记忆模式',
        'mode.default': '默认记忆',
        'mode.projectOnly': '仅项目记忆',
        description: '项目说明',
        instructions: '项目指令',
        workspacePath: '工作区路径',
        sessions: '会话数',
        activeMemories: '活跃记忆',
        autoSaved: '自动保存',
        pending: '待确认候选',
        projectSaved: '项目设置已保存。',
        indexTitle: '工作区文本索引',
        indexHint: '自动索引工作区文本；PDF、Office、图片、二进制与被忽略的构建目录会跳过。',
        indexRefresh: '刷新索引',
        indexNotReady: '这个项目还没有建立索引。',
        indexFiles: '已索引文件',
        indexSkipped: '跳过文件',
        indexChunks: '文本分块',
        indexBytes: '索引字节数',
        indexAt: '索引时间',
        indexTruncated: '索引已达到安全上限并截断。',
        indexRoot: '工作区可用',
        candidateEvidence: '证据',
        candidateReason: '原因',
        confidence: '置信度',
        accept: '保存为记忆',
        ignore: '忽略一次',
        suppressCandidate: '以后不再建议',
        replaces: '可能替代已有记忆',
        activityAuto: '自动保存',
        activityManual: '手动保存',
        activityCandidate: '确认候选',
        activityRejected: '拒绝候选',
        activityUpdated: '更新记忆',
        activityDeleted: '删除记忆',
        activityPaused: '停用记忆',
        activitySuppressed: '以后不要提及',
        activityResumed: '恢复记忆',
        activityUndone: '撤销自动保存',
        activityGeneric: '记忆活动',
        undo: '撤销',
        undone: '已撤销',
        settingsTitle: '记忆设置',
        memoryEnabled: '启用记忆',
        autoExtract: '自动提取',
        autoSaveProject: '项目内自动保存安全记忆',
        referenceSavedMemories: '引用全局已保存记忆',
        referenceChatHistory: '引用同项目历史会话',
        autoIndex: '自动索引工作区文本',
        injectBudget: '注入预算（字符）',
        extractionEvery: '每 N 个完成回合提取一次',
        maxPerHour: '每小时最多提取调用',
        usageTitle: '自动提取用量',
        usageCalls: '调用次数',
        usageInput: '输入 Tokens',
        usageOutput: '输出 Tokens',
        usageFailed: '失败次数',
        saveSettings: '保存设置',
        settingsHint: '自动提取使用当前会话模型，会消耗 Tokens；全局记忆不自动保存。',
        pluginSettingsHeading: '项目与记忆全局设置',
        pluginSettingsHint: '这些全局设置对所有项目和会话生效；项目说明、指令与记忆模式在各项目页签中维护。其它功能的启用/停用使用上方组件列表逐项控制。',
        pluginSettingsSaved: '插件设置已保存。',
        errorPrefix: '操作失败：',
        requestError: '读取项目与记忆失败。',
        exported: '已导出本地项目数据。',
        noExport: '这个项目没有可导出的内容。',
        confirmDelete: '删除这条记忆？它只会影响后续上下文，旧会话仍然保留。',
        source: '来源',
        edited: '已编辑',
      },
    }

    function filterMemories(memories, { workspaceId, scope, status, source, search }) {
      const needle = String(search ?? '').trim().toLowerCase()
      return (memories ?? []).filter(memory => {
        if (scope === 'project') {
          if (memory.scope !== 'project' || memory.projectId !== workspaceId) return false
        } else if (scope === 'global') {
          if (memory.scope !== 'global') return false
        } else if (memory.scope === 'project' && memory.projectId !== workspaceId) {
          return false
        }
        if (status && status !== 'all' && memory.status !== status) return false
        if (source && source !== 'all' && memory.origin !== source) return false
        if (needle) {
          const haystack = `${memory.title}\n${memory.content}\n${(memory.tags ?? []).join(' ')}`.toLowerCase()
          if (!haystack.includes(needle)) return false
        }
        return true
      })
    }

    function scopeForProject(memoryMode, scope) {
      return memoryMode === 'project-only' && scope !== 'project' ? 'project' : scope
    }

    const S = {
      root: {
        display: 'flex', flexDirection: 'column', gap: '12px', padding: '16px 20px 28px',
        height: '100%', minHeight: 0, boxSizing: 'border-box', overflowY: 'auto',
        color: 'var(--dsw-alias-label-primary, #e6e6e6)',
      },
      head: { display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' },
      title: { margin: 0, fontSize: '16px', fontWeight: 600 },
      hint: { margin: 0, fontSize: '12px', lineHeight: 1.6, color: 'var(--dsw-alias-label-secondary, #9aa0aa)' },
      select: {
        padding: '5px 8px', borderRadius: '6px', fontSize: '12px', fontFamily: 'inherit', maxWidth: '320px',
        border: '1px solid var(--dsw-alias-border-l1, rgba(255,255,255,.12))',
        background: 'var(--dsw-alias-bg-layer-1, rgba(255,255,255,.04))',
        color: 'var(--dsw-alias-label-primary, #e6e6e6)',
      },
      input: {
        padding: '5px 8px', borderRadius: '6px', fontSize: '12px', fontFamily: 'inherit', minWidth: '150px',
        border: '1px solid var(--dsw-alias-border-l1, rgba(255,255,255,.12))',
        background: 'var(--dsw-alias-bg-layer-1, rgba(255,255,255,.04))',
        color: 'var(--dsw-alias-label-primary, #e6e6e6)', boxSizing: 'border-box',
      },
      textarea: {
        width: '100%', minHeight: '80px', resize: 'vertical', padding: '8px', borderRadius: '6px',
        fontSize: '12px', lineHeight: 1.6, fontFamily: 'inherit', boxSizing: 'border-box',
        border: '1px solid var(--dsw-alias-border-l1, rgba(255,255,255,.12))',
        background: 'var(--dsw-alias-bg-layer-1, rgba(255,255,255,.04))',
        color: 'var(--dsw-alias-label-primary, #e6e6e6)',
      },
      button: {
        padding: '5px 10px', border: '1px solid var(--dsw-alias-border-l1, rgba(255,255,255,.12))',
        borderRadius: '6px', background: 'transparent', color: 'var(--dsw-alias-label-primary, #e6e6e6)',
        fontSize: '12px', cursor: 'pointer', fontFamily: 'inherit',
      },
      primary: {
        padding: '5px 10px', border: '1px solid var(--dsw-alias-brand-primary, #4f7cff)',
        borderRadius: '6px', background: 'var(--dsw-alias-brand-primary, #4f7cff)',
        color: 'var(--dsw-alias-bg-base, #1f2024)', fontSize: '12px', cursor: 'pointer', fontFamily: 'inherit',
      },
      danger: {
        padding: '5px 10px', border: '1px solid var(--dsw-alias-state-error-primary, #ff8b8b)',
        borderRadius: '6px', background: 'transparent', color: 'var(--dsw-alias-state-error-primary, #ff8b8b)',
        fontSize: '12px', cursor: 'pointer', fontFamily: 'inherit',
      },
      tabs: { display: 'flex', gap: '6px', flexWrap: 'wrap' },
      tab: {
        padding: '5px 10px', borderRadius: '999px', fontSize: '12px', cursor: 'pointer', fontFamily: 'inherit',
        border: '1px solid var(--dsw-alias-border-l1, rgba(255,255,255,.12))', background: 'transparent',
        color: 'var(--dsw-alias-label-secondary, #9aa0aa)',
      },
      tabActive: {
        borderColor: 'var(--dsw-alias-brand-primary, #4f7cff)', background: 'var(--dsw-alias-brand-primary, #4f7cff)',
        color: 'var(--dsw-alias-bg-base, #1f2024)',
      },
      card: {
        padding: '10px 12px', borderRadius: '8px',
        border: '1px solid var(--dsw-alias-border-l1, rgba(255,255,255,.12))',
        background: 'var(--dsw-alias-bg-layer-1, rgba(255,255,255,.04))',
      },
      row: { display: 'flex', gap: '10px', alignItems: 'flex-start', justifyContent: 'space-between', flexWrap: 'wrap' },
      titleLine: { fontSize: '13px', fontWeight: 600, lineHeight: 1.5 },
      bodyText: { margin: '4px 0 0', fontSize: '12px', lineHeight: 1.6, whiteSpace: 'pre-wrap', wordBreak: 'break-word' },
      meta: { fontSize: '11px', lineHeight: 1.5, color: 'var(--dsw-alias-label-secondary, #9aa0aa)' },
      badge: {
        display: 'inline-block', padding: '1px 6px', marginRight: '5px', borderRadius: '999px', fontSize: '10px',
        border: '1px solid var(--dsw-alias-border-l1, rgba(255,255,255,.12))',
        color: 'var(--dsw-alias-label-secondary, #9aa0aa)',
      },
      actions: { display: 'flex', gap: '6px', flexWrap: 'wrap', alignItems: 'center' },
      filters: { display: 'flex', gap: '6px', flexWrap: 'wrap', alignItems: 'center' },
      error: { margin: 0, fontSize: '12px', color: 'var(--dsw-alias-state-error-primary, #ff8b8b)' },
      success: { margin: 0, fontSize: '12px', color: 'var(--dsw-alias-state-success-primary, #7ee0c0)' },
      empty: { padding: '18px', textAlign: 'center', fontSize: '12px', color: 'var(--dsw-alias-label-secondary, #9aa0aa)' },
      notice: {
        padding: '8px 10px', borderRadius: '8px', fontSize: '12px', lineHeight: 1.6,
        border: '1px solid var(--dsw-alias-border-l1, rgba(255,255,255,.12))',
        background: 'var(--dsw-alias-bg-layer-1, rgba(255,255,255,.04))',
      },
      label: { display: 'flex', flexDirection: 'column', gap: '4px', fontSize: '12px' },
      checkbox: { display: 'flex', alignItems: 'center', gap: '8px', fontSize: '12px' },
      grid2: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '10px' },
      pluginSettings: {
        display: 'flex', flexDirection: 'column', gap: '12px',
        color: 'var(--dsw-alias-label-primary, #e6e6e6)',
      },
    }

    async function requestJson(path, options) {
      const response = await fetch(path, { credentials: 'same-origin', ...options })
      let payload = null
      try { payload = await response.json() } catch { /* not JSON */ }
      if (!response.ok || !payload || payload.ok !== true) {
        const error = new Error(payload?.message || payload?.error || `HTTP ${response.status}`)
        error.code = payload?.code
        throw error
      }
      return payload
    }

    function PanelIcon({ size, active }) {
      const edge = Math.round(Number(size) || 18)
      const color = active ? 'var(--dsw-alias-label-primary)' : 'var(--dsw-alias-label-secondary)'
      return h('svg', {
        viewBox: '0 0 64 64', width: edge, height: edge, style: { display: 'block' }, 'aria-hidden': true,
      }, [
        h('rect', { key: 'r', x: 8, y: 10, width: 48, height: 44, rx: 8, fill: 'none', stroke: color, 'stroke-width': 4 }),
        h('path', { key: 'l1', d: 'M18 23h28M18 32h18M18 41h22', fill: 'none', stroke: color, 'stroke-width': 4, 'stroke-linecap': 'round' }),
      ])
    }

    function settingsControls(form, update, t) {
      const checkbox = (key, label) => h('label', { key, style: S.checkbox }, [
        h('input', { type: 'checkbox', checked: form[key] === true, onChange: update(key) }),
        label,
      ])
      return [
        h('div', { key: 'checks', style: S.card }, [
          checkbox('memoryEnabled', t('memoryEnabled')),
          checkbox('autoExtract', t('autoExtract')),
          checkbox('autoSaveProject', t('autoSaveProject')),
          checkbox('referenceSavedMemories', t('referenceSavedMemories')),
          checkbox('referenceChatHistory', t('referenceChatHistory')),
          checkbox('autoIndex', t('autoIndex')),
        ]),
        h('div', { key: 'numbers', style: S.grid2 }, [
          h('label', { key: 'budget', style: S.label }, t('injectBudget'), h('input', {
            style: S.input, type: 'number', min: 500, max: 12000, value: form.injectBudgetChars, onChange: update('injectBudgetChars'),
          })),
          h('label', { key: 'every', style: S.label }, t('extractionEvery'), h('input', {
            style: S.input, type: 'number', min: 1, max: 20, value: form.extractionEveryTurns, onChange: update('extractionEveryTurns'),
          })),
          h('label', { key: 'max', style: S.label }, t('maxPerHour'), h('input', {
            style: S.input, type: 'number', min: 1, max: 120, value: form.maxExtractionCallsPerHour, onChange: update('maxExtractionCallsPerHour'),
          })),
        ]),
      ]
    }

    function createBundleSettingsView(t) {
      return function BundleSettingsView({ view }) {
        const [form, setForm] = useState(null)
        const [usage, setUsage] = useState(null)
        const [busy, setBusy] = useState('load')
        const [error, setError] = useState('')
        const [message, setMessage] = useState('')

        const load = useCallback(async () => {
          setBusy('load')
          try {
            const next = await requestJson(API, { headers: { accept: 'application/json' } })
            setForm({ ...next.settings })
            setUsage(next.usage ?? null)
            setError('')
          } catch (requestError) {
            setError(`${t('errorPrefix')}${requestError.message || t('requestError')}`)
          } finally {
            setBusy('')
          }
        }, [t])

        useEffect(() => {
          if (view === 'page') void load()
        }, [load, view])

        if (view !== 'page') return null
        if (form === null) {
          return h('div', { style: S.pluginSettings }, [
            error
              ? h('p', { key: 'error', style: S.error }, error)
              : h('p', { key: 'loading', style: S.hint }, busy === 'load' ? t('loading') : ''),
          ])
        }

        const update = key => event => setForm(prev => ({
          ...prev,
          [key]: event.target.type === 'checkbox' ? event.target.checked : event.target.value,
        }))
        const save = async () => {
          setBusy('save')
          try {
            const next = await requestJson(API, {
              method: 'POST',
              headers: { 'content-type': 'application/json', accept: 'application/json' },
              body: JSON.stringify({
                action: 'settings.update',
                settings: {
                  ...form,
                  injectBudgetChars: Number(form.injectBudgetChars),
                  extractionEveryTurns: Number(form.extractionEveryTurns),
                  maxExtractionCallsPerHour: Number(form.maxExtractionCallsPerHour),
                },
              }),
            })
            setForm({ ...next.settings })
            setUsage(next.usage ?? null)
            setError('')
            setMessage(t('pluginSettingsSaved'))
          } catch (requestError) {
            setError(`${t('errorPrefix')}${requestError.message || t('requestError')}`)
            setMessage('')
          } finally {
            setBusy('')
          }
        }

        const numberOf = value => Number.isFinite(Number(value)) ? String(Number(value)) : '0'
        return h('div', { style: S.pluginSettings, 'data-suite-settings': '' }, [
          h('h3', { key: 'title', style: S.title }, t('pluginSettingsHeading')),
          h('p', { key: 'hint', style: S.hint }, t('pluginSettingsHint')),
          ...settingsControls(form, update, t),
          h('div', { key: 'actions', style: S.actions }, [
            h('button', {
              key: 'save', type: 'button', disabled: busy !== '', 'data-suite-settings-save': '',
              style: { ...S.primary, ...(busy !== '' ? { opacity: 0.5, cursor: 'default' } : null) },
              onClick: () => void save(),
            }, busy === 'save' ? t('saving') : t('saveSettings')),
            h('button', {
              key: 'refresh', type: 'button', disabled: busy !== '', style: S.button,
              onClick: () => void load(),
            }, busy === 'load' ? t('refreshing') : t('refresh')),
          ]),
          error ? h('p', { key: 'error', style: S.error }, error) : null,
          message ? h('p', { key: 'message', style: S.success }, message) : null,
          usage ? h('div', { key: 'usage', style: S.card }, [
            h('div', { key: 'label', style: S.titleLine }, t('usageTitle')),
            h('div', { key: 'value', style: S.meta }, `${t('usageCalls')}: ${numberOf(usage.extractionCalls)} · ${t('usageInput')}: ${numberOf(usage.inputTokens)} · ${t('usageOutput')}: ${numberOf(usage.outputTokens)} · ${t('usageFailed')}: ${numberOf(usage.failedCalls)}`),
          ]) : null,
        ])
      }
    }

    function createView(t) {
      return function ProjectMemoryView() {
        const [data, setData] = useState(null)
        const [loading, setLoading] = useState(true)
        const [busy, setBusy] = useState('')
        const [error, setError] = useState('')
        const [message, setMessage] = useState('')
        const [workspaceId, setWorkspaceId] = useState('')
        const [tab, setTab] = useState('memory')
        const [memoryScope, setMemoryScope] = useState('project')
        const [memoryStatus, setMemoryStatus] = useState('active')
        const [memorySource, setMemorySource] = useState('all')
        const [memorySearch, setMemorySearch] = useState('')
        const [forms, setForms] = useState({
          memory: null,
          project: null,
          settings: null,
        })

        const load = useCallback(async (busyKey = '') => {
          if (busyKey) setBusy(busyKey)
          try {
            const next = await requestJson(API, { headers: { accept: 'application/json' } })
            setData(next)
            setError('')
            if (next.projects.length > 0 && !next.projects.some(project => project.workspaceId === workspaceId)) {
              setWorkspaceId(next.projects[0].workspaceId)
            }
          } catch (requestError) {
            setError(`${t('errorPrefix')}${requestError.message || t('requestError')}`)
          } finally {
            setLoading(false)
            setBusy('')
          }
        }, [t, workspaceId])

        useEffect(() => { load() }, [load])
        useEffect(() => {
          const refreshOnFocus = () => { if (document.visibilityState === 'visible') load() }
          window.addEventListener('focus', refreshOnFocus)
          document.addEventListener('visibilitychange', refreshOnFocus)
          return () => {
            window.removeEventListener('focus', refreshOnFocus)
            document.removeEventListener('visibilitychange', refreshOnFocus)
          }
        }, [load])

        const post = useCallback(async (body, successMessage = '') => {
          setBusy(body.action)
          try {
            const next = await requestJson(API, {
              method: 'POST',
              headers: { 'content-type': 'application/json', accept: 'application/json' },
              body: JSON.stringify(body),
            })
            setData(next)
            setError('')
            setMessage(successMessage)
            return true
          } catch (requestError) {
            setError(`${t('errorPrefix')}${requestError.message || t('requestError')}`)
            setMessage('')
            return false
          } finally {
            setBusy('')
          }
        }, [t])

        const projects = data?.projects ?? []
        const selected = projects.find(project => project.workspaceId === workspaceId) ?? projects[0] ?? null
        const selectedId = selected?.workspaceId ?? ''
        const settings = data?.settings ?? {}
        const restrictGlobal = selected?.memoryMode === 'project-only'
        const effectiveMemoryScope = scopeForProject(selected?.memoryMode, memoryScope)
        useEffect(() => {
          if (restrictGlobal && memoryScope !== 'project') setMemoryScope('project')
        }, [restrictGlobal, memoryScope])
        const visibleMemories = useMemo(() => selected
          ? filterMemories(data?.memories, {
            workspaceId: selectedId, scope: effectiveMemoryScope, status: memoryStatus, source: memorySource, search: memorySearch,
          })
          : [], [data?.memories, selected, selectedId, effectiveMemoryScope, memoryStatus, memorySource, memorySearch])
        const allAutoCount = useMemo(() => selected && data?.memories
          ? data.memories.filter(memory => memory.projectId === selectedId && memory.scope === 'project' && memory.origin === 'auto').length
          : 0, [data?.memories, selected, selectedId])
        const candidates = selected ? (data?.candidates ?? []).filter(candidate =>
          candidate.projectId === selectedId && !(restrictGlobal && candidate.scope === 'global')) : []
        const activity = (data?.activity ?? []).filter(entry => entry.workspaceId === null || entry.workspaceId === selectedId)
        const projectMemoryForm = forms.memory
        const projectForm = forms.project
        const settingsForm = forms.settings

        const setProjectTab = next => {
          setTab(next)
          setMessage('')
          if (next === 'project') openProjectForm()
          if (next === 'settings') openSettingsForm()
        }
        const openMemoryForm = memory => {
          setMessage('')
          if (memory) {
            setForms(prev => ({ ...prev, memory: {
              id: memory.id, scope: memory.scope, kind: memory.kind, title: memory.title, content: memory.content,
              pinned: memory.pinned, tags: (memory.tags ?? []).join(', '), edit: true,
            } }))
          } else {
            const scope = memoryScope === 'global' && !restrictGlobal ? 'global' : 'project'
            setForms(prev => ({ ...prev, memory: {
              id: null, scope, kind: 'fact', title: '', content: '', pinned: false, tags: '', edit: false,
            } }))
          }
        }
        const openSettingsForm = () => {
          if (!settings || forms.settings) return
          setForms(prev => ({ ...prev, settings: {
            memoryEnabled: settings.memoryEnabled, autoExtract: settings.autoExtract,
            autoSaveProject: settings.autoSaveProject, referenceSavedMemories: settings.referenceSavedMemories,
            referenceChatHistory: settings.referenceChatHistory, autoIndex: settings.autoIndex,
            injectBudgetChars: settings.injectBudgetChars, extractionEveryTurns: settings.extractionEveryTurns,
            maxExtractionCallsPerHour: settings.maxExtractionCallsPerHour,
          } }))
        }
        const openProjectForm = () => {
          if (!selected || forms.project) return
          setForms(prev => ({ ...prev, project: {
            description: selected.description, instructions: selected.instructions, memoryMode: selected.memoryMode,
          } }))
        }

        if (loading && data === null) return h('div', { style: S.root }, h('p', { style: S.hint }, t('loading')))
        if (data === null) return h('div', { style: S.root }, h('p', { style: S.error }, error || t('requestError')))

        const numberOf = value => Number.isFinite(Number(value)) ? String(Number(value)) : '0'
        const formatTime = value => Number.isFinite(Number(value)) && Number(value) > 0
          ? new Date(Number(value)).toLocaleString() : '—'
        const badge = (key, text) => h('span', { key, style: S.badge }, text)
        const kindLabel = kind => t(`kind.${kind}`) || kind
        const statusLabel = status => t(`status.${status}`) || status
        const activityLabel = type => {
          const map = {
            'auto-saved': 'activityAuto', 'manual-saved': 'activityManual', 'candidate-saved': 'activityCandidate',
            'candidate-rejected': 'activityRejected', 'memory-updated': 'activityUpdated',
            'memory-deleted': 'activityDeleted', 'memory-paused': 'activityPaused',
            'memory-suppressed': 'activitySuppressed', 'memory-resumed': 'activityResumed', 'auto-undone': 'activityUndone',
          }
          return t(map[type] || 'activityGeneric')
        }
        const saveForm = async () => {
          if (!projectMemoryForm || busy) return
          const payload = {
            action: projectMemoryForm.edit ? 'memory.update' : 'memory.save',
            id: projectMemoryForm.id ?? undefined,
            scope: projectMemoryForm.edit ? undefined : projectMemoryForm.scope,
            workspaceId: selectedId,
            kind: projectMemoryForm.kind,
            title: projectMemoryForm.title,
            content: projectMemoryForm.content,
            pinned: projectMemoryForm.pinned,
            tags: projectMemoryForm.tags.split(',').map(item => item.trim()).filter(Boolean),
          }
          if (await post(payload, '')) setForms(prev => ({ ...prev, memory: null }))
        }
        const saveProjectForm = async () => {
          if (!projectForm || !selectedId || busy) return
          if (await post({ action: 'project.update', workspaceId: selectedId, ...projectForm }, t('projectSaved'))) {
            setForms(prev => ({ ...prev, project: null }))
          }
        }
        const saveSettingsForm = async () => {
          if (!settingsForm || busy) return
          const next = {
            ...settingsForm,
            injectBudgetChars: Number(settingsForm.injectBudgetChars),
            extractionEveryTurns: Number(settingsForm.extractionEveryTurns),
            maxExtractionCallsPerHour: Number(settingsForm.maxExtractionCallsPerHour),
          }
          if (await post({ action: 'settings.update', settings: next }, t('projectSaved'))) {
            setForms(prev => ({ ...prev, settings: null }))
          }
        }
        const exportCurrent = () => {
          if (!selected) return
          const project = data.memories.filter(memory => memory.scope === 'project' && memory.projectId === selectedId)
          const globalMemories = restrictGlobal ? [] : data.memories.filter(memory => memory.scope === 'global')
          if (project.length === 0 && globalMemories.length === 0) {
            setMessage(t('noExport'))
            return
          }
          const payload = {
            exportedAt: new Date().toISOString(), project: selected,
            projectMemories: project, globalMemories, candidates: data.candidates,
            activity: data.activity.filter(entry => entry.workspaceId === selectedId),
          }
          const blob = new Blob([`${JSON.stringify(payload, null, 2)}\n`], { type: 'application/json' })
          const href = URL.createObjectURL(blob)
          const anchor = document.createElement('a')
          anchor.href = href
          anchor.download = `${selected.title || 'project'}-memory.json`
          anchor.click()
          setTimeout(() => URL.revokeObjectURL(href), 0)
          setMessage(t('exported'))
        }

        const tabButton = (key, label) => h('button', {
          key, type: 'button', style: { ...S.tab, ...(tab === key ? S.tabActive : null) },
          onClick: () => setProjectTab(key),
        }, label)
        const smallButton = (label, onClick, style = S.button, disabled = false) => h('button', {
          type: 'button', style: { ...style, ...(disabled ? { opacity: 0.5, cursor: 'default' } : null) },
          disabled, onClick,
        }, label)

        const projectHeader = h('div', { style: S.card }, [
          h('div', { key: 'head', style: S.row }, [
            h('div', { key: 'left' }, [
              h('div', { style: S.titleLine }, selected ? selected.title : t('noProjects')),
              selected ? h('div', { style: S.hint }, `${selected.path || '—'} · ${t('sessions')}: ${numberOf(selected.sessionCount)}`) : null,
            ]),
            selected ? h('div', { key: 'stats', style: S.meta }, [
              badge('active', `${t('activeMemories')} ${numberOf(selected.counts?.activeMemories)}`),
              badge('auto', `${t('autoSaved')} ${numberOf(selected.counts?.autoSaved)}`),
              badge('pending', `${t('pending')} ${numberOf(selected.counts?.pendingCandidates)}`),
              badge('mode', selected.memoryMode === 'project-only' ? t('mode.projectOnly') : t('mode.default')),
            ]) : null,
          ]),
          error ? h('p', { key: 'error', style: S.error }, error) : null,
          message ? h('p', { key: 'message', style: S.success }, message) : null,
        ])

        let body = null
        if (tab === 'memory') {
          body = h('div', { style: { display: 'flex', flexDirection: 'column', gap: '10px' } }, [
            h('div', { key: 'filters', style: S.filters }, [
              h('input', {
                key: 'search', style: S.input, value: memorySearch,
                placeholder: t('search'), onChange: event => setMemorySearch(event.target.value),
              }),
              h('select', {
                key: 'scope', style: S.select, value: effectiveMemoryScope,
                onChange: event => setMemoryScope(event.target.value),
              }, [
                h('option', { key: 'project', value: 'project' }, t('scope.project')),
                h('option', { key: 'global', value: 'global', disabled: restrictGlobal }, t('scope.global')),
                h('option', { key: 'all', value: 'all', disabled: restrictGlobal }, `${t('scope.project')} + ${t('scope.global')}`),
              ]),
              h('select', {
                key: 'status', style: S.select, value: memoryStatus,
                onChange: event => setMemoryStatus(event.target.value),
              }, [
                ['all', 'status.all'], ['active', 'status.active'], ['paused', 'status.paused'],
                ['archived', 'status.archived'], ['superseded', 'status.superseded'], ['expired', 'status.expired'],
              ].map(([value, label]) => h('option', { key: value, value }, t(label)))),
              h('select', {
                key: 'source', style: S.select, value: memorySource,
                onChange: event => setMemorySource(event.target.value),
              }, [
                ['all', 'source.all'], ['auto', 'source.auto'], ['manual', 'source.manual'],
              ].map(([value, label]) => h('option', { key: value, value }, t(label)))),
              smallButton(t('allAuto'), () => {
                setMemoryScope('project'); setMemoryStatus('all'); setMemorySource('auto'); setMemorySearch('')
              }),
              selected ? smallButton(t('add'), () => openMemoryForm(null), S.primary) : null,
              selected ? smallButton(t('export'), exportCurrent) : null,
              h('span', { style: S.meta }, `${t('allAuto')}: ${allAutoCount}`),
            ]),
            projectMemoryForm ? h('div', { style: S.card, key: 'form' }, [
              h('div', { style: S.grid2 }, [
                h('label', { key: 'scope', style: S.label }, t('scope'), h('select', {
                  style: S.select, value: projectMemoryForm.scope, disabled: projectMemoryForm.edit,
                  onChange: event => setForms(prev => ({ ...prev, memory: { ...prev.memory, scope: event.target.value } })),
                }, [
                  h('option', { key: 'p', value: 'project' }, t('scope.project')),
                  h('option', { key: 'g', value: 'global', disabled: selected?.memoryMode === 'project-only' }, t('scope.global')),
                ])),
                h('label', { key: 'kind', style: S.label }, t('kind'), h('select', {
                  style: S.select, value: projectMemoryForm.kind,
                  onChange: event => setForms(prev => ({ ...prev, memory: { ...prev.memory, kind: event.target.value } })),
                }, ['fact', 'decision', 'constraint', 'preference', 'open_question'].map(kind =>
                  h('option', { key: kind, value: kind }, kindLabel(kind))))),
                h('label', { key: 'title', style: S.label }, t('titleField'), h('input', {
                  style: S.input, value: projectMemoryForm.title,
                  onChange: event => setForms(prev => ({ ...prev, memory: { ...prev.memory, title: event.target.value } })),
                })),
                h('label', { key: 'tags', style: S.label }, t('tagsField'), h('input', {
                  style: S.input, value: projectMemoryForm.tags,
                  onChange: event => setForms(prev => ({ ...prev, memory: { ...prev.memory, tags: event.target.value } })),
                })),
              ]),
              h('label', { style: S.label }, t('contentField'), h('textarea', {
                style: S.textarea, value: projectMemoryForm.content,
                onChange: event => setForms(prev => ({ ...prev, memory: { ...prev.memory, content: event.target.value } })),
              })),
              h('label', { style: S.checkbox }, h('input', {
                type: 'checkbox', checked: projectMemoryForm.pinned,
                onChange: event => setForms(prev => ({ ...prev, memory: { ...prev.memory, pinned: event.target.checked } })),
              }), t('pinned')),
              h('div', { style: S.actions }, [
                smallButton(t('save'), saveForm, S.primary, busy !== ''),
                smallButton(t('cancel'), () => setForms(prev => ({ ...prev, memory: null }))),
              ]),
            ]) : null,
            visibleMemories.length === 0
              ? h('div', { key: 'empty', style: S.empty }, t('noMemories'))
              : visibleMemories.map(memory => h('div', { key: memory.id, style: S.card }, [
                h('div', { style: S.row }, [
                  h('div', { key: 'main', style: { minWidth: 0, flex: '1 1 300px' } }, [
                    h('div', { style: S.titleLine }, [
                      badge('kind', kindLabel(memory.kind)),
                      badge('origin', memory.origin === 'auto' ? t('origin.auto') : t('origin.manual')),
                      memory.pinned ? badge('pin', t('pin')) : null,
                      memory.status !== 'active' ? badge('status', statusLabel(memory.status)) : null,
                      memory.doNotMention ? badge('suppress', t('suppress')) : null,
                      memory.editedByUser ? badge('edited', t('edited')) : null,
                      memory.title,
                    ]),
                    h('p', { style: S.bodyText }, memory.content),
                    h('div', { style: S.meta }, ` ${t('source')}: ${memory.source?.type || 'manual'}${memory.source?.sessionId ? ` · ${memory.source.sessionId}` : ''} · ${formatTime(memory.updatedAt)}`),
                  ]),
                  h('div', { key: 'actions', style: S.actions }, [
                    smallButton(t('edit'), () => openMemoryForm(memory)),
                    smallButton(memory.pinned ? t('unpin') : t('pin'), () => post({ action: 'memory.update', id: memory.id, pinned: !memory.pinned })),
                    memory.status === 'active'
                      ? smallButton(t('pause'), () => post({ action: 'memory.pause', id: memory.id }))
                      : smallButton(t('resume'), () => post({ action: 'memory.resume', id: memory.id })),
                    smallButton(t('suppress'), () => post({ action: 'memory.suppress', id: memory.id })),
                    smallButton(t('delete'), () => {
                      if (window.confirm(t('confirmDelete'))) void post({ action: 'memory.delete', id: memory.id })
                    }, S.danger),
                  ]),
                ]),
              ])),
          ])
        } else if (tab === 'candidates') {
          body = candidates.length === 0 ? h('div', { style: S.empty }, t('noCandidates')) : h('div', {
            style: { display: 'flex', flexDirection: 'column', gap: '10px' },
          }, candidates.map(candidate => h('div', { key: candidate.id, style: S.card }, [
            h('div', { style: S.titleLine }, [
              badge('origin', t('origin.auto')),
              badge('kind', kindLabel(candidate.kind)),
              badge('confidence', `${t('confidence')}: ${candidate.confidence}`),
              candidate.action === 'update' ? badge('replace', t('replaces')) : null,
              candidate.title,
            ]),
            h('p', { style: S.bodyText }, candidate.content),
            h('div', { style: S.meta }, `${t('candidateReason')}: ${candidate.reason || '—'}`),
            h('div', { style: S.meta }, `${t('candidateEvidence')}:`,
              (candidate.evidence ?? []).map((item, index) => h('div', { key: index }, `[${item.role} seq=${item.seq}] ${item.quote}`))),
            h('div', { style: { ...S.actions, marginTop: '8px' } }, [
              smallButton(t('accept'), () => post({ action: 'candidate.accept', id: candidate.id }), S.primary),
              smallButton(t('ignore'), () => post({ action: 'candidate.reject', id: candidate.id })),
              smallButton(t('suppressCandidate'), () => post({ action: 'candidate.reject', id: candidate.id, suppress: true })),
            ]),
          ])))
        } else if (tab === 'project') {
          if (!selected) body = h('div', { style: S.empty }, t('noProjects'))
          else {
            const form = projectForm ?? {
              description: selected.description, instructions: selected.instructions, memoryMode: selected.memoryMode,
            }
            body = h('div', { style: { display: 'flex', flexDirection: 'column', gap: '10px' } }, [
              h('div', { style: S.card, key: 'info' }, [
                h('div', { style: S.meta }, `${t('workspacePath')}: ${selected.path || '—'}`),
                h('div', { style: S.meta }, `${t('sessions')}: ${numberOf(selected.sessionCount)}`),
                h('div', { style: S.meta }, `${t('indexTitle')}: ${selected.index ? formatTime(selected.index.indexedAt) : t('indexNotReady')}`),
              ]),
              h('label', { style: S.label }, t('description'), h('textarea', {
                style: S.textarea, value: form.description,
                onChange: event => setForms(prev => ({ ...prev, project: { ...form, description: event.target.value } })),
              })),
              h('label', { style: S.label }, t('instructions'), h('textarea', {
                style: S.textarea, value: form.instructions,
                onChange: event => setForms(prev => ({ ...prev, project: { ...form, instructions: event.target.value } })),
              })),
              h('label', { style: S.label }, t('projectMode'), h('select', {
                style: S.select, value: form.memoryMode,
                onChange: event => setForms(prev => ({ ...prev, project: { ...form, memoryMode: event.target.value } })),
              }, [
                h('option', { key: 'd', value: 'default' }, t('mode.default')),
                h('option', { key: 'p', value: 'project-only' }, t('mode.projectOnly')),
              ])),
              h('p', { style: S.hint }, t('settingsHint')),
              h('div', { style: S.actions }, [
                smallButton(t('save'), saveProjectForm, S.primary, busy !== ''),
                projectForm ? smallButton(t('cancel'), () => setForms(prev => ({ ...prev, project: null }))) : null,
              ]),
            ])
          }
        } else if (tab === 'index') {
          if (!selected) body = h('div', { style: S.empty }, t('noProjects'))
          else {
            const index = selected.index
            const stats = index?.stats
            body = h('div', { style: { display: 'flex', flexDirection: 'column', gap: '10px' } }, [
              h('p', { style: S.hint }, t('indexHint')),
              h('div', { style: S.card }, index ? [
                h('div', { key: 'time', style: S.meta }, `${t('indexAt')}: ${formatTime(index.indexedAt)}`),
                h('div', { key: 'root', style: S.meta }, `${t('indexRoot')}: ${stats?.rootAvailable ? '✓' : '—'}`),
                h('div', { key: 'files', style: S.titleLine }, `${t('indexFiles')}: ${numberOf(stats?.filesIndexed)} · ${t('indexSkipped')}: ${numberOf(stats?.filesSkipped)}`),
                h('div', { key: 'chunks', style: S.meta }, `${t('indexChunks')}: ${numberOf(stats?.chunks)} · ${t('indexBytes')}: ${numberOf(stats?.bytesIndexed)}`),
                stats?.truncated ? h('p', { key: 'trunc', style: S.error }, t('indexTruncated')) : null,
              ] : h('div', { style: S.empty }, t('indexNotReady'))),
              h('div', { style: S.actions }, [
                selected ? smallButton(t('indexRefresh'), () => post({ action: 'index.refresh', workspaceId: selectedId }), S.primary, busy !== '') : null,
              ]),
            ])
          }
        } else if (tab === 'activity') {
          body = activity.length === 0 ? h('div', { style: S.empty }, t('noActivity')) : h('div', {
            style: { display: 'flex', flexDirection: 'column', gap: '8px' },
          }, activity.map(entry => h('div', { key: entry.id, style: S.card }, [
            h('div', { style: S.row }, [
              h('div', { style: { minWidth: 0, flex: '1 1 300px' } }, [
                h('div', { style: S.titleLine }, [
                  badge('type', activityLabel(entry.type)),
                  entry.undone ? badge('undone', t('undone')) : null,
                  entry.title || '',
                ]),
                h('div', { style: S.bodyText }, entry.summary || ''),
                h('div', { style: S.meta }, formatTime(entry.at)),
              ]),
              entry.type === 'auto-saved' && !entry.undone
                ? smallButton(t('undo'), () => post({ action: 'activity.undo', id: entry.id }), S.danger, busy !== '')
                : null,
            ]),
          ])))
        } else if (tab === 'settings') {
          const form = settingsForm ?? settings
          const update = key => event => setForms(prev => ({ ...prev, settings: { ...form, [key]: event.target.type === 'checkbox' ? event.target.checked : event.target.value } }))
          body = h('div', { style: { display: 'flex', flexDirection: 'column', gap: '10px' } }, [
            h('h3', { key: 'title', style: S.title }, t('settingsTitle')),
            h('p', { key: 'hint', style: S.hint }, t('settingsHint')),
            ...settingsControls(form, update, t),
            h('div', { key: 'actions', style: S.actions }, [
              smallButton(t('saveSettings'), saveSettingsForm, S.primary, busy !== ''),
              settingsForm ? smallButton(t('cancel'), () => setForms(prev => ({ ...prev, settings: null }))) : null,
            ]),
            h('div', { key: 'usage', style: S.card }, [
              h('div', { style: S.titleLine }, t('usageTitle')),
              h('div', { style: S.meta }, `${t('usageCalls')}: ${numberOf(data.usage?.extractionCalls)} · ${t('usageInput')}: ${numberOf(data.usage?.inputTokens)} · ${t('usageOutput')}: ${numberOf(data.usage?.outputTokens)} · ${t('usageFailed')}: ${numberOf(data.usage?.failedCalls)}`),
            ]),
          ])
        }

        const tabs = [
          ['memory', t('tab.memory')], ['candidates', `${t('tab.candidates')}${selected?.counts?.pendingCandidates ? ` (${selected.counts.pendingCandidates})` : ''}`],
          ['project', t('tab.project')], ['index', t('tab.index')], ['activity', t('tab.activity')], ['settings', t('tab.settings')],
        ]
        return h('div', { style: S.root }, [
          h('div', { key: 'head', style: S.head }, [
            h('h2', { style: S.title }, t('title')),
            smallButton(busy ? t('refreshing') : t('refresh'), () => load('refresh'), S.button, busy !== ''),
            projects.length > 0 && tab !== 'settings' ? h('select', {
              style: S.select, value: selectedId, 'aria-label': t('selectProject'),
              onChange: event => {
                setWorkspaceId(event.target.value)
                setMessage('')
                // Never carry an in-progress project/memory edit into another project.
                setForms(previous => ({ ...previous, memory: null, project: null }))
              },
            }, projects.map(project => h('option', { key: project.workspaceId, value: project.workspaceId }, project.title))) : null,
          ]),
          h('p', { key: 'subtitle', style: S.hint }, t('subtitle')),
          projects.length > 0 && tab !== 'settings' ? projectHeader : null,
          h('div', { key: 'tabs', style: S.tabs }, tabs.map(([key, label]) => tabButton(key, label))),
          body,
        ])
      }
    }

    return {
      inject: ['slots', 'locale'],
        __test: { filterMemories, scopeForProject, settingsControls },
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, { zh: DICT.zh, en: DICT.en }), 'project-memory: dictionaries')
        const translate = ctx.locale.bind(NS)
        const View = createView(translate)
        const SettingsView = createBundleSettingsView(translate)
        ctx.effect(() => ctx.slots.inject('main', () => ctx.slots.register({
          name: 'main',
          key: PANEL_KEY,
          locale: NS,
        }, View)), 'project-memory: main panel')
        ctx.effect(() => ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
          name: 'sidebar.panellist',
          id: PANEL_KEY,
          order: 22,
          label: () => translate('sidebar.label'),
          locale: NS,
        }, PanelIcon)), 'project-memory: sidebar entry')
        ctx.effect(() => ctx.slots.inject('plugins.bundle.config', () => ctx.slots.register({
          name: 'plugins.bundle.config',
          key: BUNDLE_PACKAGE,
          locale: NS,
          inject: () => ({ translate }),
        }, SettingsView)), 'project-memory: bundle settings')
        ctx.effect(() => ctx.slots.inject('plugins.row.config', () => ctx.slots.register({
          name: 'plugins.row.config',
          key: ROW_CONFIG_KEY,
          locale: NS,
          inject: () => ({ translate }),
        }, SettingsView)), 'project-memory: row settings')
      },
    }
  },
})
