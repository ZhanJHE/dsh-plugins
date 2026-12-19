/**
 * Browser half of `session-export`.
 *
 * Adds the "导出会话" button at the left of the Session header utilities.
 * Choosing Markdown or long image fetches the complete export document from
 * the Host route, formats it in the active locale, and writes the result to
 * the system clipboard. Rendering and clipboard work stay inside the browser;
 * nothing is written back to the Session or to disk.
 */

window.__ModuleLoader__.load({
  id: '@local/session-export',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useState, useEffect, useRef } = React

    const NS = 'session-export'
    const EXPORT_ROUTE = '/ck-suite/session-export'
    const SUMMARY_ROUTE = '/ck-suite/session-summary'
    const CHANGES_ROUTE = 'api/changes.summary'
    const MODEL_VERSION = 1
    const IMAGE_WIDTH = 800
    const MAX_CANVAS_SIDE = 30000
    const MAX_CANVAS_AREA = 160000000
    const TOAST_DURATION_MS = 4000

    const DICT = {
      zh: {
        exportSession: '导出会话',
        exportBusy: '导出中…',
        menuLabel: '导出会话选项',
        menuMarkdown: '导出会话正文为Markdown',
        menuImage: '导出会话正文为长图片',
        menuSummaryCopy: '复制交接摘要（Markdown）',
        menuSummarySave: '保存交接文件并显示路径',
        toastMarkdown: '会话正文已导出为 Markdown',
        toastImage: '会话正文已导出为长图',
        toastSummaryCopied: '交接摘要已复制到剪贴板',
        toastSummarySaved: '交接文件已保存：{path}',
        errorSummary: '无法生成会话摘要，请稍后重试',
        errorSummaryUnavailable: '会话摘要功能未启用或不可用',
        errorRead: '无法读取会话，请稍后重试',
        errorEmpty: '当前会话没有可导出的内容',
        errorTooLarge: '会话内容过长，无法生成单张长图，请改用 Markdown 导出',
        errorRender: '长图生成失败，请稍后重试',
        errorClipboard: '无法写入剪贴板，请检查剪贴板权限后重试',
        untitled: '未命名会话',
        exportedAtLine: '导出时间：{value}',
        cwdLine: '工作目录：{value}',
        roleUser: '用户',
        roleAssistant: '助手',
        turnCompleted: '已完成',
        turnCompletedIn: '已完成，用时 ',
        turnStopped: '已停止',
        turnFailed: '处理失败',
        turnOpen: '进行中',
        durationHour: '小时',
        durationMinute: '分',
        durationSecond: '秒',
        changesTitle: '已编辑 {count} 个文件',
        changesAdded: '+{count}',
        changesDeleted: '-{count}',
        changesBinary: '二进制',
        changesOversized: '过大',
      },
      en: {
        exportSession: 'Export conversation',
        exportBusy: 'Exporting…',
        menuLabel: 'Export conversation options',
        menuMarkdown: 'Export conversation body as Markdown',
        menuImage: 'Export conversation body as a long image',
        menuSummaryCopy: 'Copy handoff summary (Markdown)',
        menuSummarySave: 'Save handoff file and show path',
        toastMarkdown: 'Conversation body exported as Markdown',
        toastImage: 'Conversation body exported as a long image',
        toastSummaryCopied: 'Handoff summary copied to the clipboard',
        toastSummarySaved: 'Handoff file saved: {path}',
        errorSummary: 'Could not generate the session summary. Try again.',
        errorSummaryUnavailable: 'Session summary is disabled or unavailable.',
        errorRead: 'Could not read the conversation. Try again.',
        errorEmpty: 'There is nothing to export in this conversation.',
        errorTooLarge: 'This conversation is too long for one image. Export it as Markdown instead.',
        errorRender: 'Could not render the long image. Try again.',
        errorClipboard: 'Could not write to the clipboard. Check clipboard permission and try again.',
        untitled: 'Untitled conversation',
        exportedAtLine: 'Exported: {value}',
        cwdLine: 'Workspace: {value}',
        roleUser: 'User',
        roleAssistant: 'Assistant',
        turnCompleted: 'Completed',
        turnCompletedIn: 'Completed in ',
        turnStopped: 'Stopped',
        turnFailed: 'Failed',
        turnOpen: 'In progress',
        durationHour: 'h ',
        durationMinute: 'm ',
        durationSecond: 's',
        changesTitle: 'Edited {count} files',
        changesAdded: '+{count}',
        changesDeleted: '-{count}',
        changesBinary: 'binary',
        changesOversized: 'too large',
      },
    }

    class ExportError extends Error {
      constructor(code) {
        super(code)
        this.name = 'ExportError'
        this.code = code
      }
    }

    function isObject(value) {
      return value !== null && typeof value === 'object' && !Array.isArray(value)
    }

    function abortError() {
      const error = new Error('Aborted')
      error.name = 'AbortError'
      return error
    }

    function makeTranslator(lang) {
      const dict = lang === 'zh' ? DICT.zh : DICT.en
      return function translate(key, vars) {
        let text = dict[key] ?? DICT.en[key] ?? key
        if (vars !== undefined && vars !== null) {
          text = text.replace(/\{(\w+)\}/gu, (match, name) => (
            vars[name] === undefined ? match : String(vars[name])
          ))
        }
        return text
      }
    }

    function langOf(ctx) {
      try {
        const snapshot = typeof ctx.locale.getLocale === 'function'
          ? ctx.locale.getLocale()
          : ctx.locale.getSnapshot()
        const id = String((snapshot && snapshot.id) || '')
        return id.toLowerCase().startsWith('zh') ? 'zh' : 'en'
      } catch {
        return 'zh'
      }
    }

    function pad2(value) {
      return String(value).padStart(2, '0')
    }

    function formatTimestamp(value) {
      const date = value instanceof Date ? value : new Date(value)
      if (Number.isNaN(date.getTime())) return ''
      return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())} ${pad2(date.getHours())}:${pad2(date.getMinutes())}`
    }

    function formatDuration(durationMs, t) {
      const safe = typeof durationMs === 'number' && Number.isFinite(durationMs) ? Math.max(0, durationMs) : 0
      const total = Math.floor(safe / 1000)
      const hours = Math.floor(total / 3600)
      const minutes = Math.floor(total / 60) % 60
      const seconds = total % 60
      const parts = []
      if (hours > 0) parts.push(`${hours}${t('durationHour')}`)
      if (total >= 60) parts.push(`${minutes}${t('durationMinute')}`)
      parts.push(`${seconds}${t('durationSecond')}`)
      return parts.join('')
    }

    function turnStatusLabel(turn, t) {
      if (turn.status === 'open') return t('turnOpen')
      if (turn.status === 'stopped') return t('turnStopped')
      if (turn.status === 'failed') return t('turnFailed')
      if (turn.status === 'none') return ''
      if (turn.status === 'completed') {
        if (typeof turn.durationMs === 'number' && Number.isFinite(turn.durationMs)) {
          return t('turnCompletedIn') + formatDuration(turn.durationMs, t)
        }
        return t('turnCompleted')
      }
      return t('turnCompleted')
    }

    function normalizeChanges(value) {
      if (!isObject(value) || !Array.isArray(value.files)) return null
      const files = []
      let sumAdded = 0
      let sumDeleted = 0
      for (const file of value.files) {
        if (!isObject(file)) continue
        const path = typeof file.display === 'string' && file.display.trim() !== ''
          ? file.display.trim()
          : typeof file.path === 'string' ? file.path.trim() : ''
        if (path === '') continue
        const added = Number.isSafeInteger(file.added) && file.added >= 0 ? file.added : 0
        const deleted = Number.isSafeInteger(file.deleted) && file.deleted >= 0 ? file.deleted : 0
        sumAdded += added
        sumDeleted += deleted
        files.push({
          path,
          added,
          deleted,
          binary: file.binary === true,
          oversized: file.oversized === true,
        })
      }
      if (files.length === 0) return null
      const total = Number.isSafeInteger(value.total) && value.total >= files.length ? value.total : files.length
      const added = Number.isSafeInteger(value.added) && value.added >= 0 ? value.added : sumAdded
      const deleted = Number.isSafeInteger(value.deleted) && value.deleted >= 0 ? value.deleted : sumDeleted
      return { total, added, deleted, files }
    }

    function buildView(document, changesBySeq, options = {}) {
      const now = options.now instanceof Date ? options.now : new Date()
      const t = typeof options.t === 'function' ? options.t : makeTranslator('zh')
      const turns = []
      for (const turn of document.turns) {
        const messages = []
        for (const message of turn.messages) {
          if (message.role === 'user' || message.role === 'assistant') {
            messages.push({ role: message.role, text: message.text })
          }
        }
        const rawChanges = turn.changesSeq !== null && changesBySeq instanceof Map
          ? changesBySeq.get(turn.changesSeq) ?? null
          : null
        const changes = rawChanges === null
          ? null
          : {
              title: t('changesTitle', { count: rawChanges.total }),
              totals: [
                { text: t('changesAdded', { count: rawChanges.added }), tone: 'add' },
                { text: t('changesDeleted', { count: rawChanges.deleted }), tone: 'del' },
              ],
              files: rawChanges.files.map(file => ({
                path: file.path,
                stat: file.binary ? t('changesBinary')
                  : file.oversized ? t('changesOversized')
                    : `${t('changesAdded', { count: file.added })} ${t('changesDeleted', { count: file.deleted })}`,
              })),
            }
        if (messages.length === 0 && changes === null && turn.status !== 'failed' && turn.status !== 'stopped') continue
        const loose = turn.turn === null || turn.status === 'none'
        const statusLabel = loose ? '' : turnStatusLabel(turn, t)
        turns.push({ statusLabel, messages, changes })
      }
      const exportedAt = formatTimestamp(now)
      const meta = []
      if (exportedAt !== '') meta.push(t('exportedAtLine', { value: exportedAt }))
      if (typeof document.session.cwd === 'string' && document.session.cwd.trim() !== '') {
        meta.push(t('cwdLine', { value: document.session.cwd }))
      }
      const title = String(document.session.title ?? '').replace(/\s+/gu, ' ').trim() || t('untitled')
      return {
        title,
        meta,
        roles: { user: t('roleUser'), assistant: t('roleAssistant') },
        turns,
      }
    }

    function quoteMarkdown(text) {
      return String(text).split(/\r?\n/gu).map(line => (line === '' ? '>' : `> ${line}`)).join('\n')
    }

    function inlineCodeMarkdown(value) {
      const text = String(value)
      let longest = 0
      for (const match of text.matchAll(/`+/gu)) longest = Math.max(longest, match[0].length)
      const fence = '`'.repeat(longest + 1)
      const pad = text.startsWith('`') || text.endsWith('`') || /^\s|\s$/u.test(text) ? ' ' : ''
      return `${fence}${pad}${text}${pad}${fence}`
    }

    function changesMarkdown(changes) {
      const totals = changes.totals.map(item => item.text).join(' ')
      const lines = [`**${changes.title} ${totals}**`, '']
      for (const file of changes.files) lines.push(`- ${inlineCodeMarkdown(file.path)} ${file.stat}`)
      return lines.join('\n')
    }

    function buildMarkdown(view) {
      const blocks = []
      blocks.push(`# ${view.title}`)
      if (view.meta.length > 0) blocks.push(view.meta.map(line => `- ${line}`).join('\n'))
      for (const turn of view.turns) {
        const sections = []
        let statusPending = turn.statusLabel !== ''
        const startAssistant = () => {
          const section = { role: 'assistant', parts: [] }
          if (statusPending) {
            section.parts.push(`**${turn.statusLabel}**`)
            statusPending = false
          }
          return section
        }
        let current = null
        // Keep the durable message order. A steer message inside a running
        // turn must stay between the assistant replies it preceded.
        for (const message of turn.messages) {
          if (message.role === 'user') {
            if (current === null || current.role !== 'user') {
              current = { role: 'user', parts: [] }
              sections.push(current)
            }
            current.parts.push(quoteMarkdown(message.text))
          } else {
            if (current === null || current.role !== 'assistant') {
              current = startAssistant()
              sections.push(current)
            }
            current.parts.push(message.text.trim())
          }
        }
        if (turn.changes !== null) {
          if (current === null || current.role !== 'assistant') {
            current = startAssistant()
            sections.push(current)
          }
          current.parts.push(changesMarkdown(turn.changes))
        }
        if (statusPending) {
          // A turn can end in a failed/stopped state without any assistant text.
          sections.push(startAssistant())
        }
        for (const section of sections) {
          const role = section.role === 'user' ? view.roles.user : view.roles.assistant
          blocks.push(`## ${role}\n\n${section.parts.join('\n\n')}`)
        }
      }
      return `${blocks.join('\n\n').trimEnd()}\n`
    }

    const SANS_FONT = '"Segoe UI", "Microsoft YaHei UI", "Microsoft YaHei", "PingFang SC", "Hiragino Sans GB", "Noto Sans CJK SC", Arial, sans-serif'
    const MONO_FONT = '"Cascadia Code", Consolas, "SFMono-Regular", "Courier New", monospace'

    function fontOf(weight, size, family = SANS_FONT) {
      return `${weight} ${size}px ${family}`
    }

    const COLORS = {
      white: 'rgb(255, 255, 255)',
      heading: 'rgb(17, 24, 39)',
      text: 'rgb(36, 41, 47)',
      dark: 'rgb(31, 41, 55)',
      status: 'rgb(75, 85, 99)',
      muted: 'rgb(107, 114, 128)',
      quote: 'rgb(87, 96, 106)',
      border: 'rgb(229, 231, 235)',
      userBg: 'rgb(245, 248, 255)',
      userAccent: 'rgb(147, 197, 253)',
      codeBg: 'rgb(246, 248, 250)',
      code: 'rgb(31, 35, 40)',
      path: 'rgb(55, 65, 81)',
      tableHeadBg: 'rgb(246, 248, 250)',
      tableBorder: 'rgb(208, 215, 222)',
      changesBg: 'rgb(249, 250, 251)',
      add: 'rgb(26, 127, 55)',
      del: 'rgb(207, 34, 46)',
    }

    const TYPE = {
      title: { font: fontOf(700, 30), lineHeight: 39, color: COLORS.heading },
      meta: { font: fontOf(400, 13), lineHeight: 24.05, color: COLORS.muted },
      role: { font: fontOf(700, 12), lineHeight: 18, color: COLORS.muted },
      body: { font: fontOf(400, 16), lineHeight: 27.2, color: COLORS.text },
      status: { font: fontOf(600, 13.5), lineHeight: 20.25, color: COLORS.status },
      headings: [
        null,
        { font: fontOf(700, 24), lineHeight: 33.6, color: COLORS.heading },
        { font: fontOf(700, 21), lineHeight: 29.4, color: COLORS.heading },
        { font: fontOf(700, 18), lineHeight: 25.2, color: COLORS.heading },
        { font: fontOf(700, 16), lineHeight: 22.4, color: COLORS.heading },
        { font: fontOf(700, 15), lineHeight: 21, color: COLORS.heading },
        { font: fontOf(700, 15), lineHeight: 21, color: COLORS.heading },
      ],
      code: { font: fontOf(400, 13.5, MONO_FONT), lineHeight: 20.9, color: COLORS.code },
      changesTitle: { font: fontOf(700, 14), lineHeight: 22.4, color: COLORS.dark },
      changesTotalAdd: { font: fontOf(600, 14), lineHeight: 22.4, color: COLORS.add },
      changesTotalDel: { font: fontOf(600, 14), lineHeight: 22.4, color: COLORS.del },
      path: { font: fontOf(400, 13.5, MONO_FONT), lineHeight: 20.9, color: COLORS.path },
      stat: { font: fontOf(400, 13.5), lineHeight: 20.9, color: COLORS.muted },
      tableHead: { font: fontOf(600, 14), lineHeight: 21.7, color: COLORS.heading },
      tableBody: { font: fontOf(400, 14), lineHeight: 21.7, color: COLORS.text },
      listMarker: { font: fontOf(400, 16), lineHeight: 27.2, color: COLORS.text },
    }

    /**
     * Turn inline Markdown into the plain visible text it renders. Markers
     * disappear; labels of links and alt text of images remain; code spans
     * keep their literal content. Raw HTML is kept as literal text rather
     * than interpreted, so the image renderer never executes or injects it.
     */
    function stripInlineMarkdown(source) {
      const text = String(source ?? '')
      const out = []
      let i = 0
      while (i < text.length) {
        const ch = text[i]
        if (ch === '\\' && i + 1 < text.length) {
          out.push(text[i + 1])
          i += 2
          continue
        }
        if (ch === '`') {
          let ticks = 1
          while (text[i + ticks] === '`') ticks += 1
          const marker = '`'.repeat(ticks)
          const end = text.indexOf(marker, i + ticks)
          if (end >= 0) {
            let code = text.slice(i + ticks, end)
            if (code.length >= 2 && code.startsWith(' ') && code.endsWith(' ') && code.trim() !== '') {
              code = code.slice(1, -1)
            }
            out.push(code)
            i = end + ticks
            continue
          }
        }
        if (ch === '!' && text[i + 1] === '[') {
          const close = text.indexOf(']', i + 2)
          if (close >= 0 && text[close + 1] === '(') {
            const end = findClosingParen(text, close + 2)
            if (end >= 0) {
              out.push(stripInlineMarkdown(text.slice(i + 2, close)))
              i = end + 1
              continue
            }
          }
        }
        if (ch === '[') {
          const close = text.indexOf(']', i + 1)
          if (close >= 0 && text[close + 1] === '(') {
            const end = findClosingParen(text, close + 2)
            if (end >= 0) {
              out.push(stripInlineMarkdown(text.slice(i + 1, close)))
              i = end + 1
              continue
            }
          }
        }
        if (ch === '<') {
          const auto = /^<((?:https?:\/\/|mailto:)[^>\s]+)>/u.exec(text.slice(i))
          if (auto !== null) {
            out.push(auto[1])
            i += auto[0].length
            continue
          }
        }
        if ((ch === '*' && text[i + 1] === '*') || (ch === '_' && text[i + 1] === '_')) {
          const marker = ch + ch
          const end = text.indexOf(marker, i + 2)
          if (end > i + 2) {
            out.push(stripInlineMarkdown(text.slice(i + 2, end)))
            i = end + 2
            continue
          }
        }
        if (ch === '~' && text[i + 1] === '~') {
          const end = text.indexOf('~~', i + 2)
          if (end > i + 2) {
            out.push(stripInlineMarkdown(text.slice(i + 2, end)))
            i = end + 2
            continue
          }
        }
        if (ch === '*' || ch === '_') {
          const wordNeighbor = ch === '_' && /[A-Za-z0-9]/u.test(text[i - 1] ?? '') && /[A-Za-z0-9]/u.test(text[i + 1] ?? '')
          if (!wordNeighbor) {
            const end = text.indexOf(ch, i + 1)
            if (end > i + 1 && !/\s/u.test(text[i + 1]) && !/\s/u.test(text[end - 1])
              && !(ch === '*' && text[end + 1] === '*') && !(ch === '_' && text[end + 1] === '_')) {
              out.push(stripInlineMarkdown(text.slice(i + 1, end)))
              i = end + 1
              continue
            }
          }
        }
        out.push(ch)
        i += 1
      }
      return out.join('')
    }

    function findClosingParen(text, start) {
      let depth = 1
      for (let i = start; i < text.length; i += 1) {
        const ch = text[i]
        if (ch === '\\') {
          i += 1
        } else if (ch === '(') {
          depth += 1
        } else if (ch === ')') {
          depth -= 1
          if (depth === 0) return i
        }
      }
      return -1
    }

    function splitTableRow(line) {
      let value = line.trim()
      if (value.startsWith('|')) value = value.slice(1)
      if (value.endsWith('|')) value = value.slice(0, -1)
      return value.split(/(?<!\\)\|/gu).map(cell => cell.replace(/\\\|/gu, '|').trim())
    }

    function isTableSeparator(line) {
      if (!line.includes('-')) return false
      const cells = splitTableRow(line)
      return cells.length > 0 && cells.every(cell => /^:?-{3,}:?$/u.test(cell))
    }

    function isTableStart(lines, index) {
      if (index + 1 >= lines.length) return false
      if (!lines[index].includes('|')) return false
      if (!isTableSeparator(lines[index + 1])) return false
      const header = splitTableRow(lines[index])
      const separator = splitTableRow(lines[index + 1])
      return header.length > 1 && header.length === separator.length
    }

    function startsBlock(lines, index) {
      const line = lines[index]
      if (line === undefined) return false
      if (/^\s{0,3}(`{3,}|~{3,})/u.test(line)) return true
      if (/^\s{0,3}#{1,6}\s+/u.test(line)) return true
      if (/^\s{0,3}([-*_])(?:\s*\1){2,}\s*$/u.test(line)) return true
      if (/^\s{0,3}>\s?/u.test(line)) return true
      if (/^\s{0,3}(?:[-+*]|\d+[.)])\s+/u.test(line)) return true
      if (isTableStart(lines, index)) return true
      return false
    }

    /**
     * Parse the Markdown subset the conversation UI writes into layout blocks.
     * The image renderer draws these blocks on Canvas directly, so no DOM or
     * SVG rasterization (and no third-party library) is involved.
     */
    function parseMarkdownBlocks(source) {
      const lines = String(source ?? '').replace(/\r\n?/gu, '\n').split('\n')
      const blocks = []
      let i = 0
      while (i < lines.length) {
        const line = lines[i]
        if (line.trim() === '') {
          i += 1
          continue
        }
        const fence = /^\s{0,3}(`{3,}|~{3,})/u.exec(line)
        if (fence !== null) {
          const marker = fence[1][0]
          const minimum = fence[1].length
          i += 1
          const body = []
          while (i < lines.length) {
            const close = /^\s{0,3}(`{3,}|~{3,})\s*$/u.exec(lines[i])
            if (close !== null && close[1][0] === marker && close[1].length >= minimum) {
              i += 1
              break
            }
            body.push(lines[i])
            i += 1
          }
          blocks.push({ type: 'code', text: body.join('\n') })
          continue
        }
        const heading = /^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/u.exec(line)
        if (heading !== null) {
          blocks.push({ type: 'heading', level: heading[1].length, text: heading[2] })
          i += 1
          continue
        }
        if (/^\s{0,3}([-*_])(?:\s*\1){2,}\s*$/u.test(line)) {
          blocks.push({ type: 'hr' })
          i += 1
          continue
        }
        if (isTableStart(lines, i)) {
          const header = splitTableRow(lines[i])
          const separators = splitTableRow(lines[i + 1])
          const aligns = separators.map(cell => (
            cell.startsWith(':') && cell.endsWith(':') ? 'center' : cell.endsWith(':') ? 'right' : 'left'
          ))
          i += 2
          const rows = []
          while (i < lines.length && lines[i].trim() !== '' && lines[i].includes('|')) {
            rows.push(splitTableRow(lines[i]))
            i += 1
          }
          blocks.push({ type: 'table', header, aligns, rows })
          continue
        }
        if (/^\s{0,3}>\s?/u.test(line)) {
          const inner = []
          while (i < lines.length) {
            const quoted = /^\s{0,3}>\s?(.*)$/u.exec(lines[i])
            if (quoted !== null) {
              inner.push(quoted[1])
              i += 1
              continue
            }
            if (lines[i].trim() === '' && i + 1 < lines.length && /^\s{0,3}>/u.test(lines[i + 1])) {
              inner.push('')
              i += 1
              continue
            }
            break
          }
          blocks.push({ type: 'quote', blocks: parseMarkdownBlocks(inner.join('\n')) })
          continue
        }
        const firstList = /^\s{0,3}([-+*]|\d+[.)])\s+/u.exec(line)
        if (firstList !== null) {
          const ordered = /^\d/u.test(firstList[1])
          const items = []
          const itemMeta = []
          const indents = []
          const baseIndent = /^\s*/u.exec(line)[0].length
          while (i < lines.length) {
            const current = lines[i]
            const marker = /^(\s*)([-+*]|\d+[.)])\s+(.*)$/u.exec(current)
            if (marker !== null) {
              const indent = marker[1].replace(/\t/gu, '  ').length
              if (indent < baseIndent) break
              while (indents.length > 0 && indent < indents[indents.length - 1]) indents.pop()
              if (indents.length === 0 || indent > indents[indents.length - 1]) indents.push(indent)
              const token = marker[2]
              const orderedItem = /^\d/u.test(token)
              const number = orderedItem ? Number.parseInt(token, 10) : null
              items.push(marker[3])
              itemMeta.push({
                level: Math.max(0, indents.indexOf(indent)),
                marker: orderedItem ? 'ordered' : 'bullet',
                number,
                delimiter: orderedItem ? token.slice(-1) : '',
              })
              i += 1
              continue
            }
            if (current.trim() === '') {
              let j = i + 1
              while (j < lines.length && lines[j].trim() === '') j += 1
              if (j < lines.length && /^\s*(?:[-+*]|\d+[.)])\s+/u.test(lines[j])) {
                i = j
                continue
              }
              break
            }
            if (items.length > 0 && (/^\s{2,}\S/u.test(current) || !startsBlock(lines, i))) {
              items[items.length - 1] += `\n${current.trim()}`
              i += 1
              continue
            }
            break
          }
          blocks.push({ type: 'list', ordered, items, itemMeta })
          continue
        }
        const paragraph = [lines[i].trim()]
        i += 1
        while (i < lines.length && lines[i].trim() !== '' && !startsBlock(lines, i)) {
          paragraph.push(lines[i].trim())
          i += 1
        }
        blocks.push({ type: 'paragraph', text: paragraph.join('\n') })
      }
      return blocks
    }

    function isCjkBreakChar(ch) {
      return /[\u2E80-\uA4CF\uAC00-\uD7A3\uF900-\uFAFF\uFE30-\uFE4F\uFF00-\uFF60\uFFE0-\uFFE6\u3000-\u303F]/u.test(ch)
    }

    /**
     * Greedy line wrapping over a measured Canvas font. Words stay together
     * where possible, CJK characters may break anywhere, and a token wider
     * than the line is split by code point so no text disappears.
     */
    function wrapPlainText(text, maxWidth, fontSpec, measure, preserveWhitespace = false) {
      const lines = []
      const safeWidth = Math.max(1, maxWidth)
      const paragraphs = String(text ?? '').replace(/\r\n?/gu, '\n').split('\n')
      for (const paragraph of paragraphs) {
        if (paragraph === '') {
          lines.push('')
          continue
        }
        const chars = Array.from(paragraph)
        if (preserveWhitespace) {
          let current = ''
          for (const ch of chars) {
            const candidate = current + ch
            if (current !== '' && measure(candidate, fontSpec) > safeWidth) {
              lines.push(current)
              current = ch
            } else {
              current = candidate
            }
          }
          lines.push(current)
          continue
        }
        const units = []
        let k = 0
        while (k < chars.length) {
          const ch = chars[k]
          if (ch === ' ' || ch === '\t') {
            while (k < chars.length && (chars[k] === ' ' || chars[k] === '\t')) k += 1
            units.push({ kind: 'space' })
            continue
          }
          if (isCjkBreakChar(ch)) {
            units.push({ kind: 'char', text: ch })
            k += 1
            continue
          }
          let word = ''
          while (k < chars.length) {
            const c = chars[k]
            if (c === ' ' || c === '\t' || isCjkBreakChar(c)) break
            word += c
            k += 1
          }
          units.push({ kind: 'word', text: word })
        }
        let line = ''
        const flush = () => {
          lines.push(line.replace(/\s+$/u, ''))
          line = ''
        }
        for (const unit of units) {
          if (unit.kind === 'space') {
            if (line !== '') line += ' '
            continue
          }
          const piece = unit.text
          const candidate = line + piece
          if (measure(candidate, fontSpec) <= safeWidth) {
            line = candidate
            continue
          }
          if (line !== '') flush()
          if (measure(piece, fontSpec) <= safeWidth) {
            line = piece
            continue
          }
          let rest = piece
          while (rest !== '') {
            const restChars = Array.from(rest)
            let take = 1
            let best = restChars[0]
            while (take < restChars.length) {
              const next = restChars.slice(0, take + 1).join('')
              if (measure(next, fontSpec) > safeWidth) break
              take += 1
              best = next
            }
            const remaining = restChars.slice(take).join('')
            if (remaining === '') {
              line = best
              break
            }
            lines.push(best)
            rest = remaining
            line = ''
          }
        }
        lines.push(line.replace(/\s+$/u, ''))
      }
      return lines.length > 0 ? lines : ['']
    }

    function makeTextOp(text, x, y, style, color) {
      return { kind: 'text', text, x, y, lineHeight: style.lineHeight, font: style.font, color: color ?? style.color }
    }

    function drawWrappedText(ops, text, x, y, maxWidth, style, measure, color, preserveWhitespace = false) {
      const lines = wrapPlainText(text, maxWidth, style.font, measure, preserveWhitespace)
      let cursor = y
      for (const line of lines) {
        if (line !== '') ops.push(makeTextOp(line, x, cursor, style, color))
        cursor += style.lineHeight
      }
      return cursor
    }

    function layoutChangesBlock(changes, x, width, top, measure, ops) {
      const padX = 16
      const padY = 13
      const innerX = x + padX
      const innerW = width - padX * 2
      const titleFont = TYPE.changesTitle.font
      const titleLines = wrapPlainText(changes.title, innerW, titleFont, measure)
      const totals = changes.totals.map(item => ({
        text: item.text,
        marginLeft: item.tone === 'add' ? 8 : 6,
        style: item.tone === 'add' ? TYPE.changesTotalAdd : TYPE.changesTotalDel,
      }))
      const totalsWidth = totals.reduce((sum, item) => sum + item.marginLeft + measure(item.text, item.style.font), 0)
      const titleLineWidth = measure(titleLines[0], titleFont)
      const totalsOnTitleLine = titleLines.length === 1 && titleLineWidth + totalsWidth <= innerW
      const titleBlockHeight = titleLines.length * TYPE.changesTitle.lineHeight
        + (totalsOnTitleLine ? 0 : TYPE.changesTitle.lineHeight)
      const firstRowTop = top + padY + titleBlockHeight + 8
      const rows = []
      let cy = firstRowTop
      for (const file of changes.files) {
        const statW = measure(file.stat, TYPE.stat.font)
        const pathW = Math.max(60, innerW - statW - 16)
        const pathLines = wrapPlainText(file.path, pathW, TYPE.path.font, measure)
        const rowHeight = Math.max(1, pathLines.length) * TYPE.path.lineHeight + 10
        rows.push({ top: cy, pathLines, stat: file.stat, statW })
        cy += rowHeight
      }
      const boxHeight = cy + padY - top
      ops.push({ kind: 'rect', x, y: top, w: width, h: boxHeight, fill: COLORS.changesBg, radius: 10, stroke: COLORS.border })

      let ty = top + padY
      for (const line of titleLines) {
        if (line !== '') ops.push(makeTextOp(line, innerX, ty, TYPE.changesTitle))
        ty += TYPE.changesTitle.lineHeight
      }
      let tx
      if (totalsOnTitleLine) {
        tx = innerX + titleLineWidth
        ty = top + padY
      } else {
        tx = innerX
        ty = top + padY + TYPE.changesTitle.lineHeight * titleLines.length
      }
      for (const item of totals) {
        tx += item.marginLeft
        ops.push(makeTextOp(item.text, tx, ty, item.style))
        tx += measure(item.text, item.style.font)
      }

      for (let index = 0; index < rows.length; index += 1) {
        const row = rows[index]
        if (index > 0) {
          ops.push({ kind: 'line', x1: innerX, y1: row.top, x2: innerX + innerW, y2: row.top, color: COLORS.border, width: 1, dash: [4, 4] })
        }
        let py = row.top + 5
        for (const line of row.pathLines) {
          if (line !== '') ops.push(makeTextOp(line, innerX, py, TYPE.path, COLORS.path))
          py += TYPE.path.lineHeight
        }
        if (row.stat !== '') {
          ops.push(makeTextOp(row.stat, innerX + innerW - row.statW, row.top + 5, TYPE.stat, COLORS.muted))
        }
      }
      return top + boxHeight
    }

    function layoutMarkdownBlocks(blocks, x, width, startY, measure, ops, textColor) {
      const bodyColor = textColor ?? COLORS.text
      let y = startY
      for (let index = 0; index < blocks.length; index += 1) {
        const block = blocks[index]
        if (block.type === 'heading') {
          const style = TYPE.headings[block.level] ?? TYPE.headings[6]
          if (index > 0) y += 12
          y = drawWrappedText(ops, stripInlineMarkdown(block.text), x, y, width, style, measure, textColor)
          y += 10
          continue
        }
        if (block.type === 'paragraph') {
          const text = stripInlineMarkdown(block.text)
          const style = textColor === undefined ? TYPE.body : { ...TYPE.body, color: textColor }
          y = drawWrappedText(ops, text, x, y, width, style, measure, textColor)
          y += 12
          continue
        }
        if (block.type === 'code') {
          const innerW = width - 32
          const lines = []
          for (const raw of block.text.split('\n')) {
            const expanded = raw.replace(/\t/gu, '  ')
            lines.push(...wrapPlainText(expanded, innerW, TYPE.code.font, measure, true))
          }
          const boxHeight = 28 + Math.max(1, lines.length) * TYPE.code.lineHeight
          ops.push({ kind: 'rect', x, y, w: width, h: boxHeight, fill: COLORS.codeBg, radius: 8, stroke: COLORS.border })
          let cy = y + 14
          for (const line of lines) {
            if (line !== '') ops.push(makeTextOp(line, x + 16, cy, TYPE.code))
            cy += TYPE.code.lineHeight
          }
          y += boxHeight + 14
          continue
        }
        if (block.type === 'list') {
          for (let itemIndex = 0; itemIndex < block.items.length; itemIndex += 1) {
            let item = block.items[itemIndex].replace(/^\[([ xX])\]\s+/u, (match, mark) => (
              mark.toLowerCase() === 'x' ? '☑ ' : '☐ '
            ))
            item = stripInlineMarkdown(item)
            const meta = block.itemMeta?.[itemIndex] ?? {
              level: 0,
              marker: block.ordered ? 'ordered' : 'bullet',
              number: itemIndex + 1,
              delimiter: '.',
            }
            const depth = Math.max(0, Math.min(6, Number(meta.level) || 0))
            const indent = 24 + depth * 18
            const lines = wrapPlainText(item, Math.max(40, width - indent), TYPE.body.font, measure)
            const marker = meta.marker === 'ordered'
              ? `${Number.isFinite(meta.number) ? meta.number : itemIndex + 1}${meta.delimiter || '.'}`
              : '•'
            ops.push(makeTextOp(marker, x + depth * 18, y, TYPE.listMarker, bodyColor))
            let cy = y
            for (const line of lines) {
              if (line !== '') ops.push(makeTextOp(line, x + indent, cy, TYPE.body, bodyColor))
              cy += TYPE.body.lineHeight
            }
            y = cy + 4
          }
          y += 8
          continue
        }
        if (block.type === 'quote') {
          const barTop = y
          y = layoutMarkdownBlocks(block.blocks, x + 17, Math.max(40, width - 17), y, measure, ops, COLORS.quote)
          ops.push({ kind: 'rect', x, y: barTop, w: 3, h: Math.max(8, y - barTop), fill: COLORS.tableBorder })
          y += 12
          continue
        }
        if (block.type === 'hr') {
          y += 16
          ops.push({ kind: 'line', x1: x, y1: y, x2: x + width, y2: y, color: COLORS.border, width: 1 })
          y += 16
          continue
        }
        if (block.type === 'table') {
          const cols = block.header.length
          const headTexts = block.header.map(cell => stripInlineMarkdown(cell))
          const rowTexts = block.rows.map(row => Array.from({ length: cols }, (_, c) => stripInlineMarkdown(row[c] ?? '')))
          const padX = 10
          const padY = 7
          const natural = []
          for (let c = 0; c < cols; c += 1) {
            let maxW = measure(headTexts[c], TYPE.tableHead.font)
            for (const row of rowTexts) maxW = Math.max(maxW, measure(row[c], TYPE.tableBody.font))
            natural.push(Math.min(width * 0.6, Math.max(56, maxW + padX * 2)))
          }
          const naturalSum = natural.reduce((sum, value) => sum + value, 0)
          let colWidths
          if (naturalSum <= width) {
            const extra = width - naturalSum
            colWidths = natural.map(value => value + extra * (value / naturalSum))
          } else {
            colWidths = natural.map(value => value * width / naturalSum)
          }
          const colX = []
          let cursorX = x
          for (const colWidth of colWidths) {
            colX.push(cursorX)
            cursorX += colWidth
          }
          const headLines = headTexts.map((value, c) => wrapPlainText(
            value, Math.max(12, colWidths[c] - padX * 2), TYPE.tableHead.font, measure,
          ))
          const rowLayouts = rowTexts.map(row => row.map((value, c) => wrapPlainText(
            value, Math.max(12, colWidths[c] - padX * 2), TYPE.tableBody.font, measure,
          )))
          const textLines = (value) => Math.max(1, ...value.map(lines => lines.length))
          const headHeight = textLines(headLines) * TYPE.tableHead.lineHeight + padY * 2
          const rowHeights = rowLayouts.map(cells => textLines(cells) * TYPE.tableBody.lineHeight + padY * 2)
          const totalHeight = headHeight + rowHeights.reduce((sum, value) => sum + value, 0)
          ops.push({ kind: 'rect', x, y, w: width, h: totalHeight, fill: COLORS.white, radius: 0 })
          ops.push({ kind: 'rect', x, y, w: width, h: headHeight, fill: COLORS.tableHeadBg, radius: 0 })
          let rowTop = y
          ops.push({ kind: 'line', x1: x, y1: rowTop, x2: x + width, y2: rowTop, color: COLORS.tableBorder, width: 1 })
          rowTop += headHeight
          ops.push({ kind: 'line', x1: x, y1: rowTop, x2: x + width, y2: rowTop, color: COLORS.tableBorder, width: 1 })
          for (const rowHeight of rowHeights) {
            rowTop += rowHeight
            ops.push({ kind: 'line', x1: x, y1: rowTop, x2: x + width, y2: rowTop, color: COLORS.tableBorder, width: 1 })
          }
          for (const vx of [...colX, x + width]) {
            ops.push({ kind: 'line', x1: vx, y1: y, x2: vx, y2: y + totalHeight, color: COLORS.tableBorder, width: 1 })
          }
          const placeCells = (cellsLines, top, style) => {
            for (let c = 0; c < cols; c += 1) {
              let ly = top + padY
              for (const line of cellsLines[c]) {
                if (line !== '') {
                  const lineWidth = measure(line, style.font)
                  const align = block.aligns[c] ?? 'left'
                  const cellLeft = colX[c]
                  const cellWidth = colWidths[c]
                  const tx = align === 'right' ? cellLeft + cellWidth - padX - lineWidth
                    : align === 'center' ? cellLeft + (cellWidth - lineWidth) / 2
                      : cellLeft + padX
                  ops.push(makeTextOp(line, tx, ly, style))
                }
                ly += style.lineHeight
              }
            }
          }
          placeCells(headLines, y, TYPE.tableHead)
          let bodyTop = y + headHeight
          for (let r = 0; r < rowLayouts.length; r += 1) {
            placeCells(rowLayouts[r], bodyTop, TYPE.tableBody)
            bodyTop += rowHeights[r]
          }
          y += totalHeight + 14
          continue
        }
      }
      return y
    }

    /**
     * Lay out the complete export document as Canvas text/rect/line ops in CSS
     * pixels. Pure apart from the supplied measure function, which makes the
     * layout directly testable without a browser.
     */
    function layoutExportView(view, measure) {
      const width = IMAGE_WIDTH
      const padX = 52
      const contentWidth = width - padX * 2
      const ops = []
      let y = 48

      y = drawWrappedText(ops, view.title, padX, y, contentWidth, TYPE.title, measure)
      y += 12
      if (view.meta.length > 0) {
        for (const line of view.meta) {
          y = drawWrappedText(ops, line, padX, y, contentWidth, TYPE.meta, measure)
        }
        y += 18
        ops.push({ kind: 'line', x1: padX, y1: y, x2: padX + contentWidth, y2: y, color: COLORS.border, width: 1 })
        y += 28
      }

      for (let turnIndex = 0; turnIndex < view.turns.length; turnIndex += 1) {
        const turn = view.turns[turnIndex]
        if (turnIndex > 0) {
          y += 34
          ops.push({ kind: 'line', x1: padX, y1: y, x2: padX + contentWidth, y2: y, color: COLORS.border, width: 1 })
          y += 28
        }

        let previousRole = null
        let statusPending = turn.statusLabel !== ''
        const beginRole = role => {
          if (previousRole !== null) y += 14
          if (role === 'user') {
            const accent = 3
            const innerPadding = 15
            const innerX = padX + accent + innerPadding
            const innerW = contentWidth - accent - innerPadding * 2
            ops.push(makeTextOp(view.roles.user, padX, y, TYPE.role))
            y += TYPE.role.lineHeight + 10
            return { role, accent, innerX, innerW }
          }
          ops.push(makeTextOp(view.roles.assistant, padX, y, TYPE.role))
          y += TYPE.role.lineHeight + 10
          if (statusPending) {
            y = drawWrappedText(ops, turn.statusLabel, padX, y, contentWidth, TYPE.status, measure)
            y += 12
            statusPending = false
          }
          return { role, accent: 3, innerX: 0, innerW: contentWidth }
        }
        let current = null
        for (const message of turn.messages) {
          if (current === null || current.role !== message.role) {
            current = beginRole(message.role)
            previousRole = message.role
          }
          if (message.role === 'user') {
            const lines = wrapPlainText(message.text, current.innerW, TYPE.body.font, measure)
            const boxHeight = 22 + Math.max(1, lines.length) * TYPE.body.lineHeight
            ops.push({ kind: 'rect', x: padX, y, w: contentWidth, h: boxHeight, fill: COLORS.userBg, radius: 8 })
            ops.push({ kind: 'rect', x: padX, y, w: current.accent, h: boxHeight, fill: COLORS.userAccent, radius: 0 })
            let cy = y + 11
            for (const line of lines) {
              if (line !== '') ops.push(makeTextOp(line, current.innerX, cy, TYPE.body, COLORS.dark))
              cy += TYPE.body.lineHeight
            }
            y += boxHeight + 10
          } else {
            const blocks = parseMarkdownBlocks(message.text)
            y = layoutMarkdownBlocks(blocks, padX, contentWidth, y, measure, ops)
          }
        }
        if (turn.changes !== null || statusPending) {
          if (current === null || current.role !== 'assistant') {
            current = beginRole('assistant')
            previousRole = 'assistant'
          }
        }
        if (turn.changes !== null) {
          y = layoutChangesBlock(turn.changes, padX, contentWidth, y, measure, ops)
          y += 2
        }
      }

      return { ops, height: Math.ceil(y + 56) }
    }

    function roundedRectPath(ctx, x, y, width, height, radius) {
      const r = Math.max(0, Math.min(radius, width / 2, height / 2))
      if (r === 0) {
        ctx.beginPath()
        ctx.rect(x, y, width, height)
        return
      }
      ctx.beginPath()
      ctx.moveTo(x + r, y)
      ctx.arcTo(x + width, y, x + width, y + height, r)
      ctx.arcTo(x + width, y + height, x, y + height, r)
      ctx.arcTo(x, y + height, x, y, r)
      ctx.arcTo(x, y, x + width, y, r)
      ctx.closePath()
    }

    function drawLayoutOps(ctx, ops) {
      ctx.textAlign = 'left'
      ctx.textBaseline = 'middle'
      for (const op of ops) {
        if (op.kind === 'text') {
          ctx.font = op.font
          ctx.fillStyle = op.color
          ctx.fillText(op.text, op.x, op.y + op.lineHeight / 2)
        } else if (op.kind === 'rect') {
          roundedRectPath(ctx, op.x, op.y, op.w, op.h, op.radius ?? 0)
          if (op.fill !== null && op.fill !== undefined) {
            ctx.fillStyle = op.fill
            ctx.fill()
          }
          if (op.stroke !== null && op.stroke !== undefined) {
            ctx.strokeStyle = op.stroke
            ctx.lineWidth = 1
            ctx.stroke()
          }
        } else if (op.kind === 'line') {
          ctx.strokeStyle = op.color
          ctx.lineWidth = op.width ?? 1
          ctx.setLineDash(op.dash ?? [])
          ctx.beginPath()
          ctx.moveTo(op.x1, op.y1)
          ctx.lineTo(op.x2, op.y2)
          ctx.stroke()
          ctx.setLineDash([])
        }
      }
    }

    function canvasToBlob(canvas) {
      return new Promise((resolve) => {
        if (typeof canvas.toBlob !== 'function') {
          resolve(null)
          return
        }
        try {
          canvas.toBlob(blob => resolve(blob ?? null), 'image/png')
        } catch {
          resolve(null)
        }
      })
    }

    async function renderLongImageBlob(view) {
      const doc = globalThis.document
      if (doc === undefined || doc.body === null || doc.body === undefined) throw new ExportError('render')
      const probe = doc.createElement('canvas')
      const measureContext = typeof probe.getContext === 'function' ? probe.getContext('2d') : null
      if (measureContext === null) throw new ExportError('render')
      const measurementCache = new Map()
      const measure = (text, fontSpec) => {
        const key = `${fontSpec}\u0000${text}`
        const cached = measurementCache.get(key)
        if (cached !== undefined) return cached
        measureContext.font = fontSpec
        const value = measureContext.measureText(text).width
        measurementCache.set(key, value)
        return value
      }

      const { ops, height } = layoutExportView(view, measure)
      if (!Number.isFinite(height) || height <= 0) throw new ExportError('render')
      let scale = 0
      for (const candidate of [2, 1.5, 1]) {
        const pixelWidth = Math.round(IMAGE_WIDTH * candidate)
        const pixelHeight = Math.round(height * candidate)
        if (pixelWidth <= MAX_CANVAS_SIDE && pixelHeight <= MAX_CANVAS_SIDE
          && pixelWidth * pixelHeight <= MAX_CANVAS_AREA) {
          scale = candidate
          break
        }
      }
      if (scale === 0) throw new ExportError('too-large')

      const canvas = doc.createElement('canvas')
      canvas.width = Math.max(1, Math.round(IMAGE_WIDTH * scale))
      canvas.height = Math.max(1, Math.round(height * scale))
      const context = typeof canvas.getContext === 'function' ? canvas.getContext('2d') : null
      if (context === null) throw new ExportError('render')
      context.setTransform(scale, 0, 0, scale, 0, 0)
      context.fillStyle = COLORS.white
      context.fillRect(0, 0, IMAGE_WIDTH, height)
      drawLayoutOps(context, ops)
      const png = await canvasToBlob(canvas)
      if (png === null) throw new ExportError('render')
      return png
    }

    const browserClipboard = {
      available() {
        const clipboard = globalThis.navigator && globalThis.navigator.clipboard
        return clipboard !== undefined && clipboard !== null
          && (typeof clipboard.write === 'function' || typeof clipboard.writeText === 'function')
      },
      supportsDeferred() {
        const clipboard = globalThis.navigator && globalThis.navigator.clipboard
        return typeof globalThis.ClipboardItem === 'function'
          && clipboard !== undefined && clipboard !== null
          && typeof clipboard.write === 'function'
      },
      writeDeferred(mime, blobPromise) {
        return globalThis.navigator.clipboard.write([
          new globalThis.ClipboardItem({ [mime]: blobPromise }),
        ])
      },
      async writeResolved(result) {
        const clipboard = globalThis.navigator && globalThis.navigator.clipboard
        if (clipboard === undefined || clipboard === null) throw new Error('clipboard unavailable')
        if (result.mime === 'text/plain' && typeof clipboard.writeText === 'function') {
          await clipboard.writeText(result.text)
          return
        }
        if (typeof globalThis.ClipboardItem === 'function' && typeof clipboard.write === 'function') {
          await clipboard.write([new globalThis.ClipboardItem({ [result.mime]: result.blob })])
          return
        }
        throw new Error('clipboard unsupported')
      },
    }

    function validateExportDocument(payload) {
      if (!isObject(payload) || payload.ok !== true) return null
      const raw = payload.document
      if (!isObject(raw) || raw.version !== MODEL_VERSION || !Array.isArray(raw.turns)) return null
      const session = isObject(raw.session) ? raw.session : {}
      const turns = []
      for (const item of raw.turns) {
        if (!isObject(item)) continue
        const messages = []
        if (Array.isArray(item.messages)) {
          for (const message of item.messages) {
            if (!isObject(message)) continue
            if (message.role !== 'user' && message.role !== 'assistant') continue
            if (typeof message.text !== 'string' || message.text.trim() === '') continue
            messages.push({ role: message.role, text: message.text })
          }
        }
        const turn = Number.isSafeInteger(item.turn) && item.turn > 0 ? item.turn : null
        const knownStatus = item.status === 'open' || item.status === 'completed'
          || item.status === 'stopped' || item.status === 'failed' || item.status === 'none'
        const status = turn === null ? 'none' : knownStatus ? item.status : 'completed'
        const durationMs = typeof item.durationMs === 'number' && Number.isFinite(item.durationMs) && item.durationMs >= 0
          ? item.durationMs
          : null
        const changesSeq = turn !== null && Number.isSafeInteger(item.changesSeq) && item.changesSeq >= 0
          ? item.changesSeq
          : null
        turns.push({ turn, status, durationMs, messages, changesSeq })
      }
      return {
        version: MODEL_VERSION,
        session: {
          id: typeof session.id === 'string' ? session.id : '',
          title: typeof session.title === 'string' ? session.title : '',
          cwd: typeof session.cwd === 'string' && session.cwd.trim() !== '' ? session.cwd : null,
          createdAt: typeof session.createdAt === 'number' && Number.isFinite(session.createdAt)
            ? session.createdAt
            : null,
        },
        turns,
      }
    }

    async function readJson(response) {
      try {
        return await response.json()
      } catch {
        return null
      }
    }

    async function fetchExportDocument(fetcher, sessionId, signal) {
      if (signal?.aborted) throw abortError()
      const query = new URLSearchParams({ session: sessionId })
      let response
      try {
        response = await fetcher(`${EXPORT_ROUTE}?${query.toString()}`, {
          signal,
          headers: { accept: 'application/json' },
          credentials: 'same-origin',
        })
      } catch (error) {
        if (signal?.aborted) throw abortError()
        throw error
      }
      if (!response.ok) throw new ExportError('read')
      const payload = await readJson(response)
      if (signal?.aborted) throw abortError()
      const document = validateExportDocument(payload)
      if (document === null) throw new ExportError('read')
      return document
    }

    async function fetchChangesSummary(fetcher, sessionId, seq, signal) {
      if (signal?.aborted) throw abortError()
      try {
        const query = new URLSearchParams({ sessionId, seq: String(seq) })
        const response = await fetcher(`${CHANGES_ROUTE}?${query.toString()}`, {
          signal,
          headers: { accept: 'application/json' },
          credentials: 'same-origin',
        })
        if (!response.ok) return null
        return normalizeChanges(await response.json())
      } catch {
        if (signal?.aborted) throw abortError()
        return null
      }
    }

    async function fetchChangeSummaries(fetcher, sessionId, document, signal) {
      const summaries = new Map()
      const seqs = new Set()
      for (const turn of document.turns) {
        if (turn.changesSeq !== null) seqs.add(turn.changesSeq)
      }
      await Promise.all([...seqs].map(async (seq) => {
        summaries.set(seq, await fetchChangesSummary(fetcher, sessionId, seq, signal))
      }))
      return summaries
    }

    function errorNoticeKey(error) {
      const code = error && typeof error === 'object' ? error.code : undefined
      if (code === 'empty') return 'errorEmpty'
      if (code === 'too-large') return 'errorTooLarge'
      if (code === 'render') return 'errorRender'
      if (code === 'clipboard') return 'errorClipboard'
      return 'errorRead'
    }

    function createExportController({ t, fetcher, renderImage, clipboard = browserClipboard, now = () => new Date() }) {
      let state = { busy: false, notice: null }
      let pending = null
      let disposed = false
      let noticeSeq = 0
      const listeners = new Set()

      function publish(next) {
        state = next
        for (const listener of [...listeners]) {
          try {
            listener(state)
          } catch {
            // A presenter failure must not break clipboard cleanup.
          }
        }
      }

      function noticeOf(key, tone, params) {
        noticeSeq += 1
        return params === undefined
          ? { key, tone, seq: noticeSeq }
          : { key, tone, seq: noticeSeq, params }
      }

      function finish(key, tone, params) {
        if (disposed) return
        publish({ busy: false, notice: noticeOf(key, tone, params) })
      }

      function fail(key, params) {
        finish(key, 'error', params)
      }

      function successKey(mode) {
        return mode === 'image' ? 'toastImage' : 'toastMarkdown'
      }

      function run(sessionId, mode) {
        if (disposed) return Promise.resolve()
        if (pending !== null) return pending.promise
        if (mode !== 'markdown' && mode !== 'image') {
          fail('errorRead')
          return Promise.resolve()
        }
        if (typeof sessionId !== 'string' || sessionId.trim() === '') {
          fail('errorRead')
          return Promise.resolve()
        }
        if (!clipboard || typeof clipboard.available !== 'function' || !clipboard.available()) {
          fail('errorClipboard')
          return Promise.resolve()
        }

        const abort = new AbortController()
        publish({ busy: true, notice: null })
        const generation = (async () => {
          const document = await fetchExportDocument(fetcher, sessionId, abort.signal)
          const summaries = await fetchChangeSummaries(fetcher, sessionId, document, abort.signal)
          if (abort.signal.aborted) throw abortError()
          const view = buildView(document, summaries, { now: now(), t })
          if (view.turns.length === 0) throw new ExportError('empty')
          if (mode === 'markdown') {
            const markdown = buildMarkdown(view)
            return {
              mime: 'text/plain',
              text: markdown,
              blob: new Blob([markdown], { type: 'text/plain' }),
            }
          }
          const blob = await renderImage(view, t)
          return { mime: 'image/png', text: null, blob }
        })()
        generation.catch(() => {})

        const deferred = typeof clipboard.supportsDeferred === 'function' && clipboard.supportsDeferred()
        let work
        if (deferred) {
          let writePromise
          try {
            const data = generation.then(result => result.blob)
            writePromise = Promise.resolve(clipboard.writeDeferred(
              mode === 'markdown' ? 'text/plain' : 'image/png',
              data,
            ))
          } catch (error) {
            writePromise = Promise.reject(error)
          }
          work = (async () => {
            const [prepared, written] = await Promise.allSettled([generation, writePromise])
            if (disposed) return
            if (prepared.status === 'rejected') {
              fail(errorNoticeKey(prepared.reason))
              return
            }
            if (written.status === 'fulfilled') {
              finish(successKey(mode), 'success')
              return
            }
            try {
              await clipboard.writeResolved(prepared.value)
            } catch {
              fail('errorClipboard')
              return
            }
            finish(successKey(mode), 'success')
          })()
        } else {
          work = (async () => {
            let prepared
            try {
              prepared = await generation
            } catch (error) {
              fail(errorNoticeKey(error))
              return
            }
            if (disposed) return
            try {
              await clipboard.writeResolved(prepared)
            } catch {
              fail('errorClipboard')
              return
            }
            finish(successKey(mode), 'success')
          })()
        }

        const final = work.then(() => {}, () => {}).then(() => {
          if (pending !== null && pending.abort === abort) pending = null
          if (!disposed && state.busy) publish({ busy: false, notice: state.notice })
        })
        pending = { abort, promise: final }
        return final
      }

      function runSummary(sessionId, action) {
        if (disposed) return Promise.resolve()
        if (pending !== null) return pending.promise
        if (action !== 'generate' && action !== 'handoff') {
          fail('errorSummary')
          return Promise.resolve()
        }
        if (typeof sessionId !== 'string' || sessionId.trim() === '') {
          fail('errorSummary')
          return Promise.resolve()
        }
        if (action === 'generate'
          && (!clipboard || typeof clipboard.available !== 'function' || !clipboard.available())) {
          fail('errorClipboard')
          return Promise.resolve()
        }
        const abort = new AbortController()
        publish({ busy: true, notice: null })
        const work = (async () => {
          try {
            const response = await fetcher(
              `${SUMMARY_ROUTE}?session=${encodeURIComponent(sessionId)}`,
              {
                method: 'POST',
                credentials: 'same-origin',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ action }),
                signal: abort.signal,
              },
            )
            if (response.status === 404) {
              finish('errorSummaryUnavailable', 'error')
              return
            }
            let data
            try {
              data = await response.json()
            } catch {
              finish('errorSummary', 'error')
              return
            }
            if (!response.ok || !data || data.ok !== true) {
              finish('errorSummary', 'error')
              return
            }
            if (action === 'generate') {
              const markdown = typeof data.markdown === 'string' ? data.markdown : ''
              if (markdown.trim() === '') {
                finish('errorSummary', 'error')
                return
              }
              try {
                await clipboard.writeResolved({
                  mime: 'text/plain',
                  text: markdown,
                  blob: new Blob([markdown], { type: 'text/plain' }),
                })
              } catch {
                finish('errorClipboard', 'error')
                return
              }
              finish('toastSummaryCopied', 'success')
              return
            }
            const file = typeof data.file === 'string' ? data.file : ''
            if (file === '') {
              finish('errorSummary', 'error')
              return
            }
            finish('toastSummarySaved', 'success', { path: file })
          } catch (error) {
            if (abort.signal.aborted || disposed) return
            fail('errorSummary')
          }
        })()
        const final = work.then(() => {}, () => {}).then(() => {
          if (pending !== null && pending.abort === abort) pending = null
          if (!disposed && state.busy) publish({ busy: false, notice: state.notice })
        })
        pending = { abort, promise: final }
        return final
      }

      function dismiss(seq) {
        if (disposed || state.notice === null) return
        if (seq !== undefined && state.notice.seq !== seq) return
        publish({ busy: state.busy, notice: null })
      }

      function getState() {
        return state
      }

      function subscribe(listener) {
        listeners.add(listener)
        return () => {
          listeners.delete(listener)
        }
      }

      async function dispose() {
        disposed = true
        const active = pending
        if (active !== null) active.abort.abort()
        if (active !== null) await active.promise
        pending = null
        listeners.clear()
      }

      return { getState, subscribe, run, runSummary, dismiss, dispose }
    }

    function useControllerState(controller) {
      const [state, setState] = useState(() => controller.getState())
      useEffect(() => {
        const unsubscribe = controller.subscribe(setState)
        setState(controller.getState())
        return unsubscribe
      }, [controller])
      return state
    }

    function createMenuController() {
      let state = { open: false, anchor: null, sessionId: null, trigger: null }
      const listeners = new Set()
      function publish(next) {
        state = next
        for (const listener of [...listeners]) {
          try {
            listener(state)
          } catch {
            // A presenter failure must not break menu dismissal.
          }
        }
      }
      return {
        getState() {
          return state
        },
        subscribe(listener) {
          listeners.add(listener)
          return () => {
            listeners.delete(listener)
          }
        },
        open(anchor, sessionId, trigger) {
          publish({ open: true, anchor, sessionId, trigger })
        },
        close() {
          if (state.open) publish({ open: false, anchor: null, sessionId: null, trigger: null })
        },
      }
    }

    const S = {
      wrap: { position: 'relative', display: 'inline-flex', alignItems: 'center' },
      button: {
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        gap: '6px',
        height: '28px',
        padding: '0 10px',
        boxSizing: 'border-box',
        border: '1px solid var(--dsw-alias-border-l1)',
        borderRadius: '7px',
        background: 'transparent',
        color: 'var(--dsw-alias-label-primary)',
        fontSize: '12px',
        fontFamily: 'inherit',
        lineHeight: '1',
        whiteSpace: 'nowrap',
        cursor: 'pointer',
      },
      buttonHover: { background: 'var(--dsw-alias-bg-layer-2)' },
      buttonOpen: { background: 'var(--dsw-alias-bg-layer-2)' },
      buttonFocus: {
        borderColor: 'var(--dsw-alias-brand-primary)',
        outline: '2px solid var(--dsw-alias-brand-primary)',
        outlineOffset: '1px',
      },
      buttonBusy: { opacity: 0.65, cursor: 'default' },
      menu: {
        display: 'flex',
        flexDirection: 'column',
        gap: '2px',
        width: 'max-content',
        minWidth: '224px',
        maxWidth: 'min(340px, calc(100vw - 24px))',
        padding: '6px',
        boxSizing: 'border-box',
        border: '1px solid var(--dsw-alias-border-l1)',
        borderRadius: '10px',
        background: 'var(--dsw-alias-bg-module-platform, var(--dsw-alias-bg-layer-2))',
        color: 'var(--dsw-alias-label-primary)',
        boxShadow: '0 12px 32px rgba(0, 0, 0, 0.18)',
      },
      menuItem: {
        display: 'block',
        width: '100%',
        padding: '9px 10px',
        boxSizing: 'border-box',
        border: 'none',
        borderRadius: '6px',
        background: 'transparent',
        color: 'var(--dsw-alias-label-primary)',
        fontSize: '13px',
        fontFamily: 'inherit',
        lineHeight: '1.45',
        textAlign: 'left',
        whiteSpace: 'normal',
        cursor: 'pointer',
      },
      toast: {
        position: 'fixed',
        left: '50%',
        bottom: '28px',
        transform: 'translateX(-50%)',
        display: 'flex',
        alignItems: 'center',
        gap: '8px',
        maxWidth: 'min(560px, calc(100vw - 32px))',
        padding: '10px 16px',
        boxSizing: 'border-box',
        border: '1px solid var(--dsw-alias-border-l1)',
        borderRadius: '10px',
        background: 'var(--dsw-alias-bg-module-platform, var(--dsw-alias-bg-layer-2))',
        color: 'var(--dsw-alias-label-primary)',
        fontSize: '13px',
        fontFamily: 'inherit',
        lineHeight: '1.5',
        boxShadow: '0 8px 24px rgba(0, 0, 0, 0.22)',
      },
      toastError: { borderColor: 'var(--dsw-alias-state-error-primary)' },
      toastDot: { width: '8px', height: '8px', borderRadius: '50%', flex: 'none' },
      toastText: { minWidth: '0', wordBreak: 'break-word' },
    }

    function ExportToast({ controller, t }) {
      const state = useControllerState(controller)
      const notice = state.notice
      const seq = notice === null ? undefined : notice.seq
      useEffect(() => {
        if (seq === undefined) return undefined
        const timer = setTimeout(() => controller.dismiss(seq), TOAST_DURATION_MS)
        return () => clearTimeout(timer)
      }, [controller, seq])
      if (notice === null) return null
      const error = notice.tone === 'error'
      return h('div', {
        role: error ? 'alert' : 'status',
        'aria-live': error ? 'assertive' : 'polite',
        'aria-atomic': 'true',
        style: { ...S.toast, ...(error ? S.toastError : null) },
      },
        h('span', {
          'aria-hidden': 'true',
          style: {
            ...S.toastDot,
            background: error
              ? 'var(--dsw-alias-state-error-primary)'
              : 'var(--dsw-alias-state-success-primary)',
          },
        }),
        h('span', { style: S.toastText }, t(notice.key, notice.params ?? {})),
      )
    }

    function ExportButton({ sessionId, controller, menu, t }) {
      const state = useControllerState(controller)
      const menuState = useControllerState(menu)
      const busy = state.busy
      const open = menuState.open && menuState.sessionId === sessionId
      const [hovered, setHovered] = useState(false)
      const [focused, setFocused] = useState(false)
      const wrapRef = useRef(null)
      const buttonRef = useRef(null)

      useEffect(() => {
        if (busy && menu.getState().open) menu.close()
      }, [busy, menu])

      useEffect(() => () => {
        if (menu.getState().sessionId === sessionId) menu.close()
      }, [menu, sessionId])

      if (typeof sessionId !== 'string' || sessionId === '') return null

      const toggleMenu = () => {
        if (menu.getState().open) {
          menu.close()
          return
        }
        const button = buttonRef.current
        if (button === null) return
        const rect = button.getBoundingClientRect()
        menu.open({
          top: rect.top,
          right: rect.right,
          bottom: rect.bottom,
          left: rect.left,
        }, sessionId, button)
      }

      const buttonStyle = {
        ...S.button,
        ...(hovered ? S.buttonHover : null),
        ...(open ? S.buttonOpen : null),
        ...(focused ? S.buttonFocus : null),
        ...(busy ? S.buttonBusy : null),
      }

      return h('div', { ref: wrapRef, style: S.wrap },
        h('button', {
          ref: buttonRef,
          type: 'button',
          'aria-haspopup': 'menu',
          'aria-expanded': open,
          'aria-controls': open ? 'session-export-menu' : undefined,
          'aria-busy': busy || undefined,
          disabled: busy,
          style: buttonStyle,
          onMouseEnter: () => setHovered(true),
          onMouseLeave: () => setHovered(false),
          onFocus: () => setFocused(true),
          onBlur: () => setFocused(false),
          onClick: toggleMenu,
        }, busy ? t('exportBusy') : t('exportSession')),
      )
    }

    function ExportMenu({ menu, controller, t }) {
      const ui = useControllerState(menu)
      const state = useControllerState(controller)
      const menuRef = useRef(null)
      const firstItemRef = useRef(null)
      const open = ui.open && ui.anchor !== null && typeof ui.sessionId === 'string'

      useEffect(() => {
        if (!open) return undefined
        const trigger = ui.trigger
        const first = firstItemRef.current
        if (first !== null && typeof first.focus === 'function') first.focus()
        const onPointerDown = (event) => {
          const target = event.target
          const menuElement = menuRef.current
          if (menuElement !== null && typeof menuElement.contains === 'function' && menuElement.contains(target)) return
          if (trigger !== null && (target === trigger
            || (typeof trigger.contains === 'function' && trigger.contains(target)))) return
          menu.close()
        }
        const onKeyDown = (event) => {
          if (event.key !== 'Escape') return
          menu.close()
          if (trigger !== null && typeof trigger.focus === 'function') trigger.focus()
        }
        const closeForLayout = () => menu.close()
        document.addEventListener('pointerdown', onPointerDown, true)
        document.addEventListener('keydown', onKeyDown)
        globalThis.addEventListener('resize', closeForLayout)
        globalThis.addEventListener('scroll', closeForLayout, true)
        return () => {
          document.removeEventListener('pointerdown', onPointerDown, true)
          document.removeEventListener('keydown', onKeyDown)
          globalThis.removeEventListener('resize', closeForLayout)
          globalThis.removeEventListener('scroll', closeForLayout, true)
        }
      }, [menu, open, ui.sessionId])

      useEffect(() => {
        if (state.busy && ui.open) menu.close()
      }, [menu, state.busy, ui.open])

      if (!open) return null

      const pick = (mode) => {
        const sessionId = ui.sessionId
        const trigger = ui.trigger
        menu.close()
        if (trigger !== null && typeof trigger.focus === 'function') trigger.focus()
        if (typeof sessionId !== 'string') return
        if (mode === 'summary-copy') void controller.runSummary(sessionId, 'generate')
        else if (mode === 'summary-save') void controller.runSummary(sessionId, 'handoff')
        else void controller.run(sessionId, mode)
      }
      const onMenuKeyDown = (event) => {
        if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return
        const root = menuRef.current
        if (root === null) return
        const items = root.querySelectorAll('[role="menuitem"]')
        if (items.length === 0) return
        event.preventDefault()
        let current = -1
        for (let i = 0; i < items.length; i += 1) {
          if (items[i] === document.activeElement) current = i
        }
        let next = current
        if (event.key === 'ArrowDown') next = current < 0 ? 0 : (current + 1) % items.length
        else if (event.key === 'ArrowUp') next = current < 0 ? items.length - 1 : (current - 1 + items.length) % items.length
        else if (event.key === 'Home') next = 0
        else if (event.key === 'End') next = items.length - 1
        const target = items[next]
        if (target !== undefined && typeof target.focus === 'function') target.focus()
      }
      const itemProps = (mode, ref) => ({
        ref,
        type: 'button',
        role: 'menuitem',
        disabled: state.busy,
        style: S.menuItem,
        onClick: () => pick(mode),
        onMouseOver: (event) => { event.currentTarget.style.background = 'var(--dsw-alias-interactive-bg-hover)' },
        onMouseOut: (event) => { event.currentTarget.style.background = 'transparent' },
        onFocus: (event) => { event.currentTarget.style.background = 'var(--dsw-alias-interactive-bg-hover)' },
        onBlur: (event) => { event.currentTarget.style.background = 'transparent' },
      })

      const viewportWidth = typeof globalThis.innerWidth === 'number' ? globalThis.innerWidth : IMAGE_WIDTH
      const menuStyle = {
        ...S.menu,
        position: 'fixed',
        top: `${Math.max(8, Math.round(ui.anchor.bottom + 6))}px`,
        right: `${Math.max(12, Math.round(viewportWidth - ui.anchor.right))}px`,
      }
      return h('div', {
        ref: menuRef,
        role: 'menu',
        id: 'session-export-menu',
        'aria-label': t('menuLabel'),
        style: menuStyle,
        onKeyDown: onMenuKeyDown,
      },
        h('button', itemProps('markdown', firstItemRef), t('menuMarkdown')),
        h('button', itemProps('image', null), t('menuImage')),
        h('button', itemProps('summary-copy', null), t('menuSummaryCopy')),
        h('button', itemProps('summary-save', null), t('menuSummarySave')),
      )
    }

    function apply(ctx) {
      const t = ctx.locale.bind(NS)
      const menu = createMenuController()
      const controller = createExportController({
        t,
        fetcher: (input, init) => globalThis.fetch(input, init),
        renderImage: view => renderLongImageBlob(view, t),
        clipboard: browserClipboard,
        now: () => new Date(),
      })
      ctx.effect(() => ctx.locale.register(NS, { zh: DICT.zh, en: DICT.en }), 'session-export: client locale')
      ctx.effect(() => () => controller.dispose(), 'session-export: controller lifecycle')
      ctx.slots.inject('conversation.session.header.utilities', () => ctx.slots.register({
        name: 'conversation.session.header.utilities',
        id: 'session-export',
        order: -20,
      }, props => h(ExportButton, { sessionId: props.sessionId, controller, menu, t })))
      ctx.slots.inject('shell.overlay', () => ctx.slots.register({
        name: 'shell.overlay',
        id: 'session-export.menu',
        order: 110,
      }, () => h(ExportMenu, { menu, controller, t })))
      ctx.slots.inject('shell.overlay', () => ctx.slots.register({
        name: 'shell.overlay',
        id: 'session-export.toast',
        order: 120,
      }, () => h(ExportToast, { controller, t })))
    }

    return {
      inject: ['slots', 'locale'],
      apply,
      __test: {
        DICT,
        makeTranslator,
        langOf,
        formatTimestamp,
        formatDuration,
        turnStatusLabel,
        normalizeChanges,
        buildView,
        buildMarkdown,
        stripInlineMarkdown,
        parseMarkdownBlocks,
        wrapPlainText,
        layoutExportView,
        drawLayoutOps,
        renderLongImageBlob,
        validateExportDocument,
        fetchExportDocument,
        fetchChangesSummary,
        fetchChangeSummaries,
        createExportController,
        createMenuController,
        browserClipboard,
        ExportButton,
        ExportMenu,
        ExportToast,
        COLORS,
        TYPE,
        IMAGE_WIDTH,
        MAX_CANVAS_SIDE,
      },
    }
  },
})
