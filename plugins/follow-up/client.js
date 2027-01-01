/**
 * Client half of Follow-up Suggestions.
 *
 * One turn-tail registration. After a completed turn it fetches the bounded
 * suggestion record and renders a few clickable questions. Clicking a question
 * only fills the composer draft; it never sends automatically.
 */
window.__ModuleLoader__.load({
  id: '@local/follow-up',
  factory(require) {
    const React = require('react')
    const { useEffect, useState } = React
    const h = React.createElement
    const NS = 'follow-up'
    const API = '/follow-up/api'

    const DICT = {
      en: {
        label: 'Suggested follow-ups',
        fillHint: 'Click to insert into the composer; edit or send it yourself.',
        cannotFill: 'This turn cannot write to the composer.',
        replaceConfirm: 'The composer already has text. Replace it with this suggestion?',
        filled: 'Inserted into the composer:',
        extraTokens: 'Extra Tokens',
        failed: 'Could not generate follow-up questions for this turn.',
        loading: 'Generating follow-up questions…',
        timeout: 'Follow-up generation took too long; no result is shown.',
        unavailable: 'Could not read the suggestions (the session may have expired or the plugin may be unavailable).',
      },
      zh: {
        label: '可能的后续提问',
        fillHint: '点击填入输入框，可继续编辑或自行发送。',
        cannotFill: '当前回合无法写入输入框。',
        replaceConfirm: '输入框已有内容，是否用这条建议替换？',
        filled: '已填入输入框：',
        extraTokens: '额外 Tokens',
        failed: '本次未能生成后续提问。',
        loading: '正在生成后续提问…',
        timeout: '生成后续提问耗时较长，未显示结果。',
        unavailable: '暂时无法读取后续提问（登录可能已过期，或插件不可用）。',
      },
    }

    const S = {
      root: {
        display: 'flex', flexDirection: 'column', gap: '8px', padding: '10px 12px',
        border: '1px solid var(--dsw-alias-border-l1, rgba(128,128,128,.25))', borderRadius: '10px',
        background: 'var(--dsw-alias-bg-layer-1, rgba(128,128,128,.06))',
        color: 'var(--dsw-alias-label-primary, inherit)', marginBottom: '8px',
      },
      head: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap' },
      label: { fontSize: '12px', fontWeight: 600, color: 'var(--dsw-alias-label-secondary, #8a8a8a)' },
      meta: { fontSize: '11px', color: 'var(--dsw-alias-label-secondary, #8a8a8a)' },
      hint: { margin: 0, fontSize: '11px', color: 'var(--dsw-alias-label-secondary, #8a8a8a)' },
      notice: {
        fontSize: '11px', color: 'var(--dsw-alias-label-secondary, #8a8a8a)',
        padding: '4px 2px', marginBottom: '8px',
      },
      chips: { display: 'flex', flexWrap: 'wrap', gap: '6px' },
      chip: {
        appearance: 'none', textAlign: 'left', border: '1px solid var(--dsw-alias-border-l2, rgba(128,128,128,.35))',
        borderRadius: '999px', padding: '5px 11px', background: 'var(--dsw-alias-bg-layer-2, rgba(128,128,128,.10))',
        color: 'var(--dsw-alias-label-primary, inherit)', fontSize: '12px', lineHeight: 1.4,
        fontFamily: 'inherit', cursor: 'pointer', maxWidth: '100%',
      },
      filled: { margin: 0, fontSize: '11px', color: 'var(--dsw-alias-label-secondary, #8a8a8a)', overflowWrap: 'anywhere' },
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

    function questionList(record) {
      if (!record || !Array.isArray(record.questions)) return []
      return record.questions
        .filter(question => typeof question === 'string' && question.trim() !== '')
        .slice(0, 3)
        .map(question => question.trim().slice(0, 120))
    }

    function SuggestionCard({ record, canFill, translate, onPick, filled }) {
      if (!record) return null
      const failed = record.status === 'failed'
      const questions = failed ? [] : questionList(record)
      if (!failed && questions.length === 0) return null
      const tokens = Number(record.usage?.totalTokens)
      return h('div', { style: S.root, 'data-follow-up': failed ? 'failed' : 'ready' }, [
        h('div', { key: 'head', style: S.head }, [
          h('span', { key: 'label', style: S.label }, translate('label')),
          Number.isFinite(tokens) && tokens > 0
            ? h('span', { key: 'tokens', style: S.meta }, `${translate('extraTokens')} +${formatTokens(tokens)} Tokens`)
            : null,
        ]),
        failed
          ? h('p', { key: 'failed', style: S.hint }, translate('failed'))
          : h('p', { key: 'hint', style: S.hint }, canFill ? translate('fillHint') : translate('cannotFill')),
        failed ? null : h('div', { key: 'chips', style: S.chips }, questions.map((question, index) => h('button', {
          key: index, type: 'button', style: { ...S.chip, ...(canFill ? null : { opacity: 0.55, cursor: 'default' }) },
          title: canFill ? translate('fillHint') : translate('cannotFill'),
          'aria-label': `${question} — ${canFill ? translate('fillHint') : translate('cannotFill')}`,
          disabled: !canFill,
          onClick: () => onPick(question),
        }, question))),
        filled
          ? h('p', { key: 'filled', style: S.filled, 'aria-live': 'polite' }, `${translate('filled')} ${filled}`)
          : null,
      ])
    }

    function FollowUpTail(props) {
      const { turn, sessionId, inputActions } = props
      const translate = typeof props.translate === 'function' ? props.translate : key => key
      const readInput = typeof props.useInput === 'function' ? props.useInput : null
      const draft = readInput
        ? readInput(state => (state && typeof state.draft === 'string' ? state.draft : ''))
        : ''
      const turnNumber = Number.isInteger(turn?.turn) ? turn.turn : null
      const completed = isCompletedTurn(turn)
      const [record, setRecord] = useState(null)
      const [filled, setFilled] = useState('')
      const [notice, setNotice] = useState('')

      useEffect(() => {
        if (!filled) return undefined
        const timer = setTimeout(() => setFilled(''), 5000)
        return () => clearTimeout(timer)
      }, [filled])

      useEffect(() => {
        setRecord(null)
        setFilled('')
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
            if (response.ok && body?.ok === true && body.record) {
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
          return h('div', { style: S.notice, 'data-follow-up': notice, 'aria-live': 'polite' }, translate(notice))
        }
        return null
      }
      const canFill = Boolean(inputActions) && typeof inputActions.setDraft === 'function'
      const fill = question => {
        if (!canFill) return
        if (readInput && draft.trim() !== '' && draft.trim() !== question
          && typeof window !== 'undefined' && typeof window.confirm === 'function'
          && !window.confirm(translate('replaceConfirm'))) return
        inputActions.setDraft(question)
        setFilled(question)
      }
      return h(SuggestionCard, { record, canFill, translate, onPick: fill, filled })
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        const translate = ctx.locale.bind(NS)
        ctx.effect(() => ctx.locale.register(NS, DICT), 'follow-up: dictionaries')
        ctx.effect(() => ctx.slots.inject('conversation.chat.turnTail', () => ctx.slots.register({
          name: 'conversation.chat.turnTail',
          id: 'follow-up',
          order: 110,
          label: () => translate('label'),
          locale: NS,
          inject: () => ({ translate }),
        }, FollowUpTail)), 'follow-up: turn-tail')
      },
      __test: { isCompletedTurn, formatTokens, questionList, SuggestionCard },
    }
  },
})
