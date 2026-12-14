/**
 * Client half of the opening-injection inspector.
 *
 * Adds one compact control to the Session header utilities that opens a
 * top-anchored card listing what the model received before this Session's first
 * request. The card asks the Host route for the data once per Session and keeps
 * the result in memory; nothing is written to the session log.
 */

window.__ModuleLoader__.load({
  id: '@local/opening-injections',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    const ROUTE = '/dsh-opening-injections/inspect'
    const CONTEXT_ROUTE = '/dsh-opening-injections/context'
    const AGENTS_ROUTE = '/dsh-opening-injections/agent-instructions'
    const NS = 'opening-injections'

    /**
     * Bounded LRU map. A long-lived page may inspect many Sessions; keep only
     * the most recent reports instead of retaining every one forever.
     */
    function createBoundedMap(limit) {
      const map = new Map()
      return {
        get(key) {
          if (!map.has(key)) return undefined
          const value = map.get(key)
          map.delete(key)
          map.set(key, value)
          return value
        },
        set(key, value) {
          map.delete(key)
          map.set(key, value)
          while (map.size > limit) map.delete(map.keys().next().value)
        },
        delete(key) { map.delete(key) },
        clear() { map.clear() },
      }
    }

    const REPORT_LIMIT = 50

    /**
     * A settled opening needs a first request/header. Until that event exists
     * the Session keeps changing: no report may be cached and the UI must show
     * the "no request yet" empty state.
     */
    function hasOpeningBoundary(data) {
      if (!data || typeof data !== 'object') return false
      for (const key of ['hasBoundary', 'hasOpeningBoundary']) {
        if (typeof data[key] === 'boolean') return data[key]
      }
      for (const key of ['boundary', 'openingBoundary']) {
        if (Object.prototype.hasOwnProperty.call(data, key)) {
          const value = data[key]
          if (value === null || value === false || value === '') return false
          if (typeof value === 'number') return Number.isFinite(value)
          return true
        }
      }
      if (data.session && data.session.events === 0) return false
      // The first request/header is what produces the model record.
      return data.model !== undefined && data.model !== null
    }

    /**
     * How each message source is named for the user. Order: zh label, en label,
     * zh purpose, en purpose, producing package.
     */
    const KINDS = {
      'agent-instructions': ['工作区指令', 'Workspace instructions', 'AGENTS.md / CLAUDE.md 指令链，首次请求下发，之后按目录发现追加', 'The AGENTS.md / CLAUDE.md instruction chain, delivered on the first request and extended as deeper directories appear', 'dsh-agent-instructions'],
      'runtime-context': ['运行时上下文', 'Runtime context', '工作目录、沙箱、审批策略等动态事实的命名快照', 'Named snapshot of working directory, sandbox, approval policy and similar runtime facts', 'dsh-agent-loop'],
      'skill-catalog': ['技能目录', 'Skill catalog', '当前可用技能的名称与说明清单', 'Names and descriptions of the skills available to this Session', 'dsh-tool-skill'],
      'skill-invocation': ['技能内容', 'Skill content', '加载某个技能时送入的说明正文', 'Instructions loaded when a specific skill is invoked', 'dsh-skill'],
      'plan-mode': ['计划模式', 'Plan mode', '计划模式的开启状态与约束', 'Plan-mode state and its constraints', 'dsh-plan-mode'],
      'repeat-tool-reminder': ['重复调用提醒', 'Repeat-call reminder', '同一工具被反复调用时的提示', 'A reminder raised when one tool is called repeatedly', 'dsh-repeat-tool-reminder'],
      'time-context': ['时间上下文', 'Time context', '当前日期与时区事实', 'Current date and time-zone facts', 'dsh-time-context'],
      'tmux-context': ['tmux 上下文', 'tmux context', '可用的 tmux 会话信息', 'tmux session information', 'dsh-tmux-context'],
      'tool-goal': ['目标变更', 'Goal change', '目标工具写下的状态通知', 'A goal-state notice written by the goal tools', 'dsh-tool-goal'],
      'goal': ['目标变更', 'Goal change', '目标状态通知', 'A goal-state notice', 'dsh-goal'],
      'tool-jobs': ['后台任务结果', 'Background job result', '后台任务或作业的结算结果', 'A settled background job result', 'dsh-tool-jobs'],
      'schedule': ['定时任务触发', 'Scheduled task', '一条定时任务到点后送入的提示', 'A prompt delivered when a scheduled task fires', 'dsh-schedule'],
      'cordis-host-runner': ['宿主运行反馈', 'Host runner feedback', '插件或宿主代码运行的反馈', 'Feedback from the Host runner or a plugin run', 'dsh-cordis-host-runner'],
      'agent-message': ['子代理来信', 'Subagent message', '子代理发回的消息', 'A message sent back by a subagent', 'dsh-subagent'],
      'subagent-settled': ['子代理完成', 'Subagent settled', '子代理任务结束的通知', 'A notice that a subagent task finished', 'dsh-subagent'],
      'user-question-reply': ['问题回答', 'Question reply', '此前提问得到的结果', 'The outcome of an earlier question', 'dsh-user-questions'],
      'user-approval': ['审批结果', 'Approval outcome', '审批请求被允许或拒绝的结果', 'Whether an approval request was allowed or denied', 'dsh-user-approval'],
      'working-directory': ['目录变更', 'Directory change', '工作目录切换的通知', 'A working-directory switch notice', 'dsh-working-directory'],
      'model-selection': ['模型选择', 'Model selection', '本会话选定模型的通知', 'The model this Session selected', 'dsh-agent'],
      'tool-registry': ['工具注册', 'Tool registry', '工具集合发生变化的事实', 'A change to the tool set', 'dsh-tools'],
      'ptc-mode': ['代码执行模式', 'Code mode', 'PTC 代码执行模式的说明', 'The PTC code-execution mode description', 'dsh-tool-executor-ptc'],
      'session-reference': ['会话引用', 'Session reference', '引用了另一个会话的内容', 'Content referenced from another Session', 'dsh-session-reference'],
      'team-message': ['团队消息', 'Team message', 'Agent Team 的任务消息', 'An Agent Team task message', 'dsh-agent-team'],
      'action-cards': ['交互卡片', 'Action cards', '交互卡片的状态快照', 'A snapshot of interactive action cards', 'dsh-action-cards'],
      'compaction': ['压缩摘要', 'Compaction summary', '上下文压缩产生的摘要', 'The summary produced by context compaction', 'dsh-compaction'],
      'retry': ['重试提示', 'Retry notice', '模型请求重试的说明', 'A notice about a retried model request', 'dsh-api-session-controller'],
      'approval': ['审批提示', 'Approval prompt', '审批请求的说明', 'An approval request description', 'dsh-user-approval'],
    }

    const BASE = {
      zh: {
        open: '上下文洞察',
        openHint: '查看本会话的上下文构成、时间线和逐步骤明细',
        title: '上下文洞察',
        close: '关闭',
        loading: '读取会话日志…',
        empty: '本会话还没有发出请求，暂无上下文数据。',
        retry: '重试',
        failed: '读取失败',
        statSystem: '系统提示词',
        statContext: '运行时上下文',
        statInject: '注入消息',
        statTools: '工具',
        chars: '字符',
        systemTitle: '系统提示词',
        systemNote: '按 system/message 的章节更新累计重建当前生效指令（不含替换/退役通知）；旧日志回退到 request/header.system 或整段 system/message。',
        contextTitle: '运行时上下文快照',
        injectTitle: '注入消息',
        laterTitle: '开局之后的注入',
        laterContext: '上下文快照更新',
        toolsTitle: '工具 schema',
        toolsNote: '模型可见的工具声明，来自本次请求的 request/header。',
        note: '数据来自本机会话日志，不外发。工具条数按声明计。',
        source: '来源',
        purpose: '作用',
        files: '指令文件',
        truncated: '已截断',
        inherited: '继承自父会话',
        model: '模型',
        cwd: '目录',
        preset: '预设',
        tokens: 'Token 估算',
        turnStep: '轮/步',
        eventCount: '事件',
        systemMissing: '本会话日志中还没有可用的系统提示词（需要 system/message，或旧日志的 request/header.system）。',
        none: '这一项为空。',
        showMore: '展开全文',
        showLess: '收起',
        copy: '复制',
        copied: '已复制',
        copyFailed: '复制失败',
        editAgents: '用默认应用打开 AGENTS.md',
        openedAgents: '已用默认应用打开',
        openFailed: '打开失败',
        editorTitle: '全局指令文件',
        save: '保存',
        saved: '已保存',
        cancel: '返回',
        reload: '重新读取',
        loadingFile: '读取文件中…',
        emptyFile: '文件还不存在，保存后会创建。',
        saveFailed: '保存失败',
        editorNote: '保存后，新建会话的首个请求会带上新内容；已经开场的会话不重读。',
        editorUnsaved: '有未保存的修改',
        tabOverview: '概览',
        tabTimeline: '时间线',
        tabDetail: '明细',
        ctxOverviewStats: '上下文概览',
        ctxLoading: '分析上下文…',
        ctxFailed: '上下文分析失败',
        ctxEmpty: '还没有可分析的请求。',
        ctxRefresh: '刷新',
        ctxLive: '会话进行中，数据可能不完整。',
        ctxPrompt: '当前上下文',
        ctxWindow: '窗口上限',
        ctxCache: '缓存命中',
        ctxCompactions: '压缩',
        ctxSteps: '步骤',
        ctxActual: '实际',
        ctxEstimated: '估算',
        ctxTokens: 'token',
        ctxWindowShare: '窗口占比',
        ctxCacheRead: '缓存读',
        ctxAttempts: '尝试',
        ctxSelectStep: '选择步骤',
        ctxNoSteps: '没有可显示的步骤。',
        ctxTruncatedSteps: '仅显示最近 {n} 步',
        ctxTruncatedItems: '条目已截断',
        ctxDetailLoading: '读取步骤明细…',
        ctxDetailFailed: '步骤明细读取失败',
        ctxTimelineNote: '柱高按上下文窗口或本会话最大值归一；点击柱子查看该步骤明细。',
        ctxLegend: '分类',
        ctxCategorySystem: '系统提示词',
        ctxCategoryInstructions: '指令',
        ctxCategoryRuntime: '运行时上下文',
        ctxCategorySkills: '技能',
        ctxCategoryTools: '工具 schema',
        ctxCategoryHistory: '历史消息',
        ctxCategoryToolResults: '工具结果',
        ctxCategoryInjections: '注入',
        ctxCategoryCompaction: '压缩摘要',
        ctxCategoryAttachments: '附件',
        ctxCategoryUnattributed: '未归因',
        ctxNoUsage: '该步骤缺少 provider usage，以下为估算。',
      },
      en: {
        open: 'Context insights',
        openHint: 'Inspect this Session\'s context composition, timeline and per-step detail',
        title: 'Context insights',
        close: 'Close',
        loading: 'Reading the Session log…',
        empty: 'This Session has not sent a request yet, so there is no context to show.',
        retry: 'Retry',
        failed: 'Read failed',
        statSystem: 'System prompt',
        statContext: 'Runtime context',
        statInject: 'Injections',
        statTools: 'Tools',
        chars: 'chars',
        systemTitle: 'System prompt',
        systemNote: 'Rebuilt from cumulative system/message section updates (replacement and retirement notices excluded); legacy logs fall back to request/header.system or a whole-prompt message.',
        contextTitle: 'Runtime context snapshot',
        injectTitle: 'Injected messages',
        laterTitle: 'Injections after the opening',
        laterContext: 'Context snapshot updates',
        toolsTitle: 'Tool schemas',
        toolsNote: 'Model-visible tool declarations from this request\'s request/header.',
        note: 'Read from the local Session log; nothing leaves this machine. Tool counts are declarations, not calls.',
        source: 'Source',
        purpose: 'Purpose',
        files: 'Instruction files',
        truncated: 'truncated',
        inherited: 'inherited from parent',
        model: 'Model',
        cwd: 'Directory',
        preset: 'Preset',
        tokens: 'token estimate',
        turnStep: 'turn/step',
        eventCount: 'events',
        systemMissing: 'No usable system prompt in this Session log yet (system/message, or request/header.system in legacy logs).',
        none: 'Nothing here.',
        showMore: 'Show full text',
        showLess: 'Collapse',
        copy: 'Copy',
        copied: 'Copied',
        copyFailed: 'Copy failed',
        editAgents: 'Open AGENTS.md in default app',
        openedAgents: 'Opened with the default app',
        openFailed: 'Open failed',
        editorTitle: 'Global instruction file',
        save: 'Save',
        saved: 'Saved',
        cancel: 'Back',
        reload: 'Reload',
        loadingFile: 'Reading the file…',
        emptyFile: 'The file does not exist yet; saving creates it.',
        saveFailed: 'Save failed',
        editorNote: 'After saving, the next new Session receives the new text; Sessions already under way do not reload it.',
        editorUnsaved: 'Unsaved changes',
        tabOverview: 'Overview',
        tabTimeline: 'Timeline',
        tabDetail: 'Detail',
        ctxOverviewStats: 'Context overview',
        ctxLoading: 'Analysing context…',
        ctxFailed: 'Context analysis failed',
        ctxEmpty: 'No request available for analysis yet.',
        ctxRefresh: 'Refresh',
        ctxLive: 'Session is running; values may be incomplete.',
        ctxPrompt: 'Current context',
        ctxWindow: 'Window limit',
        ctxCache: 'Cache hit',
        ctxCompactions: 'Compactions',
        ctxSteps: 'Steps',
        ctxActual: 'actual',
        ctxEstimated: 'estimated',
        ctxTokens: 'tokens',
        ctxWindowShare: 'window',
        ctxCacheRead: 'cache read',
        ctxAttempts: 'attempts',
        ctxSelectStep: 'Select a step',
        ctxNoSteps: 'No steps to show.',
        ctxTruncatedSteps: 'Showing the latest {n} steps',
        ctxTruncatedItems: 'Items truncated',
        ctxDetailLoading: 'Reading step detail…',
        ctxDetailFailed: 'Step detail failed',
        ctxTimelineNote: 'Bar height is normalised to the context window or this Session\'s maximum; click a bar for that step.',
        ctxLegend: 'Categories',
        ctxCategorySystem: 'System prompt',
        ctxCategoryInstructions: 'Instructions',
        ctxCategoryRuntime: 'Runtime context',
        ctxCategorySkills: 'Skills',
        ctxCategoryTools: 'Tool schemas',
        ctxCategoryHistory: 'History',
        ctxCategoryToolResults: 'Tool results',
        ctxCategoryInjections: 'Injections',
        ctxCategoryCompaction: 'Compaction summaries',
        ctxCategoryAttachments: 'Attachments',
        ctxCategoryUnattributed: 'Unattributed',
        ctxNoUsage: 'This step has no provider usage; values below are estimates.',
      },
    }

    const DICT = { zh: { ...BASE.zh }, en: { ...BASE.en } }
    for (const [kind, text] of Object.entries(KINDS)) {
      DICT.zh[`k_${kind}`] = text[0]
      DICT.en[`k_${kind}`] = text[1]
      DICT.zh[`p_${kind}`] = text[2]
      DICT.en[`p_${kind}`] = text[3]
      DICT.zh[`s_${kind}`] = text[4]
      DICT.en[`s_${kind}`] = text[4]
    }

    /** Resolve one label, falling back to the raw kind when it is unknown. */
    function kindText(t, kind, prefix) {
      const key = `${prefix}_${kind}`
      const value = t(key)
      return value === key ? null : value
    }

    function localeOf(ctx) {
      try {
        const snapshot = ctx.locale.getLocale()
        const id = String((snapshot && snapshot.id) || '')
        return id.startsWith('zh') ? 'zh' : 'en'
      } catch {
        return 'zh'
      }
    }

    const S = {
      chip: {
        display: 'inline-flex',
        alignItems: 'center',
        gap: '6px',
        height: '26px',
        padding: '0 10px',
        border: '1px solid var(--dsw-alias-border-l1)',
        borderRadius: '7px',
        background: 'transparent',
        color: 'var(--dsw-alias-label-secondary)',
        fontSize: '12px',
        fontFamily: 'inherit',
        cursor: 'pointer',
        whiteSpace: 'nowrap',
      },
      dot: {
        width: '7px',
        height: '7px',
        borderRadius: '50%',
        background: 'var(--dsw-alias-brand-primary)',
        flex: 'none',
      },
      backdrop: {
        position: 'fixed',
        inset: '0',
        display: 'flex',
        justifyContent: 'center',
        alignItems: 'stretch',
        padding: '14px',
        background: 'var(--dsw-alias-bg-mask-1)',
        backdropFilter: 'var(--dsw-mask-blur)',
        pointerEvents: 'auto',
      },
      panel: {
        width: '100%',
        maxWidth: '1320px',
        height: '100%',
        display: 'flex',
        flexDirection: 'column',
        background: 'var(--dsw-alias-bg-layer-2)',
        color: 'var(--dsw-alias-label-primary)',
        borderRadius: 'var(--dsw-radius-md)',
        boxShadow: 'var(--dsw-elevation-prominent)',
        overflow: 'hidden',
        fontFamily: 'inherit',
      },
      head: {
        display: 'flex',
        alignItems: 'center',
        gap: '10px',
        padding: '12px 14px',
        borderBottom: '1px solid var(--dsw-alias-border-l1)',
        flex: 'none',
      },
      headTitle: { fontSize: '14px', fontWeight: '600' },
      headMeta: { fontSize: '12px', color: 'var(--dsw-alias-label-secondary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', flex: '1' },
      close: {
        border: '1px solid var(--dsw-alias-border-l1)',
        background: 'transparent',
        color: 'var(--dsw-alias-label-secondary)',
        borderRadius: '6px',
        height: '26px',
        padding: '0 10px',
        fontSize: '12px',
        fontFamily: 'inherit',
        cursor: 'pointer',
        flex: 'none',
      },
      body: { padding: '12px 14px 16px', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '14px', flex: '1 1 auto', minHeight: '0' },
      statsRow: { display: 'flex', gap: '8px', flexWrap: 'wrap' },
      stat: {
        flex: '1 1 0',
        minWidth: '120px',
        padding: '8px 10px',
        borderRadius: '8px',
        background: 'var(--dsw-alias-bg-module-platform)',
        border: '1px solid var(--dsw-alias-border-l1)',
      },
      statLabel: { fontSize: '11px', color: 'var(--dsw-alias-label-secondary)', marginBottom: '3px' },
      statValue: { fontSize: '15px', fontWeight: '600', lineHeight: '1.2' },
      bar: { display: 'flex', height: '8px', borderRadius: '4px', overflow: 'hidden', border: '1px solid var(--dsw-alias-border-l1)' },
      seg: { height: '100%' },
      section: { display: 'flex', flexDirection: 'column', gap: '8px' },
      sectionHead: {
        display: 'flex',
        alignItems: 'center',
        gap: '8px',
        cursor: 'pointer',
        userSelect: 'none',
        padding: '2px 0',
      },
      sectionTitle: { fontSize: '13px', fontWeight: '600' },
      sectionMeta: { fontSize: '11px', color: 'var(--dsw-alias-label-secondary)' },
      note: { fontSize: '11px', color: 'var(--dsw-alias-label-secondary)', lineHeight: '1.6' },
      pre: {
        margin: '0',
        padding: '10px 12px',
        borderRadius: '8px',
        background: 'var(--dsw-alias-bg-module-platform)',
        border: '1px solid var(--dsw-alias-border-l1)',
        fontSize: '12px',
        lineHeight: '1.6',
        whiteSpace: 'pre-wrap',
        wordBreak: 'break-word',
        maxHeight: '260px',
        overflowY: 'auto',
        fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
      },
      card: {
        borderRadius: '8px',
        border: '1px solid var(--dsw-alias-border-l1)',
        background: 'var(--dsw-alias-bg-module-platform)',
        padding: '10px 12px',
        display: 'flex',
        flexDirection: 'column',
        gap: '8px',
      },
      cardHead: { display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' },
      badge: {
        fontSize: '11px',
        padding: '2px 8px',
        borderRadius: '999px',
        border: '1px solid var(--dsw-alias-border-l1)',
        color: 'var(--dsw-alias-label-primary)',
        background: 'var(--dsw-alias-bg-layer-2)',
        whiteSpace: 'nowrap',
      },
      badgeMuted: {
        fontSize: '11px',
        padding: '2px 8px',
        borderRadius: '999px',
        border: '1px solid var(--dsw-alias-border-l1)',
        color: 'var(--dsw-alias-label-secondary)',
        whiteSpace: 'nowrap',
      },
      small: { fontSize: '11px', color: 'var(--dsw-alias-label-secondary)' },
      toggle: {
        alignSelf: 'flex-start',
        border: 'none',
        background: 'transparent',
        color: 'var(--dsw-alias-label-secondary)',
        fontSize: '11px',
        fontFamily: 'inherit',
        cursor: 'pointer',
        padding: '0',
      },
      chips: { display: 'flex', flexWrap: 'wrap', gap: '6px' },
      empty: { fontSize: '12px', color: 'var(--dsw-alias-label-secondary)', padding: '16px 0' },
      error: { fontSize: '12px', color: 'var(--dsw-alias-state-error-primary)', lineHeight: '1.6' },
      textWrap: { position: 'relative', display: 'flex', flexDirection: 'column', gap: '4px' },
      copyBtn: {
        position: 'absolute',
        top: '6px',
        right: '6px',
        height: '22px',
        padding: '0 8px',
        border: '1px solid var(--dsw-alias-border-l2)',
        borderRadius: '6px',
        background: 'var(--dsw-alias-bg-overlay)',
        color: 'var(--dsw-alias-label-secondary)',
        fontSize: '11px',
        fontFamily: 'inherit',
        cursor: 'pointer',
      },
      editorWrap: { display: 'flex', flexDirection: 'column', gap: '10px', flex: '1 1 auto', minHeight: '0' },
      editorArea: {
        width: '100%',
        flex: '1 1 auto',
        minHeight: '320px',
        resize: 'none',
        padding: '12px',
        borderRadius: '8px',
        border: '1px solid var(--dsw-alias-border-l2)',
        background: 'var(--dsw-alias-bg-module-platform)',
        color: 'var(--dsw-alias-label-primary)',
        fontSize: '12.5px',
        lineHeight: '1.6',
        fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
        outline: 'none',
        boxSizing: 'border-box',
      },
      editorRow: { display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' },
      primaryBtn: {
        height: '28px',
        padding: '0 12px',
        borderRadius: '7px',
        border: '1px solid var(--dsw-alias-brand-primary)',
        background: 'transparent',
        color: 'var(--dsw-alias-brand-primary)',
        fontSize: '12px',
        fontFamily: 'inherit',
        cursor: 'pointer',
      },
      tabs: {
        display: 'flex',
        gap: '2px',
        padding: '0 14px',
        borderBottom: '1px solid var(--dsw-alias-border-l1)',
        flex: 'none',
      },
      tab: {
        border: 'none',
        borderBottom: '2px solid transparent',
        background: 'transparent',
        color: 'var(--dsw-alias-label-secondary)',
        padding: '10px 12px 8px',
        fontSize: '12px',
        fontFamily: 'inherit',
        cursor: 'pointer',
      },
      tabActive: {
        border: 'none',
        borderBottom: '2px solid var(--dsw-alias-brand-primary)',
        background: 'transparent',
        color: 'var(--dsw-alias-label-primary)',
        padding: '10px 12px 8px',
        fontSize: '12px',
        fontWeight: '600',
        fontFamily: 'inherit',
        cursor: 'pointer',
      },
      chartWrap: {
        overflowX: 'auto',
        padding: '6px 2px 2px',
        border: '1px solid var(--dsw-alias-border-l1)',
        borderRadius: '8px',
        background: 'var(--dsw-alias-bg-module-platform)',
      },
      chart: {
        display: 'flex',
        alignItems: 'flex-end',
        gap: '2px',
        height: '170px',
        minWidth: '100%',
        padding: '8px 8px 0',
        boxSizing: 'border-box',
      },
      chartBar: {
        position: 'relative',
        width: '10px',
        minWidth: '10px',
        height: '100%',
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'flex-end',
        border: 'none',
        padding: '0',
        background: 'transparent',
        cursor: 'pointer',
      },
      chartSeg: { width: '100%' },
      chartMark: {
        position: 'absolute',
        top: '-2px',
        left: '50%',
        width: '4px',
        height: '4px',
        marginLeft: '-2px',
        borderRadius: '50%',
        background: 'var(--dsw-alias-state-warn-primary)',
      },
      legend: { display: 'flex', flexWrap: 'wrap', gap: '8px 14px', padding: '4px 0' },
      legendItem: { display: 'flex', alignItems: 'center', gap: '5px', fontSize: '11px', color: 'var(--dsw-alias-label-secondary)' },
      legendSwatch: { width: '9px', height: '9px', borderRadius: '2px', flex: 'none' },
      detailHead: {
        display: 'flex',
        alignItems: 'center',
        gap: '8px',
        flexWrap: 'wrap',
        padding: '8px 10px',
        borderRadius: '8px',
        border: '1px solid var(--dsw-alias-border-l1)',
        background: 'var(--dsw-alias-bg-module-platform)',
      },
      select: {
        height: '28px',
        padding: '0 8px',
        borderRadius: '6px',
        border: '1px solid var(--dsw-alias-border-l2)',
        background: 'var(--dsw-alias-bg-layer-2)',
        color: 'var(--dsw-alias-label-primary)',
        fontSize: '12px',
        fontFamily: 'inherit',
      },
      item: {
        display: 'flex',
        flexDirection: 'column',
        gap: '2px',
        padding: '6px 8px',
        borderBottom: '1px solid var(--dsw-alias-border-l1)',
      },
      itemHead: { display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' },
      itemLabel: { fontSize: '12px', fontWeight: '500', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: '60%' },
      itemMeta: { fontSize: '11px', color: 'var(--dsw-alias-label-secondary)' },
      itemPreview: { fontSize: '11px', color: 'var(--dsw-alias-label-secondary)', lineHeight: '1.5', whiteSpace: 'pre-wrap', wordBreak: 'break-word' },
    }

    function formatTime(time) {
      if (!Number.isFinite(time) || time <= 0) return ''
      const date = new Date(time)
      const pad = value => String(value).padStart(2, '0')
      return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
    }

    function formatChars(n) {
      if (!Number.isFinite(n)) return '0'
      if (n < 1000) return String(n)
      if (n < 100000) return `${(n / 1000).toFixed(1)}k`
      return `${Math.round(n / 1000)}k`
    }

    /**
     * Put one text on the clipboard.
     * @param text - text to copy.
     * @returns completion; rejects when the browser refuses.
     */
    async function copyText(text) {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText(text)
        return
      }
      throw new Error('clipboard unavailable')
    }

    /** One collapsible section with a clickable header. */
    function Section(props) {
      const [open, setOpen] = React.useState(props.defaultOpen !== false)
      return h('div', { style: S.section }, [
        h('div', {
          key: 'head',
          style: S.sectionHead,
          role: 'button',
          tabIndex: 0,
          'aria-expanded': open,
          onClick: () => setOpen(!open),
          onKeyDown: (event) => {
            if (event.key === 'Enter' || event.key === ' ') {
              event.preventDefault()
              setOpen(!open)
            }
          },
        }, [
          h('span', { key: 'arrow', style: { ...S.sectionMeta, width: '12px' } }, open ? '▾' : '▸'),
          h('span', { key: 'title', style: S.sectionTitle }, props.title),
          props.meta ? h('span', { key: 'meta', style: S.sectionMeta }, props.meta) : null,
        ]),
        open ? h('div', { key: 'body', style: { display: 'flex', flexDirection: 'column', gap: '8px' } }, props.children) : null,
      ])
    }

    /** One long text body with a copy control and an optional expand control. */
    function LongText(props) {
      const [full, setFull] = React.useState(false)
      const [copyState, setCopyState] = React.useState('idle')
      const timer = React.useRef(null)
      React.useEffect(() => () => {
        if (timer.current !== null) clearTimeout(timer.current)
      }, [])
      const limit = props.limit || 260
      const copy = () => {
        copyText(props.text)
          .then(() => setCopyState('done'))
          .catch(() => setCopyState('failed'))
          .finally(() => {
            if (timer.current !== null) clearTimeout(timer.current)
            timer.current = setTimeout(() => setCopyState('idle'), 1600)
          })
      }
      return h('div', { style: S.textWrap }, [
        h('button', {
          key: 'copy',
          type: 'button',
          style: S.copyBtn,
          onClick: copy,
          title: props.t('copy'),
          'aria-label': props.t('copy'),
        }, copyState === 'done' ? props.t('copied') : copyState === 'failed' ? props.t('copyFailed') : props.t('copy')),
        h('pre', {
          key: 'text',
          style: full
            ? { ...S.pre, paddingRight: '78px' }
            : { ...S.pre, maxHeight: typeof limit === 'number' ? `${limit}px` : limit, paddingRight: '78px' },
        }, props.text),
        props.text.length > 400
          ? h('button', { key: 'toggle', type: 'button', style: S.toggle, onClick: () => setFull(!full) },
            full ? props.t('showLess') : props.t('showMore'))
          : null,
      ])
    }

    /** Injection card: source badge, purpose, position, body, instruction files. */
    function InjectionCard(props) {
      const { t, item } = props
      const label = kindText(t, item.kind, 'k') || item.kind
      const purpose = kindText(t, item.kind, 'p')
      const source = kindText(t, item.kind, 's')
      return h('div', { style: S.card }, [
        h('div', { key: 'head', style: S.cardHead }, [
          h('span', { key: 'label', style: S.badge }, label),
          source ? h('span', { key: 'source', style: S.badgeMuted }, source) : null,
          h('span', { key: 'pos', style: S.small }, `#${item.seq}`),
          item.turn ? h('span', { key: 'turn', style: S.small }, `${t('turnStep')} ${item.turn}/${item.step || 0}`) : null,
          item.time ? h('span', { key: 'time', style: S.small }, formatTime(item.time)) : null,
          item.inherited ? h('span', { key: 'inh', style: S.badgeMuted }, t('inherited')) : null,
          item.truncated ? h('span', { key: 'trunc', style: S.badgeMuted }, t('truncated')) : null,
        ]),
        purpose ? h('div', { key: 'purpose', style: S.small }, purpose) : null,
        item.detail && Array.isArray(item.detail.files) && item.detail.files.length > 0
          ? h('div', { key: 'files', style: S.chips },
            item.detail.files.map((file, index) => h('span', {
              key: `f${index}`,
              style: S.badgeMuted,
              title: `${file.action} ${file.scope}`,
            }, `${file.path}`)))
          : null,
        h(LongText, { key: 'body', text: item.text, t, limit: 200 }),
      ])
    }

    /** One runtime-context contribution. */
    function ContextCard(props) {
      const { t, item } = props
      return h('div', { style: S.card }, [
        h('div', { key: 'head', style: S.cardHead }, [
          h('span', { key: 'name', style: S.badge }, item.name || 'context'),
          h('span', { key: 'chars', style: S.small }, `${formatChars(item.text.length)} ${t('chars')}`),
        ]),
        h(LongText, { key: 'body', text: item.text, t, limit: 180 }),
      ])
    }

    /**
     * Ask the Host route for the absolute AGENTS.md path, then let DSH's own
     * session controller open it with the system default application. Nothing
     * is written from the overlay editor any more.
     */
    async function openAgentsWithDefaultApp(ctx, t) {
      const response = await fetch(AGENTS_ROUTE, { cache: 'no-store' })
      const body = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error((body && body.error) || response.statusText)
      if (typeof body.path !== 'string' || body.path === '') throw new Error('AGENTS.md path is unavailable')
      const controller = new AbortController()
      const result = await ctx.remote.desktopFiles.open({ path: body.path }, controller.signal)
      if (!result || result.ok !== true) throw new Error('The system opener rejected the path')
      return body.path
    }

    function Stat(props) {
      return h('div', { style: S.stat }, [
        h('div', { key: 'label', style: S.statLabel }, props.label),
        h('div', { key: 'value', style: S.statValue }, props.value),
        props.meta ? h('div', { key: 'meta', style: S.statLabel }, props.meta) : null,
      ])
    }

    function formatTokens(n) {
      if (!Number.isFinite(n)) return '—'
      if (n < 1000) return String(n)
      if (n < 1000000) return `${(n / 1000).toFixed(1)}k`
      return `${(n / 1000000).toFixed(2)}m`
    }

    function formatPercent(value) {
      if (!Number.isFinite(value)) return '—'
      return `${Math.round(value * 100)}%`
    }

    /** Theme-token colours for the stacked timeline. */
    const CATEGORY_COLORS = {
      system: 'var(--dsw-alias-chart-system, var(--dsw-alias-brand-primary))',
      instructions: 'var(--dsw-alias-chart-messages, var(--dsw-alias-label-secondary))',
      runtime: 'var(--dsw-alias-state-success-primary, var(--dsw-alias-brand-primary))',
      skills: 'var(--dsw-alias-state-warn-primary, var(--dsw-alias-brand-primary))',
      tools: 'var(--dsw-alias-chart-tools, var(--dsw-alias-brand-primary))',
      history: 'var(--dsw-alias-chart-messages, var(--dsw-alias-label-secondary))',
      toolResults: 'var(--dsw-alias-state-success-primary, var(--dsw-alias-brand-primary))',
      injections: 'var(--dsw-alias-state-warn-primary, var(--dsw-alias-brand-primary))',
      compaction: 'var(--dsw-alias-state-error-primary, var(--dsw-alias-brand-primary))',
      attachments: 'var(--dsw-alias-label-secondary, var(--dsw-alias-brand-primary))',
      unattributed: 'var(--dsw-alias-label-secondary, var(--dsw-alias-brand-primary))',
    }

    const CATEGORY_LABELS = {
      system: 'ctxCategorySystem',
      instructions: 'ctxCategoryInstructions',
      runtime: 'ctxCategoryRuntime',
      skills: 'ctxCategorySkills',
      tools: 'ctxCategoryTools',
      history: 'ctxCategoryHistory',
      toolResults: 'ctxCategoryToolResults',
      injections: 'ctxCategoryInjections',
      compaction: 'ctxCategoryCompaction',
      attachments: 'ctxCategoryAttachments',
      unattributed: 'ctxCategoryUnattributed',
    }

    function categoryLabel(t, key) {
      return t(CATEGORY_LABELS[key] || 'ctxCategoryUnattributed')
    }

    function Tabs(props) {
      const items = [
        ['overview', 'tabOverview'],
        ['timeline', 'tabTimeline'],
        ['detail', 'tabDetail'],
      ]
      return h('div', { style: S.tabs, role: 'tablist', 'aria-label': props.t('title') }, items.map(([key, label]) => h('button', {
        key,
        type: 'button',
        role: 'tab',
        'aria-selected': props.tab === key,
        style: props.tab === key ? S.tabActive : S.tab,
        onClick: () => props.onChange(key),
      }, props.t(label))))
    }

    function ContextStats(props) {
      const { t, data } = props
      const steps = data.steps || []
      const last = steps[steps.length - 1]
      const prompt = last ? last.promptTokens : undefined
      const window = data.window && data.window.contextWindow
      const totals = data.totals || {}
      return h('div', { style: S.statsRow }, [
        h(Stat, {
          key: 'prompt',
          label: t('ctxPrompt'),
          value: prompt === null || prompt === undefined ? '—' : formatTokens(prompt),
          meta: last && last.estimated ? t('ctxEstimated') : t('ctxActual'),
        }),
        h(Stat, {
          key: 'window',
          label: t('ctxWindow'),
          value: Number.isFinite(window) ? formatTokens(window) : '—',
          meta: prompt !== null && prompt !== undefined && Number.isFinite(window) && window > 0
            ? `${formatPercent(prompt / window)} ${t('ctxWindowShare')}`
            : undefined,
        }),
        h(Stat, {
          key: 'cache',
          label: t('ctxCache'),
          value: formatPercent(totals.cacheReadRate),
          meta: t('ctxCacheRead'),
        }),
        h(Stat, {
          key: 'steps',
          label: t('ctxSteps'),
          value: String(totals.steps ?? steps.length),
          meta: `${totals.compactions || 0} ${t('ctxCompactions')}`,
        }),
      ])
    }

    function Timeline(props) {
      const { t, data, selected, onSelect } = props
      const steps = data.steps || []
      if (steps.length === 0) return h('div', { style: S.empty }, t('ctxEmpty'))
      const windowSize = data.window && data.window.contextWindow
      const maximum = Number.isFinite(windowSize) && windowSize > 0
        ? windowSize
        : Math.max(1, ...steps.map(step => step.promptTokens || 0))
      const present = Object.keys(CATEGORY_COLORS).filter(key => steps.some(step => (step.categories || {})[key] > 0))
      const bars = steps.map(step => {
        const total = step.promptTokens || Object.values(step.categories || {}).reduce((sum, value) => sum + value, 0)
        const height = total > 0 ? Math.max(2, Math.min(100, (total / maximum) * 100)) : 2
        const title = `${t('turnStep')} ${step.turn}/${step.step} · ${formatTokens(total)} ${t('ctxTokens')}${step.estimated ? ` · ${t('ctxEstimated')}` : ''}`
        const segments = present.filter(key => (step.categories || {})[key] > 0)
        return h('button', {
          key: step.seq,
          type: 'button',
          style: {
            ...S.chartBar,
            outline: selected === step.seq ? '1px solid var(--dsw-alias-brand-primary)' : 'none',
          },
          title,
          'aria-label': title,
          onClick: () => onSelect(step.seq),
        }, [
          (step.markers || []).length > 0
            ? h('span', { key: 'mark', style: S.chartMark, title: (step.markers || []).join(', ') })
            : null,
          h('span', {
            key: 'stack',
            style: { display: 'flex', flexDirection: 'column', justifyContent: 'flex-end', height: `${height}%` },
          }, segments.map(key => h('span', {
            key,
            style: {
              ...S.chartSeg,
              height: `${(step.categories[key] / total) * 100}%`,
              background: CATEGORY_COLORS[key],
            },
          }))),
        ])
      })
      return h('div', { style: { display: 'flex', flexDirection: 'column', gap: '8px' } }, [
        h('div', { key: 'note', style: S.note }, t('ctxTimelineNote')),
        h('div', { key: 'chart', style: S.chartWrap }, h('div', { style: S.chart }, bars)),
        h('div', { key: 'legend', style: S.legend }, present.map(key => h('span', { key, style: S.legendItem }, [
          h('span', { style: { ...S.legendSwatch, background: CATEGORY_COLORS[key] } }),
          categoryLabel(t, key),
        ]))),
        data.totals && data.totals.truncatedSteps > 0
          ? h('div', { key: 'trunc', style: S.note }, t('ctxTruncatedSteps', { n: data.totals.truncatedSteps }))
          : null,
      ])
    }

    function StepDetail(props) {
      const { t, data, steps, selected, onSelect, loading, error, onRetry } = props
      const head = h('div', { style: S.detailHead }, [
        h('span', { key: 'label', style: S.itemMeta }, t('ctxSelectStep')),
        h('select', {
          key: 'select',
          style: S.select,
          value: selected === null ? '' : String(selected),
          onChange: event => onSelect(Number(event.target.value)),
        }, steps.map(step => h('option', { key: step.seq, value: step.seq },
          `${step.turn}/${step.step} · ${formatTokens(step.promptTokens ?? 0)} ${t('ctxTokens')}`))),
        data && data.step && data.step.estimated
          ? h('span', { key: 'est', style: S.badgeMuted }, t('ctxEstimated'))
          : null,
        data && data.step
          ? h('span', { key: 'model', style: S.itemMeta }, `${data.step.model.provider || ''}${data.step.model.model ? `:${data.step.model.model}` : ''}`)
          : null,
      ])
      if (loading) return h('div', { style: { display: 'flex', flexDirection: 'column', gap: '10px' } }, [head, h('div', { key: 'loading', style: S.empty }, t('ctxDetailLoading'))])
      if (error) {
        return h('div', { style: { display: 'flex', flexDirection: 'column', gap: '10px' } }, [
          head,
          h('div', { key: 'error', style: S.error }, `${t('ctxDetailFailed')}: ${error}`),
          h('button', { key: 'retry', type: 'button', style: S.close, onClick: onRetry }, t('retry')),
        ])
      }
      if (!data) return h('div', { style: { display: 'flex', flexDirection: 'column', gap: '10px' } }, [head, h('div', { key: 'empty', style: S.empty }, t('ctxNoSteps'))])
      const categories = data.categories || []
      return h('div', { style: { display: 'flex', flexDirection: 'column', gap: '10px' } }, [
        head,
        data.step && data.step.estimated ? h('div', { key: 'note', style: S.note }, t('ctxNoUsage')) : null,
        data.truncated && data.truncated.items ? h('div', { key: 'trunc', style: S.note }, t('ctxTruncatedItems')) : null,
        ...categories.map(category => h(Section, {
          key: category.key,
          title: categoryLabel(t, category.key),
          meta: `${formatTokens(category.tokens)} ${t('ctxTokens')}`,
          defaultOpen: category.key === 'system' || category.key === 'tools',
        }, category.items.length === 0
          ? [h('div', { key: 'none', style: S.note }, t('none'))]
          : category.items.map((item, index) => h('div', { key: `i${index}`, style: S.item }, [
            h('div', { key: 'head', style: S.itemHead }, [
              h('span', { key: 'label', style: S.itemLabel, title: item.label },
                item.label === 'system' ? t('ctxCategorySystem') : item.label || categoryLabel(t, category.key)),
              item.source ? h('span', { key: 'src', style: S.badgeMuted }, item.source) : null,
              h('span', { key: 'chars', style: S.itemMeta }, `${formatChars(item.chars)} ${t('chars')}`),
              h('span', { key: 'tokens', style: S.itemMeta }, `${formatTokens(item.tokens)} ${t('ctxTokens')}`),
              item.meta && item.meta.turn
                ? h('span', { key: 'pos', style: S.itemMeta }, `#${item.meta.seq ?? ''} ${item.meta.turn}/${item.meta.step ?? 0}`)
                : null,
            ]),
            item.preview ? h('div', { key: 'preview', style: S.itemPreview }, item.preview) : null,
          ])))),
      ])
    }

    function Report(props) {
      const { t, data, context } = props
      const totals = data.totals || {}
      const segments = [
        { value: totals.systemChars || 0, color: 'var(--dsw-alias-chart-system)' },
        { value: totals.contextChars || 0, color: 'var(--dsw-alias-state-success-primary)' },
        { value: totals.injectionChars || 0, color: 'var(--dsw-alias-chart-messages)' },
        { value: totals.toolChars || 0, color: 'var(--dsw-alias-chart-tools)' },
      ]
      const total = segments.reduce((sum, seg) => sum + seg.value, 0)

      const metaParts = []
      const session = data.session || {}
      if (session.title) metaParts.push(session.title)
      if (session.cwd) metaParts.push(session.cwd)
      if (data.model && data.model.provider) metaParts.push(`${data.model.provider}${data.model.model ? `:${data.model.model}` : ''}`)
      if (session.events) metaParts.push(`${session.events} ${t('eventCount')}`)

      return h('div', { style: S.body }, [
        context && context.steps && context.steps.length > 0
          ? h('div', { key: 'ctx', style: { display: 'flex', flexDirection: 'column', gap: '6px' } }, [
            h('div', { key: 'title', style: S.sectionTitle }, t('ctxOverviewStats')),
            h(ContextStats, { key: 'stats', t, data: context }),
          ])
          : null,
        h('div', { key: 'stats', style: S.statsRow }, [
          h(Stat, { key: 'sys', label: t('statSystem'), value: formatChars(totals.systemChars), meta: t('chars') }),
          h(Stat, { key: 'ctx', label: t('statContext'), value: String((data.runtimeContext || []).length), meta: `${formatChars(totals.contextChars)} ${t('chars')}` }),
          h(Stat, { key: 'inj', label: t('statInject'), value: String(totals.injections || 0), meta: `${formatChars(totals.injectionChars)} ${t('chars')}` }),
          h(Stat, { key: 'tools', label: t('statTools'), value: String(totals.tools || 0), meta: `${formatChars(totals.toolChars)} ${t('chars')}` }),
        ]),
        metaParts.length > 0
          ? h('div', { key: 'meta', style: S.small }, metaParts.join(' · '))
          : null,
        total > 0
          ? h('div', { key: 'bar', style: S.bar }, segments
            .filter(seg => seg.value > 0)
            .map((seg, index) => h('div', { key: `seg${index}`, style: { ...S.seg, width: `${(seg.value / total) * 100}%`, background: seg.color } })))
          : null,
        h(Section, {
          key: 'system',
          title: t('systemTitle'),
          meta: data.systemPrompt ? `${formatChars(data.systemPrompt.chars)} ${t('chars')}${data.systemPrompt.truncated ? ` · ${t('truncated')}` : ''}` : undefined,
        }, [
          h('div', { key: 'note', style: S.note }, t('systemNote')),
          data.systemPrompt && data.systemPrompt.text
            ? h(LongText, { key: 'text', t, text: data.systemPrompt.text, limit: 320 })
            : h('div', { key: 'none', style: S.note }, t('systemMissing')),
        ]),
        h(Section, {
          key: 'context',
          title: t('contextTitle'),
          meta: data.runtimeContext ? `${data.runtimeContext.length}` : undefined,
          defaultOpen: true,
        }, data.runtimeContext && data.runtimeContext.length > 0
          ? data.runtimeContext.map((item, index) => h(ContextCard, { key: `c${index}`, t, item }))
          : [h('div', { key: 'none', style: S.note }, t('none'))]),
        h(Section, {
          key: 'injections',
          title: t('injectTitle'),
          meta: String((data.injections || []).length),
        }, (data.injections || []).length > 0
          ? data.injections.map((item, index) => h(InjectionCard, { key: `i${index}`, t, item }))
          : [h('div', { key: 'none', style: S.note }, t('none'))]),
        h(Section, {
          key: 'tools',
          title: t('toolsTitle'),
          meta: String((data.tools || []).length),
          defaultOpen: false,
        }, [
          h('div', { key: 'note', style: S.note }, t('toolsNote')),
          h('div', { key: 'chips', style: S.chips }, (data.tools || []).map((name, index) => h('span', { key: `t${index}`, style: S.badgeMuted }, name))),
        ]),
        (data.later || []).length > 0 || (data.laterContextUpdates || 0) > 0
          ? h(Section, {
            key: 'later',
            title: t('laterTitle'),
            meta: `${(data.later || []).length}${data.laterContextUpdates ? ` + ${data.laterContextUpdates} ${t('laterContext')}` : ''}`,
            defaultOpen: false,
          }, [
            h('div', { key: 'note', style: S.note }, t('note')),
            ...(data.later || []).map((item, index) => h('div', { key: `l${index}`, style: S.card }, [
              h('div', { key: 'head', style: S.cardHead }, [
                h('span', { key: 'label', style: S.badgeMuted }, kindText(t, item.kind, 'k') || item.kind),
                h('span', { key: 'pos', style: S.small }, `#${item.seq}`),
                item.turn ? h('span', { key: 'turn', style: S.small }, `${item.turn}/${item.step || 0}`) : null,
                item.time ? h('span', { key: 'time', style: S.small }, formatTime(item.time)) : null,
              ]),
              h('div', { key: 'preview', style: S.small }, item.preview),
            ])),
          ])
          : null,
        h('div', { key: 'foot', style: S.note }, t('note')),
      ])
    }

    /** Panel shown from the Session header; reads one Session report per click. */
    function makePanel(ctx, t, store) {
      const { get, subscribe, publish, reports, contexts, details } = store
      return function Panel() {
        const [snapshot, setSnapshot] = React.useState(get())
        const [state, setState] = React.useState({ status: 'idle' })
        const [contextState, setContextState] = React.useState({ status: 'idle' })
        const [detailState, setDetailState] = React.useState({ status: 'idle' })
        const [tab, setTab] = React.useState('overview')
        const [selectedSeq, setSelectedSeq] = React.useState(null)
        const [nonce, setNonce] = React.useState(0)
        const [notice, setNotice] = React.useState('')

        React.useEffect(() => subscribe(setSnapshot), [])
        React.useEffect(() => {
          if (!snapshot.open) return undefined
          const onKey = (event) => { if (event.key === 'Escape') publish({ open: false }) }
          window.addEventListener('keydown', onKey)
          return () => window.removeEventListener('keydown', onKey)
        }, [snapshot.open])

        const sessionId = snapshot.sessionId
        React.useEffect(() => {
          setTab('overview')
          setSelectedSeq(null)
          setContextState({ status: 'idle' })
          setDetailState({ status: 'idle' })
        }, [sessionId])
        React.useEffect(() => {
          if (!snapshot.open || !sessionId) return undefined
          const cached = reports.get(sessionId)
          if (cached !== undefined) {
            setState({ status: 'ok', value: cached })
            return undefined
          }
          const controller = new AbortController()
          setState({ status: 'loading' })
          fetch(`${ROUTE}?session=${encodeURIComponent(sessionId)}`, { cache: 'no-store', signal: controller.signal })
            .then((response) => response.json().then((body) => ({ response, body })))
            .then(({ response, body }) => {
              if (!response.ok) {
                setState({ status: 'error', message: (body && body.error) || response.statusText })
                return
              }
              // Without a first request/header the opening keeps changing:
              // show the empty state and never cache that report.
              const settled = hasOpeningBoundary(body)
              if (settled) reports.set(sessionId, body)
              setState({ status: settled ? 'ok' : 'empty', value: body })
            })
            .catch((error) => {
              if (error && error.name === 'AbortError') return
              setState({ status: 'error', message: t('failed') })
            })
          return () => controller.abort()
        }, [snapshot.open, sessionId, nonce])

        React.useEffect(() => {
          if (!snapshot.open || !sessionId) return undefined
          const cached = contexts.get(sessionId)
          if (cached !== undefined) {
            setContextState({ status: 'ok', value: cached })
            return undefined
          }
          const controller = new AbortController()
          setContextState({ status: 'loading' })
          fetch(`${CONTEXT_ROUTE}?session=${encodeURIComponent(sessionId)}&view=summary`, { cache: 'no-store', signal: controller.signal })
            .then((response) => response.json().then((body) => ({ response, body })))
            .then(({ response, body }) => {
              if (!response.ok) {
                setContextState({ status: 'error', message: (body && body.error) || response.statusText })
                return
              }
              contexts.set(sessionId, body)
              setContextState({ status: 'ok', value: body })
            })
            .catch((error) => {
              if (error && error.name === 'AbortError') return
              setContextState({ status: 'error', message: t('ctxFailed') })
            })
          return () => controller.abort()
        }, [snapshot.open, sessionId, tab, nonce])

        React.useEffect(() => {
          if (tab !== 'detail' || selectedSeq !== null) return
          if (contextState.status !== 'ok') return
          const steps = contextState.value.steps || []
          if (steps.length > 0) setSelectedSeq(steps[steps.length - 1].seq)
        }, [tab, contextState, selectedSeq])

        React.useEffect(() => {
          if (!snapshot.open || !sessionId || tab !== 'detail' || selectedSeq === null) return undefined
          const key = `${sessionId}:${selectedSeq}`
          const cached = details.get(key)
          if (cached !== undefined) {
            setDetailState({ status: 'ok', value: cached })
            return undefined
          }
          const controller = new AbortController()
          setDetailState({ status: 'loading' })
          fetch(`${CONTEXT_ROUTE}?session=${encodeURIComponent(sessionId)}&view=step&seq=${encodeURIComponent(selectedSeq)}`, {
            cache: 'no-store',
            signal: controller.signal,
          })
            .then((response) => response.json().then((body) => ({ response, body })))
            .then(({ response, body }) => {
              if (!response.ok) {
                setDetailState({ status: 'error', message: (body && body.error) || response.statusText })
                return
              }
              details.set(key, body)
              setDetailState({ status: 'ok', value: body })
            })
            .catch((error) => {
              if (error && error.name === 'AbortError') return
              setDetailState({ status: 'error', message: t('ctxDetailFailed') })
            })
          return () => controller.abort()
        }, [snapshot.open, sessionId, tab, selectedSeq, nonce])

        const openAgents = async () => {
          setNotice('')
          try {
            const path = await openAgentsWithDefaultApp(ctx, t)
            setNotice(`${t('openedAgents')}: ${path}`)
          } catch (error) {
            setNotice(t('openFailed'))
          }
        }

        const refresh = () => {
          if (sessionId) contexts.delete(sessionId)
          details.clear()
          setDetailState({ status: 'idle' })
          setNonce(nonce + 1)
        }

        const selectStep = (seq) => {
          setSelectedSeq(seq)
          setDetailState({ status: 'idle' })
        }

        const retryDetail = () => {
          if (sessionId && selectedSeq !== null) details.delete(`${sessionId}:${selectedSeq}`)
          setDetailState({ status: 'idle' })
          setNonce(nonce + 1)
        }

        if (!snapshot.open) return null

        const headerTitle = (state.value && state.value.session && state.value.session.title)
          || (contextState.value && contextState.value.session && contextState.value.session.title)
          || String(sessionId)

        const children = [
          h('div', { key: 'head', style: S.head }, [
            h('span', { key: 'dot', style: S.dot }),
            h('span', { key: 'title', style: S.headTitle }, t('title')),
            h('span', { key: 'meta', style: S.headMeta }, headerTitle),
            h('button', {
              key: 'edit',
              type: 'button',
              style: S.close,
              onClick: () => { void openAgents() },
            }, t('editAgents')),
            h('button', {
              key: 'close',
              type: 'button',
              style: S.close,
              onClick: () => publish({ open: false }),
            }, t('close')),
          ]),
          h(Tabs, { key: 'tabs', t, tab, onChange: setTab }),
        ]

        if (tab === 'overview') {
          if (state.status === 'loading') {
            children.push(h('div', { key: 'body', style: S.body }, h('div', { style: S.empty }, t('loading'))))
          } else if (state.status === 'error') {
            children.push(h('div', { key: 'body', style: S.body }, [
              h('div', { key: 'error', style: S.error }, `${t('failed')}: ${state.message || ''}`),
              h('button', {
                key: 'retry',
                type: 'button',
                style: S.close,
                onClick: () => { reports.delete(sessionId); setNonce(nonce + 1) },
              }, t('retry')),
            ]))
          } else if (state.status === 'ok') {
            children.push(h(Report, {
              key: 'report',
              t,
              data: state.value,
              sessionId,
              context: contextState.status === 'ok' ? contextState.value : null,
            }))
          } else {
            children.push(h('div', { key: 'body', style: S.body }, h('div', { style: S.empty }, t('empty'))))
          }
        } else {
          const body = []
          if (contextState.status === 'loading') {
            body.push(h('div', { key: 'loading', style: S.empty }, t('ctxLoading')))
          } else if (contextState.status === 'error') {
            body.push(h('div', { key: 'error', style: S.error }, `${t('ctxFailed')}: ${contextState.message || ''}`))
            body.push(h('button', { key: 'retry', type: 'button', style: S.close, onClick: refresh }, t('retry')))
          } else if (contextState.status === 'ok') {
            body.push(h('div', { key: 'actions', style: S.legend }, [
              h('button', { key: 'refresh', type: 'button', style: S.close, onClick: refresh }, t('ctxRefresh')),
              contextState.value.session && contextState.value.session.live
                ? h('span', { key: 'live', style: S.itemMeta }, t('ctxLive'))
                : null,
            ]))
            if (tab === 'timeline') {
              body.push(h(Timeline, {
                key: 'timeline',
                t,
                data: contextState.value,
                selected: selectedSeq,
                onSelect: (seq) => { selectStep(seq); setTab('detail') },
              }))
            } else {
              body.push(h(StepDetail, {
                key: 'detail',
                t,
                data: detailState.status === 'ok' ? detailState.value : null,
                steps: contextState.value.steps || [],
                selected: selectedSeq,
                onSelect: selectStep,
                loading: detailState.status === 'loading',
                error: detailState.status === 'error' ? detailState.message || '' : '',
                onRetry: retryDetail,
              }))
            }
          }
          children.push(h('div', { key: 'body', style: S.body }, body))
        }
        if (notice) children.push(h('div', { key: 'notice', style: S.small }, notice))

        return h('div', {
          style: S.backdrop,
          onClick: () => publish({ open: false }),
        }, h('div', {
          role: 'dialog',
          'aria-label': t('title'),
          'aria-modal': 'true',
          style: S.panel,
          onClick: (event) => event.stopPropagation(),
        }, children))
      }
    }

    return {
      inject: ['slots', 'locale', 'remote', 'remote.desktopFiles'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, { zh: DICT.zh, en: DICT.en }))
        const t = ctx.locale.bind(NS)

        // Per-plugin state: no module-level shared object and no unbounded cache.
        let shared = { open: false, sessionId: null }
        const listeners = new Set()
        const reports = createBoundedMap(REPORT_LIMIT)
        const contexts = createBoundedMap(20)
        const details = createBoundedMap(100)
        const publish = (patch) => {
          shared = { ...shared, ...patch }
          for (const listener of listeners) listener(shared)
        }
        const subscribe = (listener) => {
          listeners.add(listener)
          return () => listeners.delete(listener)
        }
        ctx.effect(() => () => {
          listeners.clear()
          reports.clear()
          contexts.clear()
          details.clear()
          shared = { open: false, sessionId: null }
        }, 'opening-injections: reset state')

        const Opener = (props) => {
          const sessionId = props && props.sessionId
          if (!sessionId) return null
          return h('button', {
            type: 'button',
            style: S.chip,
            title: t('openHint'),
            'aria-label': t('openHint'),
            onClick: () => publish({ open: true, sessionId }),
          }, [
            h('span', { key: 'dot', style: S.dot }),
            h('span', { key: 'text' }, t('open')),
          ])
        }

        const Panel = makePanel(ctx, t, {
          get: () => shared,
          subscribe,
          publish,
          reports,
          contexts,
          details,
        })

        ctx.slots.inject('conversation.session.header.utilities', () => ctx.slots.register({
          name: 'conversation.session.header.utilities',
          id: 'opening-injections',
          order: 60,
        }, Opener))

        ctx.slots.inject('shell.overlay', () => ctx.slots.register({
          name: 'shell.overlay',
          id: 'opening-injections',
          order: 80,
        }, Panel))
      },
    }
  },
})
