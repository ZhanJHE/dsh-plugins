/**
 * Client half of the ZhanJH的插件包 options panel.
 *
 * Registers a sidebar entry at `sidebar.panellist` and its view at the `main`
 * keyed slot. Options render as a multi-level list: global options first,
 * then each plugin row with its own switch and its settings nested underneath.
 * Nothing collapses.
 *
 * Visible copy is owned by the Client locale namespace. Host responses carry
 * public, already-localized error text that is safe to display; local fallbacks
 * are generic localized messages, never internal error text.
 */
window.__ModuleLoader__.load({
  id: '@local/ck-control',
  factory(require) {
    const React = require('react')
    const { useEffect, useState, useCallback } = React
    const h = React.createElement

    const NS = 'ck-control'
    const PANEL_KEY = 'ck-control'
    const API = '/ck-suite/modules'
    const MEM_API = '/ck-suite/memory'

    const DICT = {
      en: {
        title: 'Plugin bundle options',
        hint: 'Options are shown as a multi-level list. Global options come first, followed by each plugin and its own settings. Feature switches update the matching component row in the Plugins page; settings remain in the current profile.',
        globalTitle: 'Global options',
        loadFailed: 'Subpackage status could not be loaded. Please retry.',
        mountFailed: 'Did not mount: {detail}',
        applyFailed: 'The change was not applied. Please retry.',
        saveFailed: 'The setting was not saved. Please retry.',
        retry: 'Retry',
        restartRequired: '{name} will take effect after a restart.',
        saved: '{name} saved',
        loading: 'Loading subpackage status…',
        enabled: 'Enabled',
        disabled: 'Disabled',
        readOnly: 'Switch read-only',
        readOnlyManagement: 'Controlled by a higher-priority profile setting. Change it on the Plugins page.',
        readOnlyUnaddressable: 'This row cannot be switched from this panel.',
        readOnlyGeneric: 'This switch is locked in the current profile.',
        disable: 'Turn off {name}',
        enable: 'Turn on {name}',
        saving: 'Saving',
        save: 'Save',
        dshTitle: 'DSH version',
        dshCurrent: 'Running: {version}',
        dshRequired: 'Recommended: {version}',
        dshMatch: 'Matches recommendation',
        dshMismatch: 'Differs from recommendation — still usable',
        dshUnknown: 'Unavailable',
        updateTitle: 'Plugin suite update',
        updateCurrent: 'Installed: {version}',
        updateLatest: 'Available: {version}',
        updateUpToDate: 'Up to date',
        updateLinkMode: 'Local-link install: updating from GitHub is unavailable. Reinstall from a pinned GitHub version first.',
        updateCheck: 'Check GitHub for updates',
        updateChecking: 'Checking GitHub…',
        updateChecked: 'Checked GitHub.',
        updateRecommendedDiff: 'This release recommends DSH {required}; the running version is {current}. You can still update.',
        updateApply: 'Update now to {version}',
        updateApplying: 'Updating',
        updateRestart: 'Update saved. Restart DSH to load it.',
        updateApplied: 'Updated to {version}.',
        updateFailed: 'The update did not apply. Please retry.',
        updateErrTimeout: 'Update check timed out.',
        updateErrNetwork: 'Could not connect to GitHub. Check the network, DNS or proxy and try again.',
        updateErrHttp: 'Update check failed (HTTP {status}).',
        updateErrIndex: 'The remote version index is invalid.',
        updateErrState: 'The local update state file is unreadable or invalid.',
        updateErrGeneric: 'Update check failed.',
        updateYanked: 'Installed version {version} has been withdrawn from the update channel.',
        updateYankedReason: 'Reason: {reason}',
        updateRollback: 'Roll back to {version}',
        updateRollbackHint: 'To roll back, quit DSH completely, then run this command in a terminal: {command}',
        updateRollbackPrepare: 'Target predates 0.8.0. First run this memory export and confirm it succeeds; only then run the rollback command below. If it fails, stop: {command}',
        rollbackCopy: 'Copy rollback command',
        rollbackPrepareCopy: 'Copy memory export command',
        rollbackPrepareCopied: 'Memory export command copied. Run it first and check it succeeds before rolling back.',
        rollbackCopied: 'Rollback command copied. Quit DSH before running it.',
        rollbackCopyFailed: 'Could not copy the command. Select it manually.',
        memTitle: 'Agent memory',
        memHint: 'Long-term memory is stored in memory.json and injected as a private system-prompt section only for allowed Agents. It is not part of AGENTS.md. Changes apply on the next model assembly; messages already sent are not rewritten.',
        memPath: 'Memory file: {path}',
        memBlockedPath: 'Legacy block path: {path}',
        memScope: 'Injection scope: {scope}',
        memLoading: 'Loading memory…',
        memLoadFailed: 'Memory could not be loaded. Try again.',
        memDisabled: 'Agent memory is off. Records are retained, but no session receives memory and the memory tool is disabled. Re-enable it to inject records again.',
        memUsage: '{entries}/{maxEntries} entries · prompt section {sectionBytes} / {maxSectionBytes} bytes',
        memChars: '{chars} characters of memory text',
        memBudget: 'The memory section has an independent {maxSectionBytes}-byte limit. Entries are injected through an Agent-scoped system-prompt section; AGENTS.md and its instruction budget are no longer touched.',
        memOverBudget: 'The memory section exceeds {maxSectionBytes} bytes. Delete or shorten entries before adding more.',
        memBudgetFull: 'The memory section has reached its {maxSectionBytes}-byte limit. Delete or shorten entries before adding more.',
        memHalfBudget: 'More than half of the memory section quota is in use.',
        memListFull: 'The {maxEntries}-entry limit is reached. Merge or delete old entries first.',
        memAddPlaceholder: 'Write one long-term memory (max {max} characters)',
        memAdd: 'Add',
        memEdit: 'Edit',
        memSave: 'Save',
        memCancel: 'Cancel',
        memDelete: 'Delete',
        memDeleteConfirm: 'Click again to delete',
        memDeleteConfirmEntry: 'Click again to delete {id}',
        memDeleteEntry: 'Delete {id}',
        memEditEntry: 'Edit {id}',
        memEditLabel: 'Memory text for {id}',
        memAddLabel: 'New memory text',
        memEmpty: 'No memory entries yet.',
        memEmptyHint: 'Store only long-lived, non-sensitive facts or preferences. Do not record task progress or credentials.',
        memSaved: 'Memory saved.',
        memUpdated: 'Memory updated.',
        memDeleted: 'Memory deleted.',
        memCleared: 'Memory cleared.',
        memNothingToClear: 'There are no memory entries to clear.',
        memActionFailed: 'The memory change was not saved. Please try again.',
        memClear: 'Clear memory',
        memClearConfirm: 'Click again to clear memory',
        memClearDisable: 'Clear memory and disable',
        memClearDisableConfirm: 'Click again to clear memory and disable',
        memClearDisableDone: 'Memory cleared and Agent memory disabled.',
        memClearDisableNoBlock: 'Memory was already empty; Agent memory is disabled.',
        memClearDisableRestart: '{message} Restart DSH to finish disabling.',
        memClearDisableFailed: 'Memory was cleared, but disabling Agent memory failed. Use the switch above to retry.',
        memUnsavedEdit: 'Save or cancel the current edit before editing another entry.',
        memRefresh: 'Refresh',
        memRetryAfterFix: 'I fixed it, retry',
        memRestoreBackup: 'Restore from backup',
        memRestoring: 'Restoring…',
        memRestored: 'Memory restored from the last readable backup.',
        memErrCorrupt: 'memory.json is unreadable or invalid. Nothing was injected or overwritten.',
        memErrUnreadable: 'Could not read the memory file. Check its permissions and try again.',
        memErrUnwritable: 'Could not save the memory file. Check its permissions and try again.',
        memErrConflict: 'Memory changed in another operation. Refresh before retrying; your unsaved input is still here.',
        memErrLocked: 'Another operation is writing memory. Wait a moment and retry.',
        memErrMigrationBlocked: 'Legacy AGENTS.md memory needs repair before it can be migrated. Nothing was overwritten.',
        memErrNoBackup: 'There is no readable backup to restore.',
        memErrNotCorrupt: 'The memory file is readable, so backup restore is not available.',
        memErrBackupCorrupt: 'The backup is also unreadable and cannot be restored.',
        memErrBudgetExceeded: 'The memory section would exceed its byte limit. Delete or shorten entries first.',
        memErrListFull: 'The memory entry limit has been reached. Merge or delete old entries first.',
        memErrNotFound: 'That memory entry no longer exists. Refresh and try again.',
        memErrInvalidText: 'Memory text must be non-empty and within the character limit.',
        memErrInvalidId: 'The memory id is invalid. Refresh and try again.',
      },
      zh: {
        title: '插件包选项',
        hint: '选项按多级列表展示：先是全局选项，再是各插件及其设置项。功能开关与 DSH 插件页的组件开关同步；设置保存到当前 profile。',
        globalTitle: '全局选项',
        loadFailed: '无法读取子包状态，请重试。',
        mountFailed: '装载失败：{detail}',
        applyFailed: '开关未生效，请重试。',
        saveFailed: '设置未保存，请重试。',
        retry: '重试',
        restartRequired: '{name} 已修改，重启后生效。',
        saved: '{name} 已保存',
        loading: '正在读取子包状态…',
        enabled: '已启用',
        disabled: '已停用',
        readOnly: '开关只读',
        readOnlyManagement: '由更高优先级的配置控制，请在插件管理页修改。',
        readOnlyUnaddressable: '这一行无法在本面板切换。',
        readOnlyGeneric: '当前配置锁定了这个开关。',
        disable: '关闭{name}',
        enable: '启用{name}',
        saving: '保存中',
        save: '保存',
        dshTitle: 'DSH 版本',
        dshCurrent: '当前：{version}',
        dshRequired: '推荐：{version}',
        dshMatch: '与推荐一致',
        dshMismatch: '与推荐不同，仍可使用',
        dshUnknown: '无法读取',
        updateTitle: '插件包更新',
        updateCurrent: '已安装：{version}',
        updateLatest: '可更新到：{version}',
        updateUpToDate: '已是最新版本',
        updateLinkMode: '当前是本地链接安装，无法从 GitHub 更新。请先用固定 commit 的 GitHub 版本重新安装。',
        updateCheck: '检查 GitHub 更新',
        updateChecking: '正在检查 GitHub…',
        updateChecked: 'GitHub 更新检查完成。',
        updateRecommendedDiff: '该版本推荐 DSH {required}，当前为 {current}；仍可更新使用。',
        updateApply: '一键更新到 {version}',
        updateApplying: '更新中',
        updateRestart: '更新已保存，重启 DSH 后生效。',
        updateApplied: '已更新到 {version}。',
        updateFailed: '更新未生效，请重试。',
        updateErrTimeout: '检查更新超时。',
        updateErrNetwork: '无法连接 GitHub。请检查网络、DNS 或代理后重试。',
        updateErrHttp: '检查更新失败（HTTP {status}）。',
        updateErrIndex: '远端版本索引无效。',
        updateErrState: '本机更新状态文件无法读取或内容无效。',
        updateErrGeneric: '检查更新失败。',
        updateYanked: '已安装的 {version} 已从更新渠道撤回。',
        updateYankedReason: '原因：{reason}',
        updateRollback: '回滚到 {version}',
        updateRollbackHint: '回滚前请完全退出 DSH，然后在终端运行：{command}',
        updateRollbackPrepare: '目标版本早于 0.8.0：请先运行以下记忆导出命令，确认成功后，再退出 DSH 并运行下方回滚命令；导出失败时请停止，不要降级：{command}',
        rollbackCopy: '复制回滚命令',
        rollbackPrepareCopy: '复制记忆导出命令',
        rollbackPrepareCopied: '记忆导出命令已复制。请先单独运行并确认成功，再执行回滚。',
        rollbackCopied: '回滚命令已复制。请退出 DSH 后再运行。',
        rollbackCopyFailed: '复制失败，请手动选择命令。',
        memTitle: '智能体记忆',
        memHint: '长期记忆保存在独立的 memory.json 中，只对允许的 Agent 以私有系统提示词段落注入，不再写入 AGENTS.md。修改在下一回合组装时生效，已发送的历史不会被改写。',
        memPath: '记忆文件：{path}',
        memBlockedPath: '旧记忆块位置：{path}',
        memScope: '注入范围：{scope}',
        memLoading: '正在读取记忆…',
        memLoadFailed: '记忆读取失败，请重试。',
        memDisabled: '智能体记忆已关闭。记录仍保留，但不会注入任何会话，memory 工具也已停用。重新启用后恢复注入。',
        memUsage: '{entries}/{maxEntries} 条 · 提示词段落 {sectionBytes} / {maxSectionBytes} 字节',
        memChars: '记忆正文 {chars} 个字符',
        memBudget: '记忆段落有独立的 {maxSectionBytes} 字节上限；它通过 Agent 作用域的 system prompt 段落注入，不占用也不改动 AGENTS.md 的指令预算。',
        memOverBudget: '记忆段落已超过 {maxSectionBytes} 字节，请先删除或缩短条目再新增。',
        memBudgetFull: '记忆段落已达到 {maxSectionBytes} 字节上限，请先删除或缩短条目再新增。',
        memHalfBudget: '记忆段落已使用超过一半的字节额度。',
        memListFull: '已达 {maxEntries} 条上限，请先合并或删除旧条目。',
        memAddPlaceholder: '写入一条长期记忆（最多 {max} 个字符）',
        memAdd: '添加',
        memEdit: '编辑',
        memSave: '保存',
        memCancel: '取消',
        memDelete: '删除',
        memDeleteConfirm: '再点一次确认删除',
        memDeleteConfirmEntry: '再点一次删除 {id}',
        memDeleteEntry: '删除 {id}',
        memEditEntry: '编辑 {id}',
        memEditLabel: '编辑记忆内容 {id}',
        memAddLabel: '新的记忆内容',
        memEmpty: '当前没有记忆。',
        memEmptyHint: '只记录长期有效且非敏感的信息，例如偏好和约定；不要记录任务进度或凭据。',
        memSaved: '记忆已保存。',
        memUpdated: '记忆已更新。',
        memDeleted: '记忆已删除。',
        memCleared: '记忆已清空。',
        memNothingToClear: '当前没有可清空的记忆。',
        memActionFailed: '记忆修改未保存，请重试。',
        memClear: '清空记忆',
        memClearConfirm: '再点一次确认清空',
        memClearDisable: '清空并停用',
        memClearDisableConfirm: '再点一次确认清空并停用',
        memClearDisableDone: '已清空记忆并停用智能体记忆。',
        memClearDisableNoBlock: '记忆原本已为空；智能体记忆已停用。',
        memClearDisableRestart: '{message} 需要重启 DSH 才能完成停用。',
        memClearDisableFailed: '记忆已清空，但停用智能体记忆失败。请用上面的开关重试。',
        memUnsavedEdit: '请先保存或取消当前编辑，再编辑其他条目。',
        memRefresh: '刷新',
        memRetryAfterFix: '已修复，重试',
        memRestoreBackup: '从备份恢复',
        memRestoring: '正在恢复…',
        memRestored: '已从最近一份可读备份恢复记忆。',
        memErrCorrupt: 'memory.json 无法解析或内容无效，未注入也未覆盖。',
        memErrUnreadable: '无法读取记忆文件，请检查权限后重试。',
        memErrUnwritable: '无法保存记忆文件，请检查权限后重试。',
        memErrConflict: '记忆已被其他操作更新。请刷新后重试；当前未保存的输入仍保留在这里。',
        memErrLocked: '另一个操作正在写入记忆，请稍后重试。',
        memErrMigrationBlocked: '旧 AGENTS.md 中的记忆块需要先修复才能迁移，未覆盖任何内容。',
        memErrNoBackup: '没有可读取的备份可供恢复。',
        memErrNotCorrupt: '当前记忆文件可正常读取，不需要从备份恢复。',
        memErrBackupCorrupt: '备份也无法解析，不能恢复。',
        memErrBudgetExceeded: '写入后记忆段落将超过字节上限，请先删除或缩短条目。',
        memErrListFull: '记忆已达条数上限，请先合并或删除旧条目。',
        memErrNotFound: '该记忆条目已不存在，请刷新后重试。',
        memErrInvalidText: '记忆内容必须非空且不超过长度上限。',
        memErrInvalidId: '记忆 id 无效，请刷新后重试。',
      },
    }

    const READ_ONLY_KEY = {
      'management-required': 'readOnlyManagement',
      unaddressable: 'readOnlyUnaddressable',
    }

    const UPDATE_ERRORS = {
      timeout: 'updateErrTimeout',
      network: 'updateErrNetwork',
      invalid_index: 'updateErrIndex',
      state_corrupt: 'updateErrState',
      state_busy: 'updateErrState',
    }

    function updateErrorText(t, code) {
      if (typeof code === 'string' && code.startsWith('http_')) return t('updateErrHttp', { status: code.slice(5) })
      return t(UPDATE_ERRORS[code] ?? 'updateErrGeneric')
    }

    function publicError(data, fallback) {
      if (typeof data?.error === 'string' && data.error) return data.error
      if (typeof data?.message === 'string' && data.message) return data.message
      return fallback
    }

    const MEMORY_ERROR_KEYS = {
      'store-corrupt': 'memErrCorrupt',
      'memory-backup-corrupt': 'memErrBackupCorrupt',
      'memory-file-unreadable': 'memErrUnreadable',
      'store-write-failed': 'memErrUnwritable',
      'store-conflict': 'memErrConflict',
      'memory-migration-blocked': 'memErrMigrationBlocked',
      'store-locked': 'memErrLocked',
      'memory-no-backup': 'memErrNoBackup',
      'memory-not-corrupt': 'memErrNotCorrupt',
      'memory-budget-exceeded': 'memErrBudgetExceeded',
      'memory-list-full': 'memErrListFull',
      'memory-not-found': 'memErrNotFound',
      'invalid-memory-text': 'memErrInvalidText',
      'invalid-memory-id': 'memErrInvalidId',
      'invalid-expected-revision': 'memErrConflict',
    }

    /** Localize an agent-memory error without echoing the Host's Chinese text. */
    function memoryErrorText(t, dataOrCode, fallback) {
      const code = typeof dataOrCode === 'string'
        ? dataOrCode
        : typeof dataOrCode?.code === 'string'
          ? dataOrCode.code
          : ''
      return t(MEMORY_ERROR_KEYS[code] ?? fallback)
    }

    function readOnlyText(t, reason) {
      return t(READ_ONLY_KEY[reason] ?? 'readOnlyGeneric')
    }

    const CSS = `
.ckctl-root{display:flex;flex-direction:column;gap:14px;padding:20px 22px 32px;height:100%;box-sizing:border-box;overflow:auto;color:var(--dsw-alias-label-primary,#e6e6e6)}
.ckctl-head h1{margin:0 0 6px;font-size:18px;font-weight:600}
.ckctl-head p{margin:0;font-size:12px;line-height:1.6;color:var(--dsw-alias-label-secondary,#9aa0aa)}
.ckctl-status{margin:0;position:sticky;top:0;padding:6px 0;font-size:12px;color:var(--dsw-alias-state-error-primary,#ff8b8b);background:var(--dsw-alias-bg-base,transparent)}
.ckctl-ok{margin:0;position:sticky;top:0;padding:6px 0;font-size:12px;color:var(--dsw-alias-state-success-primary,#79d3a4);background:var(--dsw-alias-bg-base,transparent)}
.ckctl-empty{font-size:12px;color:var(--dsw-alias-label-secondary,#9aa0aa)}
.ckctl-group-title{margin:2px 0 4px;font-size:12px;font-weight:600;color:var(--dsw-alias-label-secondary,#9aa0aa)}
.ckctl-list{display:flex;flex-direction:column}
.ckctl-row{display:flex;align-items:flex-start;justify-content:space-between;gap:12px;padding:9px 12px;border-bottom:1px solid var(--dsw-alias-border-l1,rgba(255,255,255,.08))}
.ckctl-row-main{display:flex;flex-direction:column;gap:3px;min-width:0}
.ckctl-row-label{font-size:13px;font-weight:600;line-height:1.4}
.ckctl-row-badge{font-size:11px;line-height:1.4;color:var(--dsw-alias-label-secondary,#9aa0aa)}
.ckctl-row-desc{font-size:11px;line-height:1.5;color:var(--dsw-alias-label-secondary,#9aa0aa)}
.ckctl-row-meta{font-size:11px;line-height:1.5;color:var(--dsw-alias-label-secondary,#9aa0aa)}
.ckctl-row-warn{font-size:11px;line-height:1.5;color:var(--dsw-alias-state-warn-primary,#e0b75a)}
.ckctl-row-actions{display:flex;align-items:center;gap:8px;flex:none}
.ckctl-nested{margin-left:18px;border-left:1px solid var(--dsw-alias-border-l1,rgba(255,255,255,.12))}
.ckctl-option-row{padding:7px 10px}
.ckctl-option-label{font-size:12px;font-weight:500;line-height:1.4}
.ckctl-option-controls{display:flex;align-items:center;gap:6px}
.ckctl-input{width:86px;padding:5px 7px;border:1px solid var(--dsw-alias-border-l2,rgba(255,255,255,.2));border-radius:4px;background:var(--dsw-alias-bg-base,transparent);color:inherit;font:inherit;font-size:12px}
.ckctl-btn{padding:5px 10px;border:1px solid var(--dsw-alias-border-l2,rgba(255,255,255,.2));border-radius:4px;background:transparent;color:var(--dsw-alias-label-primary,#e6e6e6);cursor:pointer;font:inherit;font-size:11px}
.ckctl-btn[disabled]{opacity:.5;cursor:default}
.ckctl-btn-primary{background:var(--dsw-alias-brand-primary,#4f7cff);color:var(--dsw-alias-bg-base,#1f2024);border-color:transparent}
.ckctl-row button:focus-visible,.ckctl-row input:focus-visible,.ckctl-row textarea:focus-visible,.ckctl-sa-footer button:focus-visible,.ckctl-retry:focus-visible{outline:var(--dsw-focus-ring-width,2px) solid var(--dsw-focus-ring-color,var(--dsw-alias-brand-primary,#4f7cff));outline-offset:1px}
.ckctl-retry{align-self:flex-start;padding:5px 10px;border:1px solid var(--dsw-alias-border-l2,rgba(255,255,255,.2));border-radius:4px;background:transparent;color:var(--dsw-alias-label-primary,#e6e6e6);cursor:pointer;font:inherit;font-size:11px}
.ckctl-switch{position:relative;flex:0 0 auto;width:34px;height:20px;box-sizing:border-box;border:1px solid var(--dsw-alias-label-secondary,#9aa0aa);border-radius:999px;padding:0;cursor:pointer;background:var(--dsw-alias-bg-layer-2,rgba(128,128,128,.35));transition:background .15s}
.ckctl-switch[aria-checked="true"]{background:var(--dsw-alias-brand-primary,#4f7cff);border-color:var(--dsw-alias-brand-primary,#4f7cff)}
.ckctl-switch[disabled]{opacity:.5;cursor:default}
.ckctl-knob{position:absolute;top:3px;left:3px;width:14px;height:14px;border-radius:50%;background:var(--dsw-alias-label-secondary,#9aa0aa);transition:transform .15s,background .15s}
.ckctl-switch[aria-checked="true"] .ckctl-knob{transform:translateX(14px);background:var(--dsw-alias-bg-base,#1f2024)}
.ckctl-sa-head{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:7px 10px 0}
.ckctl-sa-footer{display:flex;align-items:center;gap:8px;padding:8px 10px}
.ckctl-mem-usage{display:flex;flex-direction:column;gap:4px;padding:8px 10px 0}
.ckctl-mem-bar{height:4px;border-radius:2px;background:var(--dsw-alias-bg-layer-2,rgba(128,128,128,.25));overflow:hidden}
.ckctl-mem-fill{height:100%;background:var(--dsw-alias-brand-primary,#4f7cff)}
.ckctl-mem-fill-warn{background:var(--dsw-alias-state-warn-primary,#e0b75a)}
.ckctl-mem-fill-over{background:var(--dsw-alias-state-error-primary,#ff8b8b)}
.ckctl-mem-list{max-height:320px;overflow:auto}
.ckctl-mem-grow{flex:1 1 auto;min-width:0}
.ckctl-mem-editing{background:var(--dsw-alias-bg-layer-1,rgba(128,128,128,.08))}
.ckctl-mem-input{width:100%;min-width:0;box-sizing:border-box;line-height:1.5;resize:vertical}
.ckctl-mem-path{overflow-wrap:anywhere}
.ckctl-mem-meta{font-size:11px;line-height:1.5;color:var(--dsw-alias-label-secondary,#9aa0aa)}
.ckctl-mem-text{font-size:12px;line-height:1.5;word-break:break-word}
.ckctl-mem-danger{color:var(--dsw-alias-state-error-primary,#ff8b8b)}
`

    function Switch({ checked, disabled, onChange, label }) {
      return h('button', {
        type: 'button',
        className: 'ckctl-switch',
        role: 'switch',
        'aria-checked': checked ? 'true' : 'false',
        'aria-label': label,
        disabled: !!disabled,
        onClick: onChange,
      }, h('span', { className: 'ckctl-knob' }))
    }

    function PanelIcon({ size, active }) {
      const edge = Math.round(Number(size) || 18)
      const color = active
        ? 'var(--dsw-alias-label-primary,#e6e6e6)'
        : 'var(--dsw-alias-label-secondary,#9aa0aa)'
      return h('svg', {
        viewBox: '0 0 64 64', width: edge, height: edge,
        style: { display: 'block' }, 'aria-hidden': true,
      }, [
        h('rect', { key: 'a', x: 8, y: 12, width: 48, height: 40, rx: 8, fill: 'none', stroke: color, 'stroke-width': 5 }),
        h('circle', { key: 'b', cx: 22, cy: 32, r: 6, fill: color }),
        h('path', { key: 'c', d: 'M34 32h14M34 24h14M34 40h9', stroke: color, 'stroke-width': 4, 'stroke-linecap': 'round' }),
      ])
    }

    function Panel({ t }) {
      const [modules, setModules] = useState([])
      const [loading, setLoading] = useState(true)
      const [error, setError] = useState('')
      const [loadError, setLoadError] = useState(false)
      const [notice, setNotice] = useState('')
      const [busy, setBusy] = useState(() => new Set())
      const [drafts, setDrafts] = useState({})
      const [update, setUpdate] = useState(null)
      const [updateBusy, setUpdateBusy] = useState('')

      const markBusy = key => setBusy(prev => new Set(prev).add(key))
      const clearBusy = key => setBusy(prev => {
        const next = new Set(prev)
        next.delete(key)
        return next
      })

      const load = useCallback(async () => {
        setLoading(true)
        setError('')
        setLoadError(false)
        try {
          const response = await fetch(API, { credentials: 'same-origin' })
          const data = await response.json()
          if (!data.ok) throw Object.assign(new Error('request rejected'), { data })
          const list = Array.isArray(data.modules) ? data.modules : []
          setModules(list)
          setUpdate(data.update ?? null)
          const next = {}
          for (const module of list) {
            for (const option of module.options ?? []) next[`${module.id}:${option.key}`] = String(option.value ?? option.default ?? '')
          }
          setDrafts(next)
        } catch (caught) {
          setLoadError(true)
          setError(publicError(caught?.data, t('loadFailed')))
        } finally {
          setLoading(false)
        }
      }, [t])

      useEffect(() => { void load() }, [load])
      useEffect(() => {
        const refresh = () => { if (document.visibilityState === 'visible') void load() }
        window.addEventListener('focus', refresh)
        document.addEventListener('visibilitychange', refresh)
        return () => {
          window.removeEventListener('focus', refresh)
          document.removeEventListener('visibilitychange', refresh)
        }
      }, [load])

      const toggle = useCallback(async (module, next) => {
        markBusy(module.id)
        setError('')
        setLoadError(false)
        setNotice('')
        setModules(items => items.map(item => item.id === module.id ? { ...item, enabled: next } : item))
        const revert = () => setModules(items => items.map(item => item.id === module.id ? { ...item, enabled: !next } : item))
        try {
          const response = await fetch(API, {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ id: module.id, enabled: next }),
          })
          const data = await response.json()
          if (!data.ok) {
            revert()
            setError(publicError(data, t('applyFailed')))
            return { ok: false }
          } else {
            if (data.needsRestart) setNotice(t('restartRequired', { name: module.name }))
            return { ok: true, needsRestart: data.needsRestart === true }
          }
        } catch {
          revert()
          setError(t('applyFailed'))
          return { ok: false }
        } finally {
          clearBusy(module.id)
        }
      }, [t])

      // `value` is supplied by switch rows; text and number rows read their draft.
      const saveOption = useCallback(async (module, option, value) => {
        const key = `${module.id}:${option.key}`
        const raw = value !== undefined ? value : drafts[key]
        markBusy(key)
        setError('')
        setLoadError(false)
        setNotice('')
        try {
          const response = await fetch(API, {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
              id: module.id,
              option: option.key,
              value: option.type === 'number' ? Number(raw) : raw,
            }),
          })
          const data = await response.json()
          if (!data.ok) throw Object.assign(new Error('request rejected'), { data })
          setModules(items => items.map(item => item.id === module.id
            ? { ...item, options: (item.options ?? []).map(o => o.key === option.key ? { ...o, value: data.value } : o) }
            : item))
          setDrafts(prev => ({ ...prev, [key]: String(data.value ?? raw) }))
          setNotice(t('saved', { name: option.label }))
        } catch (caught) {
          setError(publicError(caught?.data, t('saveFailed')))
        } finally {
          clearBusy(key)
        }
      }, [drafts, t])

      const requestUpdate = useCallback(async action => {
        setUpdateBusy(action)
        setError('')
        setNotice('')
        try {
          const response = await fetch('/ck-suite/update', {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ action }),
          })
          const data = await response.json()
          if (!data.ok) throw Object.assign(new Error('request rejected'), { data })
          setUpdate(data.update ?? update)
          if (action === 'check') {
            if (data.update?.error) setError(updateErrorText(t, data.update.error))
            else setNotice(t('updateChecked'))
          } else if (data.needsRestart) setNotice(t('updateRestart'))
          else setNotice(t('updateApplied', { version: data.update?.current ?? '' }))
        } catch (caught) {
          setError(publicError(caught?.data, t('updateFailed')))
        } finally {
          setUpdateBusy('')
        }
      }, [t, update])

      return h('div', { className: 'ckctl-root' }, [
        h('style', { key: 'css', dangerouslySetInnerHTML: { __html: CSS } }),
        h('header', { key: 'head', className: 'ckctl-head' }, [
          h('h1', { key: 'title' }, t('title')),
          h('p', { key: 'hint' }, t('hint')),
        ]),
        error
          ? h('p', { key: 'error', className: 'ckctl-status', role: 'alert' }, error)
          : notice
            ? h('p', { key: 'notice', className: 'ckctl-ok', role: 'status' }, notice)
            : null,
        loadError && !loading
          ? h('button', { key: 'retry', type: 'button', className: 'ckctl-retry', onClick: () => { void load() } }, t('retry'))
          : null,
        h('section', { key: 'global', className: 'ckctl-group' }, [
          h('h2', { key: 'title', className: 'ckctl-group-title' }, t('globalTitle')),
          h('div', { key: 'dsh-version', className: 'ckctl-row ckctl-global-row' }, [
            h('div', { key: 'main', className: 'ckctl-row-main' }, [
              h('span', { key: 'label', className: 'ckctl-row-label' }, t('dshTitle')),
              h('span', { key: 'current', className: 'ckctl-row-meta' },
                t('dshCurrent', { version: update?.dshVersion ?? t('dshUnknown') })),
              h('span', { key: 'required', className: 'ckctl-row-meta' },
                t('dshRequired', { version: update?.recommendedDshVersion ?? '—' })),
            ]),
            h('div', { key: 'state', className: 'ckctl-row-actions' }, [
              update?.dshMatchesRecommendation === true
                ? h('span', { key: 'match', className: 'ckctl-ok', role: 'status' }, t('dshMatch'))
                : update?.dshMatchesRecommendation === false
                  ? h('span', { key: 'mismatch', className: 'ckctl-row-meta', role: 'status' }, t('dshMismatch'))
                  : null,
            ]),
          ]),
          h('div', { key: 'update', className: 'ckctl-row ckctl-global-row' }, [
            h('div', { key: 'main', className: 'ckctl-row-main' }, [
              h('span', { key: 'label', className: 'ckctl-row-label' }, t('updateTitle')),
              h('span', { key: 'current', className: 'ckctl-row-meta' },
                t('updateCurrent', { version: update?.current ?? '—' })),
              update?.latest
                ? h('span', { key: 'latest', className: 'ckctl-row-meta' }, t('updateLatest', { version: update.latest }))
                : update?.error
                  ? null
                  : update?.yankedCurrent
                    ? null
                    : h('span', { key: 'latest', className: 'ckctl-row-meta' }, t('updateUpToDate')),
              update?.latest && update.latestRecommendedDsh && update?.dshVersion !== update.latestRecommendedDsh
                ? h('span', { key: 'recommended', className: 'ckctl-row-meta' }, t('updateRecommendedDiff', {
                  required: update.latestRecommendedDsh,
                  current: update?.dshVersion ?? t('dshUnknown'),
                }))
                : null,
              update?.sourceKind === 'link'
                ? h('span', { key: 'mode', className: 'ckctl-row-warn' }, t('updateLinkMode'))
                : null,
              update?.yankedCurrent
                ? h('span', { key: 'yanked', className: 'ckctl-row-warn', role: 'alert' },
                  t('updateYanked', { version: update.yankedCurrent.version }))
                : null,
              update?.yankedCurrent?.reason
                ? h('span', { key: 'yanked-reason', className: 'ckctl-row-meta' },
                  t('updateYankedReason', { reason: update.yankedCurrent.reason }))
                : null,
              update?.rollback
                ? h('span', { key: 'rollback-hint', className: 'ckctl-row-meta' },
                  t('updateRollbackHint', { command: update.rollback.command }))
                : null,
              update?.rollback?.prepareCommand
                ? h('span', { key: 'rollback-prepare', className: 'ckctl-row-meta' },
                  t('updateRollbackPrepare', { command: update.rollback.prepareCommand }))
                : null,
              update?.error
                ? h('span', { key: 'error', className: 'ckctl-row-warn', role: 'alert' }, updateErrorText(t, update.error))
                : null,
            ]),
            h('div', { key: 'actions', className: 'ckctl-row-actions' }, [
              h('button', {
                key: 'check',
                type: 'button',
                className: 'ckctl-btn',
                disabled: updateBusy !== '',
                onClick: () => { void requestUpdate('check') },
              }, updateBusy === 'check' ? t('updateChecking') : t('updateCheck')),
              update?.latest && update?.updatable === true
                ? h('button', {
                  key: 'apply',
                  type: 'button',
                  className: 'ckctl-btn',
                  disabled: updateBusy !== '',
                  onClick: () => { void requestUpdate('apply') },
                }, updateBusy === 'apply' ? t('updateApplying') : t('updateApply', { version: update.latest }))
                : null,
              update?.rollback
                ? h('button', {
                  key: 'rollback-copy',
                  type: 'button',
                  className: 'ckctl-btn',
                  onClick: () => {
                    try {
                      const clipboard = globalThis.navigator?.clipboard
                      if (typeof clipboard?.writeText !== 'function') {
                        setError(t('rollbackCopyFailed'))
                        return
                      }
                      Promise.resolve(clipboard.writeText(update.rollback.command))
                        .then(() => { setNotice(t('rollbackCopied')) }, () => { setError(t('rollbackCopyFailed')) })
                    } catch {
                      setError(t('rollbackCopyFailed'))
                    }
                  },
                }, t('rollbackCopy'))
                : null,
              update?.rollback?.prepareCommand
                ? h('button', {
                  key: 'rollback-prepare-copy',
                  type: 'button',
                  className: 'ckctl-btn',
                  onClick: () => {
                    try {
                      const clipboard = globalThis.navigator?.clipboard
                      if (typeof clipboard?.writeText !== 'function') {
                        setError(t('rollbackCopyFailed'))
                        return
                      }
                      Promise.resolve(clipboard.writeText(update.rollback.prepareCommand))
                        .then(() => { setNotice(t('rollbackPrepareCopied')) }, () => { setError(t('rollbackCopyFailed')) })
                    } catch {
                      setError(t('rollbackCopyFailed'))
                    }
                  },
                }, t('rollbackPrepareCopy'))
                : null,
            ]),
          ]),
        ]),
        loading
          ? h('p', { key: 'loading', className: 'ckctl-empty' }, t('loading'))
          : h('div', { key: 'list', className: 'ckctl-list', role: 'list' }, modules.map(module => {
            const options = module.options ?? []
            return h('div', { key: module.id, className: 'ckctl-module' }, [
              h('div', { key: 'row', className: 'ckctl-row ckctl-module-row', role: 'listitem' }, [
                h('div', { key: 'main', className: 'ckctl-row-main' }, [
                  h('span', { key: 'name', className: 'ckctl-row-label' }, module.name),
                  h('span', { key: 'desc', className: 'ckctl-row-desc' }, module.description),
                  module.readOnlyReason
                    ? h('span', { key: 'readonly', className: 'ckctl-row-warn' },
                      `${t('readOnly')} · ${readOnlyText(t, module.readOnlyReason)}`)
                    : null,
                  module.loadError
                    ? h('span', { key: 'mount-error', className: 'ckctl-row-warn' },
                      t('mountFailed', { detail: module.loadError.detail }))
                    : null,
                ]),
                h('div', { key: 'actions', className: 'ckctl-row-actions' }, [
                  h('span', { key: 'badge', className: 'ckctl-row-badge' },
                    module.enabled ? t('enabled') : t('disabled')),
                  h(Switch, {
                    key: 'switch',
                    checked: !!module.enabled,
                    disabled: busy.has(module.id) || !!module.readOnlyReason,
                    label: t(module.enabled ? 'disable' : 'enable', { name: module.name }),
                    onChange: () => { void toggle(module, !module.enabled) },
                  }),
                ]),
              ]),
              options.length === 0 ? null : h('div', { key: 'options', className: 'ckctl-nested', role: 'list' }, options.map(option => {
                const draftKey = `${module.id}:${option.key}`
                const control = option.type === 'boolean'
                  ? h(Switch, {
                    key: 'switch',
                    checked: option.value === true,
                    disabled: busy.has(draftKey),
                    label: option.value === true
                      ? t('disable', { name: option.label })
                      : t('enable', { name: option.label }),
                    onChange: () => { void saveOption(module, option, option.value !== true) },
                  })
                  : h('div', { key: 'controls', className: 'ckctl-option-controls' }, [
                    h('input', {
                      key: 'input',
                      className: 'ckctl-input',
                      type: option.type === 'number' ? 'number' : 'text',
                      min: option.min,
                      max: option.max,
                      step: option.step,
                      value: drafts[draftKey] ?? String(option.value ?? option.default ?? ''),
                      'aria-label': option.label,
                      onChange: event => setDrafts(prev => ({ ...prev, [draftKey]: event.target.value })),
                    }),
                    h('button', {
                      key: 'save',
                      type: 'button',
                      className: 'ckctl-btn ckctl-btn-primary',
                      disabled: busy.has(draftKey),
                      onClick: () => { void saveOption(module, option) },
                    }, busy.has(draftKey) ? t('saving') : t('save')),
                  ])
                return h('div', { key: option.key, className: 'ckctl-row ckctl-option-row', role: 'listitem' }, [
                  h('div', { key: 'main', className: 'ckctl-row-main' }, [
                    h('span', { key: 'label', className: 'ckctl-option-label' }, option.label),
                    option.description
                      ? h('span', { key: 'desc', className: 'ckctl-row-desc' }, option.description)
                      : null,
                  ]),
                  h('div', { key: 'actions', className: 'ckctl-row-actions' }, control),
                ])
              })),
              module.editor === 'agent-memory'
                ? h(AgentMemoryEditor, {
                  key: 'editor',
                  module,
                  t,
                  moduleBusy: busy.has(module.id),
                  onDisable: () => toggle(module, false),
                })
                : null,
            ])
          })),
      ])
    }

    /** One explanatory line inside the nested list. */
    function HintRow({ text }) {
      return h('div', { className: 'ckctl-row ckctl-option-row' },
        h('div', { className: 'ckctl-row-main' },
          h('span', { className: 'ckctl-row-desc' }, text)))
    }

    /**
     * The agent-memory editor. Talks to /ck-suite/memory directly; the tool and
     * the route share one memory.json store on the Host.
     */
    function AgentMemoryEditor({ module, t, onDisable, moduleBusy = false }) {
      const [data, setData] = useState(null)
      const [draft, setDraft] = useState('')
      const [editing, setEditing] = useState(null)
      const [busy, setBusy] = useState('')
      const [error, setError] = useState('')
      const [notice, setNotice] = useState('')
      const [loadCode, setLoadCode] = useState('')
      const [loadPath, setLoadPath] = useState('')
      const [loadMessage, setLoadMessage] = useState('')
      const [loadDiagPath, setLoadDiagPath] = useState('')
      const [loadBackupAvailable, setLoadBackupAvailable] = useState(false)
      const [loadFailed, setLoadFailed] = useState(false)
      const [confirming, setConfirming] = useState('')
      const [reload, setReload] = useState(0)

      const retryLoad = () => {
        setData(null)
        setLoadFailed(false)
        setLoadCode('')
        setLoadPath('')
        setLoadMessage('')
        setLoadDiagPath('')
        setLoadBackupAvailable(false)
        setReload(value => value + 1)
      }

      useEffect(() => {
        if (!module.enabled) return undefined
        let live = true
        setData(null)
        setEditing(null)
        setConfirming('')
        setError('')
        setNotice('')
        setLoadFailed(false)
        setLoadCode('')
        setLoadPath('')
        setLoadMessage('')
        setLoadDiagPath('')
        setLoadBackupAvailable(false)
        fetch(MEM_API, { credentials: 'same-origin' }).then(response => response.json()).then((body) => {
          if (!live) return
          if (!body?.ok) {
            setLoadFailed(true)
            setLoadCode(typeof body?.code === 'string' ? body.code : '')
            setLoadPath(typeof body?.path === 'string' ? body.path : '')
            setLoadMessage(typeof body?.diagnostic?.message === 'string'
              ? body.diagnostic.message
              : typeof body?.message === 'string' ? body.message : '')
            setLoadDiagPath(typeof body?.diagnostic?.path === 'string'
              ? body.diagnostic.path
              : typeof body?.blockedPath === 'string' ? body.blockedPath : '')
            setLoadBackupAvailable(body?.backupAvailable === true)
            return
          }
          setData({
            entries: Array.isArray(body.entries) ? body.entries : [],
            usage: body.usage ?? null,
            path: typeof body.path === 'string' ? body.path : '',
            revision: Number.isSafeInteger(body.revision) ? body.revision : 0,
            updatedAt: typeof body.updatedAt === 'string' ? body.updatedAt : '',
          })
        }, () => {
          if (!live) return
          setLoadFailed(true)
          setLoadCode('')
          setLoadPath('')
        })
        return () => { live = false }
      }, [module.enabled, reload, t])

      if (!module.enabled) {
        const parts = []
        if (error !== '') {
          parts.push(h('p', {
            key: 'error',
            className: 'ckctl-row-warn',
            role: 'alert',
            style: { padding: '0 10px', margin: 0 },
          }, error))
        }
        if (notice !== '') {
          parts.push(h('p', {
            key: 'notice',
            className: 'ckctl-row-desc',
            role: 'status',
            style: { padding: '0 10px', color: 'var(--dsw-alias-state-success-primary,#79d3a4)' },
          }, notice))
        }
        if (data !== null && typeof data.path === 'string' && data.path !== '') {
          parts.push(h('p', {
            key: 'path',
            className: 'ckctl-row-desc ckctl-mem-path',
            style: { padding: '0 10px', margin: 0 },
          }, t('memPath', { path: data.path })))
        }
        parts.push(h(HintRow, { key: 'hint', text: t('memDisabled') }))
        return h('div', { className: 'ckctl-nested' }, parts)
      }
      if (loadFailed) {
        const mapped = memoryErrorText(t, loadCode, '')
        const detail = mapped !== '' ? mapped : loadMessage !== '' ? loadMessage : t('memLoadFailed')
        return h('div', { className: 'ckctl-nested' }, [
          h('p', {
            key: 'error',
            className: 'ckctl-row-warn',
            role: 'alert',
            style: { padding: '8px 10px', margin: 0 },
          }, detail),
          loadPath === '' ? null : h('p', {
            key: 'path',
            className: 'ckctl-row-desc ckctl-mem-path',
            style: { padding: '0 10px', margin: 0 },
          }, t('memPath', { path: loadPath })),
          loadDiagPath === '' || loadDiagPath === loadPath ? null : h('p', {
            key: 'diag-path',
            className: 'ckctl-row-desc ckctl-mem-path',
            style: { padding: '0 10px', margin: 0 },
          }, t('memBlockedPath', { path: loadDiagPath })),
          h('div', { key: 'retry', className: 'ckctl-sa-footer' },
            loadBackupAvailable
              ? h('button', {
                type: 'button',
                className: 'ckctl-retry',
                disabled: busy !== '',
                onClick: () => { void restoreBackup() },
              }, busy === 'restore-backup' ? t('memRestoring') : t('memRestoreBackup'))
              : null,
            h('button', {
              type: 'button',
              className: 'ckctl-retry',
              onClick: retryLoad,
            }, t('memRetryAfterFix'))),
        ])
      }
      if (data === null) {
        return h('div', { className: 'ckctl-nested' }, h(HintRow, { text: t('memLoading') }))
      }

      const entries = data.entries
      const usage = data.usage ?? {}
      const sectionBytes = Number(usage.sectionBytes) || 0
      const maxSectionBytes = Number(usage.maxSectionBytes) || 32768
      const characters = entries.reduce((total, entry) => total + (typeof entry.text === 'string' ? entry.text.length : 0), 0)
      const percent = maxSectionBytes > 0
        ? Math.min(100, Math.round((sectionBytes / maxSectionBytes) * 100))
        : 0
      const entryLimit = Number(usage.maxEntryChars) || 500
      const maxEntries = Number(usage.maxEntries) || 200
      const overBudget = usage.overBudget === true || sectionBytes > maxSectionBytes
      const budgetFull = sectionBytes >= maxSectionBytes
      const halfUsed = maxSectionBytes > 0 && !overBudget && sectionBytes * 2 > maxSectionBytes
      const atLimit = entries.length >= maxEntries
      const blocked = busy !== '' || moduleBusy
      const editingChanged = editing !== null && editing.text.trim() !== '' && editing.text !== editing.original
      const editingDirty = editing !== null && editing.text !== editing.original
      const canAdd = draft.trim() !== '' && !budgetFull && !atLimit

      function accept(body) {
        setData(current => ({
          entries: Array.isArray(body.entries) ? body.entries : current?.entries ?? [],
          usage: body.usage ?? current?.usage ?? null,
          path: typeof body.path === 'string' && body.path !== ''
            ? body.path
            : current?.path ?? '',
          revision: Number.isSafeInteger(body.revision) ? body.revision : current?.revision ?? 0,
          updatedAt: typeof body.updatedAt === 'string' ? body.updatedAt : current?.updatedAt ?? '',
        }))
      }

      async function post(payload, successText) {
        setBusy(payload.action)
        setError('')
        setNotice('')
        setConfirming('')
        try {
          const requestBody = payload.action === 'restore-backup'
            ? payload
            : { expectedRevision: data?.revision, ...payload }
          const response = await fetch(MEM_API, {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(requestBody),
          })
          const body = await response.json().catch(() => null)
          if (!response.ok || !body?.ok) {
            setError(memoryErrorText(t, body, 'memActionFailed'))
            return null
          }
          accept(body)
          if (successText) setNotice(successText)
          return body
        } catch {
          setError(t('memActionFailed'))
          return null
        } finally {
          setBusy('')
        }
      }

      async function restoreBackup() {
        setBusy('restore-backup')
        setError('')
        setNotice('')
        try {
          const response = await fetch(MEM_API, {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ action: 'restore-backup' }),
          })
          const body = await response.json().catch(() => null)
          if (!response.ok || !body?.ok) {
            setError(memoryErrorText(t, body, 'memActionFailed'))
            return
          }
          setLoadFailed(false)
          setLoadCode('')
          setLoadMessage('')
          setLoadDiagPath('')
          setLoadBackupAvailable(false)
          setData({
            entries: Array.isArray(body.entries) ? body.entries : [],
            usage: body.usage ?? null,
            path: typeof body.path === 'string' ? body.path : '',
            revision: Number.isSafeInteger(body.revision) ? body.revision : 0,
            updatedAt: typeof body.updatedAt === 'string' ? body.updatedAt : '',
          })
          setNotice(t('memRestored'))
        } catch {
          setError(t('memActionFailed'))
        } finally {
          setBusy('')
        }
      }

      function add() {
        if (blocked || draft.trim() === '' || budgetFull || atLimit) return
        void post({ action: 'save', text: draft }, t('memSaved')).then((body) => {
          if (body !== null) setDraft('')
        })
      }

      function beginEdit(entry) {
        if (blocked) return
        if (editing !== null && editing.id !== entry.id && editing.text !== editing.original) {
          setNotice('')
          setError(t('memUnsavedEdit'))
          return
        }
        setConfirming('')
        setError('')
        setNotice('')
        setEditing({ id: entry.id, text: entry.text, original: entry.text })
      }

      function cancelEdit() {
        if (blocked) return
        setEditing(null)
      }

      function saveEdit() {
        if (blocked || editing === null || editing.text.trim() === '' || editing.text === editing.original) return
        void post({ action: 'update', id: editing.id, text: editing.text }, t('memUpdated')).then((body) => {
          if (body !== null) setEditing(null)
        })
      }

      function remove(entry) {
        if (blocked) return
        void post({ action: 'forget', id: entry.id }, t('memDeleted'))
      }

      function deleteClick(entry) {
        if (blocked) return
        const key = `delete:${entry.id}`
        if (confirming !== key) {
          setConfirming(key)
          return
        }
        setConfirming('')
        remove(entry)
      }

      async function clearMemory(disable) {
        if (blocked) return
        const body = await post({ action: 'clear' })
        if (body === null) return
        setEditing(null)
        setDraft('')
        if (!disable || typeof onDisable !== 'function') {
          setNotice(body.cleared === true ? t('memCleared') : t('memNothingToClear'))
          return
        }
        let result = null
        try {
          result = await onDisable()
        } catch {
          result = null
        }
        if (result?.ok === true) {
          const base = body.cleared === true ? t('memClearDisableDone') : t('memClearDisableNoBlock')
          setNotice(result.needsRestart === true
            ? t('memClearDisableRestart', { message: base })
            : base)
        } else {
          setError(t('memClearDisableFailed'))
        }
      }

      function clearClick(disable) {
        if (blocked) return
        if (editingDirty) {
          setNotice('')
          setError(t('memUnsavedEdit'))
          return
        }
        const key = disable ? 'clear-disable' : 'clear'
        if (confirming !== key) {
          setConfirming(key)
          return
        }
        setConfirming('')
        void clearMemory(disable)
      }

      function onAddKeyDown(event) {
        if (event.nativeEvent?.isComposing === true) return
        if (event.key === 'Enter' && !event.shiftKey) {
          event.preventDefault()
          add()
        } else if (event.key === 'Escape') {
          event.preventDefault()
          event.currentTarget.blur?.()
        }
      }

      function onEditKeyDown(event) {
        if (event.nativeEvent?.isComposing === true) return
        if (event.key === 'Enter' && !event.shiftKey) {
          event.preventDefault()
          saveEdit()
        } else if (event.key === 'Escape') {
          event.preventDefault()
          cancelEdit()
        }
      }

      const clearLabel = confirming === 'clear' ? t('memClearConfirm') : t('memClear')
      const clearDisableLabel = confirming === 'clear-disable'
        ? t('memClearDisableConfirm')
        : t('memClearDisable')

      return h('div', { className: 'ckctl-nested' }, [
        h('div', { key: 'head', className: 'ckctl-sa-head' }, [
          h('span', { key: 'title', className: 'ckctl-option-label' }, t('memTitle')),
          h('button', {
            key: 'refresh',
            type: 'button',
            className: 'ckctl-btn',
            disabled: blocked || editing !== null,
            title: editing !== null ? t('memUnsavedEdit') : undefined,
            onClick: retryLoad,
          }, t('memRefresh')),
        ]),
        h('div', { key: 'hint', className: 'ckctl-sa-head' },
          h('span', { className: 'ckctl-row-desc' }, t('memHint'))),
        h('div', { key: 'path', className: 'ckctl-sa-head' },
          h('span', { className: 'ckctl-row-desc ckctl-mem-path' },
            t('memPath', { path: data.path || 'memory.json' }))),
        typeof usage.scope === 'string' && usage.scope !== ''
          ? h('div', { key: 'scope', className: 'ckctl-sa-head' },
            h('span', { className: 'ckctl-row-desc' }, t('memScope', { scope: usage.scope })))
          : null,
        error === '' ? null : h('p', {
          key: 'error',
          className: 'ckctl-row-warn',
          role: 'alert',
          style: { padding: '0 10px', margin: 0 },
        }, error),
        notice === '' ? null : h('p', {
          key: 'notice',
          className: 'ckctl-row-desc',
          role: 'status',
          style: { padding: '0 10px', color: 'var(--dsw-alias-state-success-primary,#79d3a4)' },
        }, notice),
        h('div', { key: 'usage', className: 'ckctl-mem-usage' }, [
          h('span', { key: 'text', className: 'ckctl-row-desc' },
            t('memUsage', {
              entries: String(entries.length),
              maxEntries: String(maxEntries),
              sectionBytes: String(sectionBytes),
              maxSectionBytes: String(maxSectionBytes),
            })),
          h('span', { key: 'chars', className: 'ckctl-row-desc' },
            t('memChars', { chars: String(characters) })),
          h('span', { key: 'budget', className: 'ckctl-row-desc' },
            t('memBudget', {
              maxSectionBytes: String(maxSectionBytes),
            })),
          overBudget ? h('span', { key: 'over', className: 'ckctl-row-warn' }, t('memOverBudget', { maxSectionBytes: String(maxSectionBytes) })) : null,
          budgetFull && !overBudget
            ? h('span', { key: 'full', className: 'ckctl-row-warn' }, t('memBudgetFull', { maxSectionBytes: String(maxSectionBytes) }))
            : null,
          halfUsed && !budgetFull
            ? h('span', { key: 'half', className: 'ckctl-row-warn' }, t('memHalfBudget'))
            : null,
          atLimit
            ? h('span', { key: 'limit', className: 'ckctl-row-warn' }, t('memListFull', { maxEntries: String(maxEntries) }))
            : null,
          h('div', { key: 'bar', className: 'ckctl-mem-bar' },
            h('div', {
              className: `ckctl-mem-fill${overBudget ? ' ckctl-mem-fill-over' : halfUsed ? ' ckctl-mem-fill-warn' : ''}`,
              style: { width: `${percent}%` },
            })),
        ]),
        h('div', { key: 'add', className: 'ckctl-row ckctl-option-row' }, [
          h('div', { key: 'main', className: 'ckctl-row-main ckctl-mem-grow' }, [
            h('textarea', {
              key: 'input',
              className: 'ckctl-input ckctl-mem-input',
              rows: 2,
              value: draft,
              maxLength: entryLimit,
              placeholder: t('memAddPlaceholder', { max: String(entryLimit) }),
              'aria-label': t('memAddLabel'),
              disabled: blocked,
              onChange: event => setDraft(event.target.value),
              onKeyDown: onAddKeyDown,
            }),
            h('span', { key: 'count', className: 'ckctl-mem-meta' }, `${draft.length}/${entryLimit}`),
          ]),
          h('div', { key: 'actions', className: 'ckctl-row-actions' },
            h('button', {
              type: 'button',
              className: 'ckctl-btn ckctl-btn-primary',
              disabled: blocked || !canAdd,
              onClick: add,
            }, busy === 'save' ? t('saving') : t('memAdd'))),
        ]),
        entries.length === 0
          ? h('div', { key: 'empty', style: { padding: '8px 10px' } }, [
            h('p', { key: 'title', className: 'ckctl-row-desc', style: { margin: 0 } }, t('memEmpty')),
            h('p', { key: 'hint', className: 'ckctl-row-desc', style: { margin: '4px 0 0' } }, t('memEmptyHint')),
          ])
          : h('div', { key: 'entries', className: 'ckctl-mem-list', role: 'list' }, entries.map((entry) => {
            const isEditing = editing !== null && editing.id === entry.id
            const deleteConfirm = confirming === `delete:${entry.id}`
            return h('div', {
              key: entry.id,
              className: `ckctl-row ckctl-option-row${isEditing ? ' ckctl-mem-editing' : ''}`,
              role: 'listitem',
            }, [
              h('div', { key: 'main', className: 'ckctl-row-main ckctl-mem-grow' }, [
                h('span', { key: 'meta', className: 'ckctl-mem-meta' },
                  `${entry.id} · ${entry.date}${isEditing ? ` · ${editing.text.length}/${entryLimit}` : ''}`),
                isEditing
                  ? h('textarea', {
                    key: 'input',
                    className: 'ckctl-input ckctl-mem-input',
                    rows: 3,
                    value: editing.text,
                    maxLength: entryLimit,
                    'aria-label': t('memEditLabel', { id: entry.id }),
                    autoFocus: true,
                    disabled: blocked,
                    onChange: event => setEditing(current => current === null
                      ? null
                      : { ...current, text: event.target.value }),
                    onKeyDown: onEditKeyDown,
                  })
                  : h('span', { key: 'text', className: 'ckctl-mem-text' }, entry.text),
              ]),
              h('div', { key: 'actions', className: 'ckctl-row-actions' }, isEditing ? [
                h('button', {
                  key: 'save',
                  type: 'button',
                  className: 'ckctl-btn ckctl-btn-primary',
                  disabled: blocked || !editingChanged,
                  onClick: saveEdit,
                }, busy === 'update' ? t('saving') : t('memSave')),
                h('button', {
                  key: 'cancel',
                  type: 'button',
                  className: 'ckctl-btn',
                  disabled: blocked,
                  onClick: cancelEdit,
                }, t('memCancel')),
              ] : [
                h('button', {
                  key: 'edit',
                  type: 'button',
                  className: 'ckctl-btn',
                  disabled: blocked,
                  'aria-label': t('memEditEntry', { id: entry.id }),
                  onClick: () => beginEdit(entry),
                }, t('memEdit')),
                h('button', {
                  key: 'delete',
                  type: 'button',
                  className: 'ckctl-btn ckctl-mem-danger',
                  disabled: blocked,
                  'aria-label': deleteConfirm
                    ? t('memDeleteConfirmEntry', { id: entry.id })
                    : t('memDeleteEntry', { id: entry.id }),
                  onClick: () => deleteClick(entry),
                }, deleteConfirm ? t('memDeleteConfirm') : t('memDelete')),
              ]),
            ])
          })),
        h('div', { key: 'footer', className: 'ckctl-sa-footer' }, [
          h('button', {
            key: 'clear',
            type: 'button',
            className: 'ckctl-btn ckctl-mem-danger',
            disabled: blocked,
            onClick: () => clearClick(false),
          }, clearLabel),
          typeof onDisable === 'function'
            ? h('button', {
              key: 'clear-disable',
              type: 'button',
              className: 'ckctl-btn ckctl-mem-danger',
              disabled: blocked,
              onClick: () => clearClick(true),
            }, clearDisableLabel)
            : null,
        ]),
      ])
    }

    return {
      inject: ['slots', 'layout', 'locale'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, { en: DICT.en, zh: DICT.zh }))

        const t = ctx.locale.bind(NS)
        const PanelView = () => h(Panel, { t })
        const label = () => t('title')

        ctx.slots.inject('main', () => ctx.slots.register({
          name: 'main',
          key: PANEL_KEY,
          locale: NS,
        }, PanelView))
        ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
          name: 'sidebar.panellist',
          id: PANEL_KEY,
          order: 25,
          label,
          locale: NS,
        }, PanelIcon))
      },
    }
  },
})
