window.__ModuleLoader__.load({
  id: '@local/prompt-enhancer',
  factory(require) {
    const React = require('react');
    const h = React.createElement;

    /** Route the Host half registers for this package. */
    const ROUTE = 'dsh-prompt-enhance';

    const zh = {
      'action.label': '优化提示词',
      'action.busy': '优化中…',
      'action.title': '用当前会话的模型改写输入框里的这段话',
      'action.empty': '输入框为空。',
      'action.replaced': '已替换',
      'action.changed': '输入内容已变化，未替换。',
      'action.failed': '优化失败：',
      'action.failedUnknown': '优化失败，请稍后重试。',
      'action.serverError': '服务暂时不可用，请稍后重试。',
      'action.unauthorized': '页面尚未通过认证，请刷新后重试。',
      'action.noModel': '本会话尚未选择模型。请先选择模型或发送一条消息。',
      'action.noLlm': '这个部署没有挂载模型服务。',
      'action.network': '请求没有到达本地服务，请确认页面仍连着 Host。',
      'action.chips': '草稿里有引用或命令 chip，替换会把它们压成纯文本。先删掉它们再点。',
      'action.locked': '输入框正在提交或已被占用，稍后再试。',
      'action.truncated': '改写被输出上限截断，结果不完整，没有替换。',
      'action.timeout': '改写超时（40 秒），已取消，没有替换。',
      'action.cancelled': '请求已取消。',
    };

    const en = {
      'action.label': 'Enhance prompt',
      'action.busy': 'Enhancing…',
      'action.title': "Rewrite this draft with the Session's current model",
      'action.empty': 'The draft is empty, so there is nothing to enhance.',
      'action.replaced': 'Replaced',
      'action.changed': 'The draft changed meanwhile; it was left untouched.',
      'action.failed': 'Enhance failed: ',
      'action.failedUnknown': 'Enhance failed. Try again.',
      'action.serverError': 'The service is temporarily unavailable. Try again.',
      'action.unauthorized': 'This page is not authenticated yet. Reload and retry.',
      'action.noModel': 'This Session has no model yet. Pick one, or send one message first.',
      'action.noLlm': 'No model service is mounted in this deployment.',
      'action.network': 'The request never reached the local Host. Check the page connection.',
      'action.chips': 'The draft holds reference or command chips. Replacing it would flatten them into plain text; remove them first.',
      'action.locked': 'The composer is submitting or locked right now. Try again in a moment.',
      'action.truncated': 'The rewrite hit the output limit, so it is incomplete and was not applied.',
      'action.timeout': 'The rewrite timed out after 40 seconds and was cancelled.',
      'action.cancelled': 'The request was cancelled.',
    };

    /**
     * Dock row: one compact button plus an inline notice. It reads the draft through
     * the composer's published input state and writes back through `inputActions`.
     */
    function PromptEnhancer(props) {
      const readInput = typeof props.useInput === 'function' ? props.useInput : undefined;
      const draft = readInput ? readInput((state) => (state && typeof state === 'object' && typeof state.draft === 'string' ? state.draft : '')) : '';
      const phase = readInput ? readInput((state) => (state && typeof state === 'object' && typeof state.phase === 'string' ? state.phase : 'plain')) : 'plain';
      const chips = readInput ? readInput((state) => (state && typeof state === 'object' && Array.isArray(state.occurrences) ? state.occurrences.length : 0)) : 0;
      const text = typeof draft === 'string' ? draft : '';
      const [busy, setBusy] = React.useState(false);
      const [notice, setNotice] = React.useState(null);

      /** Latest composer state, read at click time and again after the reply. */
      const guard = React.useRef({ draft: '', phase: 'plain', chips: 0 });
      guard.current = {
        draft: text,
        phase: typeof phase === 'string' ? phase : 'plain',
        chips: Number.isFinite(chips) ? chips : 0,
      };
      const abort = React.useRef(undefined);

      React.useEffect(() => () => {
        if (abort.current !== undefined) abort.current.abort();
      }, []);

      React.useEffect(() => {
        if (notice === null) return undefined;
        const delay = notice.kind === 'error' ? 9000 : 2500;
        const timer = window.setTimeout(() => setNotice(null), delay);
        return () => window.clearTimeout(timer);
      }, [notice]);

      const translate = props.translate;
      const action = props.inputActions;
      const ready = !busy && text.trim() !== '' && typeof action?.setDraft === 'function';

      const failureText = (value, status) => {
        switch (value && value.code) {
          case 'empty': return translate('action.empty');
          case 'unauthorized': return translate('action.unauthorized');
          case 'no-model': return translate('action.noModel');
          case 'llm-unavailable': return translate('action.noLlm');
          case 'truncated': return translate('action.truncated');
          case 'timeout': return translate('action.timeout');
          case 'aborted': return translate('action.cancelled');
          default:
            return status >= 500 ? translate('action.serverError') : translate('action.failedUnknown');
        }
      };

      const run = async () => {
        if (busy) return;
        const sent = guard.current.draft;
        if (sent.trim() === '') {
          setNotice({ kind: 'error', text: translate('action.empty') });
          return;
        }
        if (guard.current.chips > 0) {
          setNotice({ kind: 'error', text: translate('action.chips') });
          return;
        }
        if (guard.current.phase !== 'plain') {
          setNotice({ kind: 'error', text: translate('action.locked') });
          return;
        }
        const controller = new AbortController();
        abort.current = controller;
        setBusy(true);
        let payload;
        let status = 0;
        try {
          const url = new URL(ROUTE, new URL('.', window.location.href)).toString();
          const response = await fetch(url, {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ sessionId: props.sessionId, text: sent }),
            signal: controller.signal,
          });
          status = response.status;
          payload = await response.json().catch(() => undefined);
        } catch {
          if (!controller.signal.aborted) {
            setNotice({ kind: 'error', text: translate('action.network') });
          }
          setBusy(false);
          abort.current = undefined;
          return;
        }
        abort.current = undefined;
        setBusy(false);
        if (controller.signal.aborted) return;
        if (payload && payload.ok === true && typeof payload.text === 'string') {
          const now = guard.current;
          if (now.draft !== sent || now.chips > 0 || now.phase !== 'plain') {
            setNotice({ kind: 'info', text: translate('action.changed') });
            return;
          }
          action.setDraft(payload.text);
          setNotice({ kind: 'info', text: `${translate('action.replaced')} · ${payload.model ?? 'model'}` });
          return;
        }
        setNotice({ kind: 'error', text: failureText(payload, status) });
      };

      return h('div', { className: 'pe-root', 'data-prompt-enhancer': '' },
        h('style', { dangerouslySetInnerHTML: { __html: CSS } }),
        h('button', {
          type: 'button',
          className: 'pe-button',
          disabled: !ready,
          'aria-busy': busy ? 'true' : undefined,
          title: translate('action.title'),
          onClick: run,
        },
          h('span', { className: 'pe-icon' }, busy ? SPINNER : SPARK),
          h('span', { className: 'pe-label' }, translate(busy ? 'action.busy' : 'action.label')),
        ),
        notice === null ? null : h('span', {
          className: 'pe-notice',
          'data-kind': notice.kind,
          role: notice.kind === 'error' ? 'status' : undefined,
        }, notice.text),
      );
    }

    const SPARK = h('svg', { viewBox: '0 0 16 16', 'aria-hidden': 'true' },
      h('path', {
        d: 'M8.9 1.6l1.2 3.1 3.1 1.2-3.1 1.2-1.2 3.1-1.2-3.1-3.1-1.2 3.1-1.2z',
        fill: 'currentColor',
      }),
      h('path', {
        d: 'M3.4 9.6l.7 1.7 1.7.7-1.7.7-.7 1.7-.7-1.7L1.3 12l1.7-.7z',
        fill: 'currentColor',
        opacity: '0.65',
      }),
    );

    const SPINNER = h('svg', { viewBox: '0 0 16 16', 'aria-hidden': 'true', className: 'pe-spinner' },
      h('circle', {
        cx: 8, cy: 8, r: 5.6, fill: 'none', stroke: 'currentColor',
        'stroke-width': 1.6, 'stroke-dasharray': '5 6', 'stroke-linecap': 'round',
      }),
    );

    const CSS = [
      '.pe-root{display:flex;align-items:center;gap:8px;min-width:0}',
      '.pe-button{display:inline-flex;align-items:center;gap:6px;height:24px;padding:0 8px;border:0;',
      'border-radius:var(--dsw-radius-md,6px);background:transparent;color:var(--dsw-alias-label-secondary);',
      'font:inherit;font-size:12px;line-height:18px;white-space:nowrap;cursor:pointer;',
      'transition:background .12s ease,color .12s ease}',
      '.pe-button:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover,var(--dsw-alias-bg-layer-2));',
      'color:var(--dsw-alias-label-primary)}',
      '.pe-button:disabled{cursor:default;opacity:.45}',
      '.pe-button:focus-visible{outline:var(--dsw-focus-ring-width,2px) solid ',
      'var(--dsw-focus-ring-color,var(--dsw-alias-brand-primary));outline-offset:1px}',
      '.pe-icon{display:grid;place-items:center;width:14px;height:14px;flex:none}',
      '.pe-icon svg{display:block;width:14px;height:14px}',
      '.pe-spinner{animation:pe-spin 1.1s linear infinite}',
      '.pe-notice{font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary);',
      'max-width:min(100%,420px);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.pe-notice[data-kind="error"]{color:var(--dsw-alias-state-error-primary)}',
      '@keyframes pe-spin{to{transform:rotate(360deg)}}',
      '@media (prefers-reduced-motion: reduce){.pe-spinner{animation:none}}',
    ].join('');

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        const translate = ctx.locale.bind('prompt-enhancer');
        ctx.effect(() => ctx.locale.register('prompt-enhancer', { zh, en }), 'prompt-enhancer: dictionaries');
        ctx.slots.inject('conversation.composer.dock', () => ctx.slots.register({
          name: 'conversation.composer.dock',
          id: 'prompt-enhancer',
          order: 2,
          inject: () => ({ translate }),
        }, PromptEnhancer));
      },
    };
  },
});
