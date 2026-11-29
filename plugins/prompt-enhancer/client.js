window.__ModuleLoader__.load({
  id: '@local/prompt-enhancer',
  factory(require) {
    const React = require('react');
    const h = React.createElement;

    /** Routes the Host half registers for this package. */
    const ROUTE = 'dsh-prompt-enhance';
    const NEGOTIATION = `${ROUTE}/negotiation`;

    /** Review labels are a wire contract with the Host tools; keep them in one place. */
    const REVIEW = { approve: '确认开工', again: '还要再问', edit: '我自己改' };

    const zh = {
      'action.label': '优化提示词',
      'action.busy': '优化中…',
      'action.title': '左键：用当前会话的模型改写输入框里的内容。右键：开工前协商需求。',
      'action.negotiate': '右键或 Shift+Enter：需求协商',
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
      'pill.pending': '先答 {n} 个问题',
      'pill.review': '需求卡待确认',
      'panel.title': '需求协商',
      'panel.subtitle': '答案会改变做法的问题才出现在这里。',
      'panel.empty': '当前没有待答问题。模型提出问题时，面板会自动出现。',
      'panel.closed': '本会话未开启需求协商。右键「优化提示词」或按 Shift+Enter 开启。',
      'panel.questions': '共 {n} 题',
      'panel.challenge': '再想一层',
      'panel.review': '需求卡确认',
      'panel.custom': '或直接写下你的答案（会覆盖所选选项）',
      'panel.reviewCustom': '写下要改的内容，再点「我自己改」',
      'panel.submit': '提交答案',
      'panel.busy': '提交中…',
      'panel.skip': '你定，按推荐开工',
      'panel.dismiss': '稍后再答',
      'panel.abandon': '放弃本轮',
      'panel.confirm': '确认开工',
      'panel.again': '还要再问',
      'panel.edit': '我自己改',
      'panel.blocked': '这张卡有必须补齐的条目，确认按钮暂不可用。',
      'panel.assessment': '可实施性检查：{score} 分',
      'panel.issue': '{kind}：{text}',
      'panel.card': '需求卡正文',
      'panel.toInput': '把需求卡填入输入框',
      'panel.filled': '已填入输入框',
      'panel.handoff': '正在归档当前会话并创建新会话…',
      'panel.handoffDone': '已转入新会话，最终需求已发送。',
      'panel.handoffMissing': '这个部署没有提供会话导航能力，无法自动切换；需求卡已批准。',
      'panel.handoffCreateFailed': '新会话创建或发送失败；需求卡已批准，请手动开新对话。',
      'panel.handoffOpenFailed': '需求已发到新会话 {id}，但未能自动打开；请从会话列表进入。',
      'panel.handoffStorageFailed': '批准状态写入失败，需求卡未批准，也没有创建新会话；请重试。',
      'panel.handoffAdoptFailed': '需求已发到新会话，但施工约束未能写入该会话；请检查需求卡正文。',
      'panel.cardFileFailed': '工作区需求卡副本未保存，请检查 .dsh/prompt-enhancer 目录。',
      'panel.sessionChanged': '当前会话已切换，协商面板已关闭；问题仍留在原会话。',
      'panel.network': '没有连上本地服务，请确认页面仍连着 Host。',
      'panel.failed': '请求失败，请重试。',
      'panel.close': '关闭',
      'kind.error': '必须修改',
      'kind.warn': '提醒',
    };

    const en = {
      'action.label': 'Enhance prompt',
      'action.busy': 'Enhancing…',
      'action.title': 'Left click: rewrite the draft with this Session\'s model. Right click: negotiate requirements before work.',
      'action.negotiate': 'Right click or Shift+Enter: negotiate requirements',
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
      'pill.pending': 'Answer {n} questions',
      'pill.review': 'Card needs review',
      'panel.title': 'Requirement negotiation',
      'panel.subtitle': 'Only questions that would change the work appear here.',
      'panel.empty': 'Nothing to answer right now. The panel appears when the model asks.',
      'panel.closed': 'Negotiation is off for this session. Right click the button or press Shift+Enter.',
      'panel.questions': '{n} questions',
      'panel.challenge': 'One more look',
      'panel.review': 'Confirm the requirement card',
      'panel.custom': 'Or write your answer here (overrides the selected options)',
      'panel.reviewCustom': 'Write what should change, then choose "I will edit it"',
      'panel.submit': 'Submit answers',
      'panel.busy': 'Submitting…',
      'panel.skip': 'You decide, use the defaults',
      'panel.dismiss': 'Answer later',
      'panel.abandon': 'Abandon this round',
      'panel.confirm': 'Confirm and start',
      'panel.again': 'Ask more',
      'panel.edit': 'I will edit it',
      'panel.blocked': 'This card has blocking issues; confirmation is disabled.',
      'panel.assessment': 'Implementability: {score}',
      'panel.issue': '{kind}: {text}',
      'panel.card': 'Requirement card',
      'panel.toInput': 'Put the card into the composer',
      'panel.filled': 'Filled into the composer',
      'panel.handoff': 'Archiving this session and opening a new one…',
      'panel.handoffDone': 'Moved to the new session; the final requirement was sent.',
      'panel.handoffMissing': 'Session navigation is unavailable here; the card is approved but no new session was opened.',
      'panel.handoffCreateFailed': 'Could not create or prompt the new session; the card is approved, so start a conversation manually.',
      'panel.handoffOpenFailed': 'The requirement was sent to session {id}, but it could not be opened; pick it from the session list.',
      'panel.handoffStorageFailed': 'The approval could not be saved. The card was not approved and no session was created; try again.',
      'panel.handoffAdoptFailed': 'The requirement reached the new session, but its work guard could not be saved there; check the card text.',
      'panel.cardFileFailed': 'The workspace card copy was not saved. Check .dsh/prompt-enhancer.',
      'panel.sessionChanged': 'The session changed, so the negotiation panel was closed. Questions stay in the original session.',
      'panel.network': 'The local Host is unreachable. Check the page connection.',
      'panel.failed': 'Request failed. Try again.',
      'panel.close': 'Close',
      'kind.error': 'Must fix',
      'kind.warn': 'Note',
    };

    /** The dock shares setDraft with the root-scoped negotiation panel. */
    const bridge = { setDraft: null, sessionId: '', guard: null };

    function createStore() {
      const listeners = new Set();
      const snapshot = {
        sessionId: '', enabled: false, approved: false, approvedAt: null, brief: '', cwd: '',
        round: 0, assessment: null, pending: null, open: false, notice: '', busy: false,
        handoff: false, cardFileWarning: false,
      };
      return {
        getSnapshot: () => snapshot,
        subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
        update(patch) {
          let changed = false;
          for (const [key, value] of Object.entries(patch)) {
            if (snapshot[key] !== value) { snapshot[key] = value; changed = true; }
          }
          if (changed) for (const fn of listeners) fn();
        },
      };
    }

    function useSnapshot(store) {
      const [value, setValue] = React.useState(store.getSnapshot());
      React.useEffect(() => store.subscribe(() => setValue(store.getSnapshot())), [store]);
      return value;
    }

    /** One poller, started only by the panel. GET /pending doubles as the heartbeat. */
    function createPoller(store) {
      const runtime = { timer: undefined, refs: 0, inFlight: false, stopped: false };

      function url(name, session, root) {
        const base = new URL('.', document.baseURI);
        const target = new URL(`${root}/${name}`, base);
        if (session) target.searchParams.set('session', session);
        return target.toString();
      }

      async function request(name, body, session, root = NEGOTIATION) {
        const controller = new AbortController();
        const timer = window.setTimeout(() => controller.abort(), 8000);
        try {
          const response = await fetch(url(name, session, root), {
            method: body === undefined ? 'GET' : 'POST',
            credentials: 'same-origin',
            cache: 'no-store',
            headers: body === undefined ? undefined : { 'content-type': 'application/json' },
            body: body === undefined ? undefined : JSON.stringify(body),
            signal: controller.signal,
          });
          const payload = await response.json().catch(() => undefined);
          if (!response.ok || (payload && payload.ok === false)) {
            const error = new Error('host rejected the request');
            error.code = 'http';
            error.status = response.status;
            throw error;
          }
          return payload;
        } finally {
          window.clearTimeout(timer);
        }
      }

      function schedule(ms) {
        if (runtime.stopped) return;
        window.clearTimeout(runtime.timer);
        runtime.timer = window.setTimeout(poll, ms);
      }

      async function poll() {
        if (runtime.inFlight || runtime.stopped) return;
        runtime.inFlight = true;
        const session = store.getSnapshot().sessionId;
        try {
          const [pending, state] = await Promise.all([
            request('pending', undefined, session),
            request('state', undefined, session),
          ]);
          // A session switch or panel close while the request was in flight makes
          // these responses stale; never write them into the new session's view.
          if (runtime.stopped || store.getSnapshot().sessionId !== session) return;
          if (pending && pending.ok === true) {
            store.update({
              enabled: pending.enabled === true,
              approved: pending.approved === true,
              pending: pending.pending || null,
            });
          }
          if (state && state.ok === true) {
            store.update({
              enabled: state.enabled === true,
              approved: state.approved === true,
              approvedAt: typeof state.approvedAt === 'number' ? state.approvedAt : null,
              brief: typeof state.brief === 'string' ? state.brief : '',
              cwd: typeof state.cwd === 'string' ? state.cwd : '',
              round: Number.isInteger(state.round) ? state.round : 0,
              assessment: state.assessment || null,
              cardFileWarning: state.cardFileWarning === true,
            });
          }
        } catch {
          // A transient failure leaves the last known view intact.
        } finally {
          runtime.inFlight = false;
          const snapshot = store.getSnapshot();
          schedule(snapshot.pending ? 2000 : (snapshot.open ? 3000 : 9000));
        }
      }

      return {
        request,
        watch(sessionId) {
          runtime.stopped = false;
          runtime.refs += 1;
          store.update({ sessionId });
          poll();
        },
        unwatch() {
          runtime.refs -= 1;
          if (runtime.refs <= 0) {
            runtime.refs = 0;
            runtime.stopped = true;
            window.clearTimeout(runtime.timer);
          }
        },
        refresh() { poll(); },
      };
    }

    /**
     * Close the negotiation session, then send the approved card as the first
     * message of a fresh conversation and open it. Uses DSH's own session UI
     * services so the result is a normal conversation, not a plugin-owned one.
     */
    async function handoff(services, poller, finalText, currentId, cwd, translate) {
      const ui = services.uiWorkspace;
      const sessions = services.sessions;
      if (!ui || !sessions || typeof ui.archiveSession !== 'function'
        || typeof ui.openSession !== 'function'
        || typeof sessions.create !== 'function' || typeof sessions.using !== 'function') {
        return { ok: false, message: translate('panel.handoffMissing') };
      }
      // Create and send first. Only then archive the negotiation session, so a
      // failed create or prompt never destroys a session that still holds work.
      let nextId = '';
      try {
        nextId = await sessions.create(cwd ? { cwd } : undefined);
        await sessions.using(nextId, { source: 'controllerOperation' }, async reference => {
          await reference.ready;
          const result = await reference.binding.session.prompt(
            [{ type: 'text', text: finalText }], 'queue',
          );
          if (!result || result.ok !== true) throw new Error('prompt not accepted');
        });
      } catch (error) {
        return { ok: false, message: translate('panel.handoffCreateFailed') };
      }
      // Copy the approved record to the new id before archiving the source, so
      // systemPrompt.section keeps guarding the work in the new conversation.
      let adopted = true;
      try {
        await poller.request('adopt', { session: nextId, from: currentId }, currentId);
      } catch (error) {
        adopted = false;
      }
      // The requirement is already safe in the new session from here on.
      try {
        await ui.archiveSession(currentId, { stopActivity: true });
      } catch (error) {
        // Archiving is best effort: the new conversation is already started.
      }
      const done = translate('panel.handoffDone');
      const suffix = adopted ? '' : ` ${translate('panel.handoffAdoptFailed')}`;
      try {
        ui.openSession(nextId);
        return { ok: true, warning: !adopted, message: `${done}${suffix}` };
      } catch (error) {
        return {
          ok: false, warning: !adopted,
          message: `${translate('panel.handoffOpenFailed').replace('{id}', nextId)}${suffix}`,
        };
      }
    }

    function QuestionCard(props) {
      const { question, index, translate } = props;
      const options = Array.isArray(question.options) ? question.options : [];
      const [selected, setSelected] = React.useState(() => options[0] ? [options[0].label] : []);
      const [custom, setCustom] = React.useState('');
      const answer = () => ({ id: question.id, selected, custom });

      React.useEffect(() => {
        props.register(question.id, answer);
        return () => props.unregister(question.id);
      });

      return h('section', { className: 'pe-question' },
        h('div', { className: 'pe-qhead' },
          h('span', { className: 'pe-index' }, String(index + 1)),
          h('span', { className: 'pe-title' }, question.title || translate('panel.questions').replace('{n}', '1')),
        ),
        h('p', { className: 'pe-detail' }, question.question),
        question.detail ? h('p', { className: 'pe-detail' }, question.detail) : null,
        options.map(option => h('label', { key: option.label, className: 'pe-option' },
          h('input', {
            type: 'checkbox',
            checked: selected.includes(option.label),
            onChange: () => setSelected(current => current.includes(option.label)
              ? current.filter(value => value !== option.label) : [...current, option.label]),
          }),
          h('span', null, option.label),
          option.description ? h('span', { className: 'pe-option-desc' }, option.description) : null,
        )),
        question.allowCustom === false ? null : h('textarea', {
          className: 'pe-custom', rows: 2, placeholder: translate('panel.custom'),
          value: custom, onChange: event => setCustom(event.target.value),
        }),
      );
    }

    function ReviewCard(props) {
      const { pending, translate, custom, onCustom, inputRef } = props;
      const assessment = pending.assessment || {};
      const issues = Array.isArray(assessment.issues) ? assessment.issues : [];
      return h('section', { className: 'pe-review' },
        h('div', { className: 'pe-assess' },
          h('div', { className: 'pe-assess-head' },
            translate('panel.assessment').replace('{score}', String(assessment.score ?? 0)),
          ),
          issues.map((issue, index) => h('div', { key: index, className: 'pe-issue', 'data-kind': issue.severity },
            translate('panel.issue')
              .replace('{kind}', translate(issue.severity === 'error' ? 'kind.error' : 'kind.warn'))
              .replace('{text}', issue.message || ''),
          )),
          assessment.ok === false ? h('div', { className: 'pe-blocked' }, translate('panel.blocked')) : null,
        ),
        h('pre', { className: 'pe-card' }, pending.card || pending.detail || ''),
        h('textarea', {
          ref: inputRef, className: 'pe-custom', rows: 3,
          placeholder: translate('panel.reviewCustom'), value: custom,
          onChange: event => onCustom(event.target.value),
        }),
      );
    }

    function NegotiationPanel(props) {
      const { store, poller, translate, services } = props;
      const snapshot = useSnapshot(store);
      const answers = React.useRef(new Map());
      const reviewInput = React.useRef(null);
      const dialog = React.useRef(null);
      const restoreFocus = React.useRef(null);
      const handoffRef = React.useRef(false);
      const [notice, setNotice] = React.useState('');
      const [reviewCustom, setReviewCustom] = React.useState('');
      const pending = snapshot.pending;

      React.useEffect(() => { setReviewCustom(''); }, [pending && pending.id]);

      React.useEffect(() => {
        if (!snapshot.open || !snapshot.sessionId) return undefined;
        restoreFocus.current = document.activeElement;
        poller.watch(snapshot.sessionId);
        return () => {
          poller.unwatch();
          const target = restoreFocus.current;
          restoreFocus.current = null;
          if (target && typeof target.focus === 'function') queueMicrotask(() => target.focus());
        };
      }, [snapshot.open, snapshot.sessionId, poller]);

      React.useEffect(() => {
        if (!snapshot.open) return undefined;
        queueMicrotask(() => dialog.current?.focus?.());
        const onKey = event => {
          if (event.key === 'Escape' && !handoffRef.current) {
            event.preventDefault();
            store.update({ open: false });
          }
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
      }, [snapshot.open, store]);

      React.useEffect(() => {
        const shown = notice !== '' ? notice : snapshot.notice;
        if (shown === '') return undefined;
        const timer = window.setTimeout(() => {
          setNotice('');
          store.update({ notice: '' });
        }, 6000);
        return () => window.clearTimeout(timer);
      }, [notice, snapshot.notice, store]);

      React.useEffect(() => {
        if (snapshot.cardFileWarning && snapshot.approved) {
          setNotice(translate('panel.cardFileFailed'));
        }
      }, [snapshot.cardFileWarning, snapshot.approved, translate]);

      if (!snapshot.open) return null;

      const register = (id, getter) => { answers.current.set(id, getter); };
      const unregister = id => { answers.current.delete(id); };
      const shownNotice = notice !== '' ? notice : snapshot.notice;
      const failText = error => (error && error.code === 'http' ? translate('panel.failed') : translate('panel.network'));
      const isReview = Boolean(pending && pending.kind === 'review');

      async function runHandoff() {
        if (handoffRef.current) return;
        const sessionAtStart = store.getSnapshot().sessionId;
        if (sessionAtStart === '') return;
        handoffRef.current = true;
        try {
          store.update({ handoff: true, busy: true });
          setNotice(translate('panel.handoff'));
          let state = null;
          for (let index = 0; index < 12; index += 1) {
            state = await poller.request('state', undefined, sessionAtStart).catch(() => null);
            if (store.getSnapshot().sessionId !== sessionAtStart) return;
            const failed = Boolean(state && state.lastError
              && state.lastError.code === 'persist-failed'
              && state.lastError.sessionId === sessionAtStart);
            if (failed || (state && state.approved === true
              && typeof state.brief === 'string' && state.brief !== '')) break;
            await new Promise(resolve => window.setTimeout(resolve, 300));
          }
          if (store.getSnapshot().sessionId !== sessionAtStart) return;
          const storageFailed = Boolean(state && state.lastError
            && state.lastError.code === 'persist-failed'
            && state.lastError.sessionId === sessionAtStart);
          const ready = state && state.approved === true
            && typeof state.brief === 'string' && state.brief !== '';
          if (!ready) {
            const message = storageFailed
              ? translate('panel.handoffStorageFailed')
              : translate('panel.handoffCreateFailed');
            setNotice(message);
            store.update({ handoff: false, busy: false, notice: message });
            return;
          }
          const result = await handoff(
            services, poller, state.brief, sessionAtStart, state.cwd || snapshot.cwd, translate,
          );
          if (store.getSnapshot().sessionId !== sessionAtStart) return;
          const message = state.cardFileWarning === true
            ? `${result.message} ${translate('panel.cardFileFailed')}`
            : result.message;
          store.update({ handoff: false, busy: false, notice: message });
          if (result.ok) {
            setNotice('');
            store.update({ open: false });
          }
        } finally {
          handoffRef.current = false;
          if (store.getSnapshot().sessionId !== sessionAtStart) {
            store.update({ handoff: false, busy: false });
          }
        }
      }

      async function submit(list, reason, afterApproval) {
        if (!pending) return;
        if (store.getSnapshot().sessionId !== snapshot.sessionId) return;
        store.update({ busy: true });
        try {
          if (reason) {
            await poller.request('cancel', { session: snapshot.sessionId, id: pending.id, reason });
          } else {
            await poller.request('answer', { session: snapshot.sessionId, id: pending.id, answers: list });
          }
          if (store.getSnapshot().sessionId !== snapshot.sessionId) return;
          setNotice('');
          store.update({ busy: false, notice: '' });
          poller.refresh();
          if (afterApproval && store.getSnapshot().sessionId === snapshot.sessionId) void runHandoff();
        } catch (error) {
          if (store.getSnapshot().sessionId !== snapshot.sessionId) return;
          setNotice(failText(error));
          store.update({ busy: false });
        }
      }

      const submitQuestions = () => submit([...answers.current.values()].map(getter => getter()));

      const submitReview = action => {
        if (action === REVIEW.edit && reviewCustom.trim() === '') {
          reviewInput.current?.focus?.();
          return;
        }
        submit(
          [{ id: 'review', selected: [action], custom: action === REVIEW.edit ? reviewCustom : '' }],
          undefined, action === REVIEW.approve,
        );
      };

      const toggleOn = async () => {
        try {
          await poller.request('toggle', { session: snapshot.sessionId, enabled: true });
          store.update({ enabled: true, notice: '' });
        } catch (error) {
          store.update({ notice: failText(error) });
        }
      };

      const toInput = () => {
        if (typeof bridge.setDraft !== 'function' || !snapshot.brief) return;
        if (bridge.sessionId !== snapshot.sessionId) return;
        if ((bridge.guard?.chips ?? 0) > 0 || bridge.guard?.phase !== 'plain') {
          setNotice(translate('action.locked'));
          return;
        }
        bridge.setDraft(snapshot.brief);
        setNotice(translate('panel.filled'));
      };

      const body = !snapshot.enabled
        ? h('p', { className: 'pe-empty' }, translate('panel.closed'))
        : !pending
          ? h('p', { className: 'pe-empty' }, translate('panel.empty'))
          : isReview
            ? h(ReviewCard, { pending, translate, custom: reviewCustom, onCustom: setReviewCustom, inputRef: reviewInput })
            : h('div', { className: 'pe-list' },
              h('h3', { className: 'pe-section-title' },
                pending.kind === 'challenge' ? translate('panel.challenge') : translate('panel.questions').replace('{n}', String((pending.questions || []).length)),
              ),
              (pending.questions || []).map((question, index) =>
                h(QuestionCard, { key: `${pending.id}-${question.id}`, question, index, translate, register, unregister }),
              ),
            );

      return h('div', {
        className: 'pe-overlay', 'data-prompt-enhancer-negotiation': '',
        onMouseDown: event => {
          if (event.target === event.currentTarget && !handoffRef.current) store.update({ open: false });
        },
      },
        h('style', { dangerouslySetInnerHTML: { __html: NEGOTIATION_CSS } }),
        h('div', {
          className: 'pe-dialog', role: 'dialog', 'aria-modal': 'true',
          'aria-label': translate('panel.title'), tabIndex: -1, ref: dialog,
        },
          h('header', { className: 'pe-head' },
            h('div', null,
              h('strong', null, translate('panel.title')),
              h('span', { className: 'pe-sub' }, translate('panel.subtitle')),
            ),
            h('button', {
              type: 'button', className: 'pe-close', title: translate('panel.close'),
              'aria-label': translate('panel.close'),
              disabled: handoffRef.current,
              onClick: () => store.update({ open: false }),
            }, '×'),
          ),
          shownNotice ? h('div', { className: 'pe-notice', role: 'alert' }, shownNotice) : null,
          !snapshot.enabled
            ? h('button', { type: 'button', className: 'pe-primary', onClick: toggleOn }, translate('action.label'))
            : body,
          pending ? h('footer', { className: 'pe-actions' },
            isReview
              ? h('div', { className: 'pe-action-row' },
                h('button', {
                  type: 'button', className: 'pe-primary',
                  disabled: snapshot.busy || pending.assessment?.ok === false,
                  'aria-busy': snapshot.busy ? 'true' : undefined,
                  onClick: () => submitReview(REVIEW.approve),
                }, snapshot.busy ? translate('panel.busy') : translate('panel.confirm')),
                h('button', {
                  type: 'button', className: 'pe-secondary', disabled: snapshot.busy,
                  onClick: () => submitReview(REVIEW.again),
                }, translate('panel.again')),
                h('button', {
                  type: 'button', className: 'pe-secondary', disabled: snapshot.busy,
                  onClick: () => submitReview(REVIEW.edit),
                }, translate('panel.edit')),
              )
              : h('div', { className: 'pe-action-row' },
                h('button', {
                  type: 'button', className: 'pe-primary', disabled: snapshot.busy,
                  'aria-busy': snapshot.busy ? 'true' : undefined,
                  onClick: submitQuestions,
                }, snapshot.busy ? translate('panel.busy') : translate('panel.submit')),
                h('button', {
                  type: 'button', className: 'pe-secondary', disabled: snapshot.busy,
                  onClick: () => submit(false, 'skipped'),
                }, translate('panel.skip')),
              ),
            h('button', {
              type: 'button', className: 'pe-link', disabled: snapshot.busy,
              onClick: () => submit(false, isReview ? 'abandon' : 'dismissed'),
            }, translate(isReview ? 'panel.abandon' : 'panel.dismiss')),
          ) : null,
          snapshot.approved && snapshot.brief ? h('button', {
            type: 'button', className: 'pe-link', onClick: toInput,
          }, translate('panel.toInput')) : null,
        ),
      );
    }

    /** The composer button: left click rewrites the draft, right click negotiates. */
    function PromptEnhancer(props) {
      const readInput = typeof props.useInput === 'function' ? props.useInput : undefined;
      const draft = readInput ? readInput(state => (state && typeof state === 'object' && typeof state.draft === 'string' ? state.draft : '')) : '';
      const phase = readInput ? readInput(state => (state && typeof state === 'object' && typeof state.phase === 'string' ? state.phase : 'plain')) : 'plain';
      const chips = readInput ? readInput(state => (state && typeof state === 'object' && Array.isArray(state.occurrences) ? state.occurrences.length : 0)) : 0;
      const text = typeof draft === 'string' ? draft : '';
      const [busy, setBusy] = React.useState(false);
      const [notice, setNotice] = React.useState(null);
      const store = props.store;
      const snapshot = useSnapshot(store);
      const translate = props.translate;
      const action = props.inputActions;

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
      bridge.guard = guard.current;
      React.useEffect(() => {
        bridge.setDraft = typeof action?.setDraft === 'function' ? value => action.setDraft(value) : null;
        bridge.sessionId = typeof props.sessionId === 'string' ? props.sessionId : '';
      }, [action, props.sessionId]);
      React.useEffect(() => {
        const next = typeof props.sessionId === 'string' ? props.sessionId : '';
        const previous = store.getSnapshot().sessionId;
        // The panel lives in the root shell.overlay and survives a session switch;
        // close it so no answer or handoff can target the newly selected session.
        if (previous !== '' && previous !== next && store.getSnapshot().open) {
          store.update({
            open: false, busy: false, handoff: false,
            notice: translate('panel.sessionChanged'),
          });
        }
        store.update({ sessionId: next });
      }, [props.sessionId, store, translate]);

      const ready = text.trim() !== '' && typeof action?.setDraft === 'function';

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

      const runEnhance = async () => {
        if (busy) return;
        if (typeof action?.setDraft !== 'function') {
          setNotice({ kind: 'error', text: translate('action.locked') });
          return;
        }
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
            method: 'POST', credentials: 'same-origin',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ sessionId: props.sessionId, text: sent }),
            signal: controller.signal,
          });
          status = response.status;
          payload = await response.json().catch(() => undefined);
        } catch {
          if (!controller.signal.aborted) setNotice({ kind: 'error', text: translate('action.network') });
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

      const openNegotiation = () => {
        if (typeof props.sessionId !== 'string' || props.sessionId === '') return;
        store.update({ open: !snapshot.open });
      };

      const count = snapshot.pending && Array.isArray(snapshot.pending.questions)
        ? snapshot.pending.questions.length : 0;
      const negotiationLabel = snapshot.pending
        ? (snapshot.pending.kind === 'review'
          ? translate('pill.review')
          : translate('pill.pending').replace('{n}', String(count || 1)))
        : '';

      return h('div', { className: 'pe-root', 'data-prompt-enhancer': '' },
        h('style', { dangerouslySetInnerHTML: { __html: CSS } }),
        h('button', {
          type: 'button',
          className: 'pe-button',
          'data-ready': ready ? 'true' : 'false',
          'data-busy': busy ? 'true' : 'false',
          'aria-disabled': busy ? 'true' : undefined,
          'aria-busy': busy ? 'true' : undefined,
          'aria-haspopup': 'dialog',
          'aria-expanded': snapshot.open ? 'true' : 'false',
          'aria-label': `${translate('action.title')}。${translate('action.negotiate')}`,
          title: translate('action.title'),
          onClick: runEnhance,
          onContextMenu: event => {
            event.preventDefault();
            openNegotiation();
          },
          onKeyDown: event => {
            if (event.shiftKey && (event.key === 'Enter' || event.key === ' ')) {
              event.preventDefault();
              openNegotiation();
            }
          },
        },
          h('span', { className: 'pe-icon' }, busy ? SPINNER : SPARK),
          h('span', { className: 'pe-label' }, translate(busy ? 'action.busy' : 'action.label')),
          negotiationLabel === '' ? null : h('span', { className: 'pe-badge' }, negotiationLabel),
        ),
        h('span', { className: 'pe-hint' }, translate('action.negotiate')),
        notice === null ? null : h('span', {
          className: 'pe-notice',
          'data-kind': notice.kind,
          role: notice.kind === 'error' ? 'alert' : undefined,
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
        fill: 'currentColor', opacity: '0.65',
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
      '.pe-button:disabled,.pe-button[aria-disabled="true"]{cursor:default;opacity:.6}',
      '.pe-button[data-ready="false"] .pe-icon{opacity:.55}',
      '.pe-button:focus-visible{outline:var(--dsw-focus-ring-width,2px) solid ',
      'var(--dsw-focus-ring-color,var(--dsw-alias-brand-primary));outline-offset:1px}',
      '.pe-icon{display:grid;place-items:center;width:14px;height:14px;flex:none}',
      '.pe-icon svg{display:block;width:14px;height:14px}',
      '.pe-spinner{animation:pe-spin 1.1s linear infinite}',
      '.pe-badge{padding:0 5px;border-radius:var(--dsw-radius-md,6px);',
      'background:var(--dsw-alias-brand-primary);color:var(--dsw-alias-bg-base);font-size:11px}',
      '.pe-hint{font-size:11px;line-height:16px;color:var(--dsw-alias-label-secondary);',
      'white-space:nowrap;opacity:0;transition:opacity .12s ease}',
      '.pe-root:hover .pe-hint,.pe-root:focus-within .pe-hint{opacity:1}',
      '.pe-notice{font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary);',
      'max-width:min(100%,420px);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.pe-notice[data-kind="error"]{color:var(--dsw-alias-state-error-primary)}',
      '@keyframes pe-spin{to{transform:rotate(360deg)}}',
      '@media (prefers-reduced-motion: reduce){.pe-spinner{animation:none}}',
    ].join('');

    const NEGOTIATION_CSS = [
      '.pe-overlay{position:fixed;inset:0;display:flex;align-items:center;justify-content:center;',
      'padding:16px;pointer-events:auto;font:inherit;',
      'background:var(--dsw-alias-bg-mask-1);backdrop-filter:var(--dsw-mask-blur)}',
      '.pe-dialog{pointer-events:auto;display:flex;flex-direction:column;gap:10px;',
      'width:min(760px,100%);max-height:84vh;overflow-y:auto;box-sizing:border-box;',
      'padding:18px;border-radius:var(--dsw-radius-md,12px);',
      'background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);',
      'box-shadow:var(--dsw-elevation-prominent,0 12px 36px rgba(0,0,0,.2))}',
      '.pe-dialog:focus{outline:none}',
      '.pe-head{display:flex;align-items:flex-start;justify-content:space-between;gap:12px}',
      '.pe-head strong{display:block;font-size:15px;line-height:20px}',
      '.pe-sub{display:block;font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary)}',
      '.pe-close{border:0;background:transparent;color:var(--dsw-alias-label-secondary);',
      'font-size:20px;line-height:20px;cursor:pointer;padding:0 4px}',
      '.pe-list{display:flex;flex-direction:column;gap:12px}',
      '.pe-section-title{margin:0;font-size:13px;color:var(--dsw-alias-label-secondary)}',
      '.pe-question{padding:12px;border-radius:var(--dsw-radius-md,8px);',
      'background:var(--dsw-alias-bg-layer-1);display:flex;flex-direction:column;gap:8px}',
      '.pe-qhead{display:flex;align-items:center;gap:8px}',
      '.pe-index{display:inline-grid;place-items:center;width:20px;height:20px;border-radius:50%;',
      'background:var(--dsw-alias-bg-overlay);font-size:11px}',
      '.pe-title{font-size:13px;font-weight:600}',
      '.pe-detail{margin:0;font-size:13px;line-height:20px;white-space:pre-wrap}',
      '.pe-option{display:flex;align-items:center;gap:8px;font-size:13px;line-height:20px;cursor:pointer}',
      '.pe-option-desc{color:var(--dsw-alias-label-secondary);font-size:12px}',
      '.pe-custom{width:100%;box-sizing:border-box;resize:vertical;font:inherit;font-size:13px;',
      'padding:8px;border-radius:var(--dsw-radius-md,6px);border:1px solid var(--dsw-alias-border-l2);',
      'background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary)}',
      '.pe-review{display:flex;flex-direction:column;gap:10px}',
      '.pe-card{margin:0;max-height:38vh;overflow:auto;white-space:pre-wrap;word-break:break-word;',
      'font:inherit;font-size:13px;line-height:20px;padding:12px;border-radius:var(--dsw-radius-md,8px);',
      'background:var(--dsw-alias-bg-layer-1)}',
      '.pe-assess{padding:10px;border-radius:var(--dsw-radius-md,8px);',
      'background:var(--dsw-alias-bg-layer-1);display:flex;flex-direction:column;gap:4px}',
      '.pe-assess-head{font-size:13px;font-weight:600}',
      '.pe-issue{font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary)}',
      '.pe-issue[data-kind="error"]{color:var(--dsw-alias-state-error-primary)}',
      '.pe-blocked{font-size:12px;color:var(--dsw-alias-state-error-primary)}',
      '.pe-actions{display:flex;flex-wrap:wrap;align-items:center;gap:8px;',
      'border-top:1px solid var(--dsw-alias-border-l1);padding-top:10px}',
      '.pe-action-row{display:flex;flex-wrap:wrap;gap:8px;flex:1}',
      '.pe-primary{border:0;border-radius:var(--dsw-radius-md,6px);',
      'background:var(--dsw-alias-brand-primary);color:var(--dsw-alias-bg-base);',
      'padding:6px 12px;font:inherit;font-size:12px;cursor:pointer}',
      '.pe-secondary{border:1px solid var(--dsw-alias-border-l2);background:transparent;',
      'color:var(--dsw-alias-label-primary);border-radius:var(--dsw-radius-md,6px);',
      'padding:6px 12px;font:inherit;font-size:12px;cursor:pointer}',
      '.pe-link{border:0;background:transparent;color:var(--dsw-alias-label-secondary);',
      'font:inherit;font-size:12px;cursor:pointer}',
      '.pe-empty{font-size:13px;line-height:20px;color:var(--dsw-alias-label-secondary);margin:0}',
      '.pe-notice[role="status"]{white-space:normal}',
      '.pe-primary:disabled,.pe-secondary:disabled,.pe-link:disabled{cursor:default;opacity:.45}',
    ].join('');

    return {
      inject: ['slots', 'locale', 'uiWorkspace', 'sessions'],
      apply(ctx) {
        const translate = ctx.locale.bind('prompt-enhancer');
        ctx.effect(() => ctx.locale.register('prompt-enhancer', { zh, en }), 'prompt-enhancer: dictionaries');
        const store = createStore();
        const poller = createPoller(store);
        const services = { uiWorkspace: ctx.uiWorkspace, sessions: ctx.sessions };

        ctx.effect(() => ctx.slots.inject('conversation.composer.dock', () => ctx.slots.register({
          name: 'conversation.composer.dock',
          id: 'prompt-enhancer',
          order: 2,
          inject: () => ({ translate, store, services }),
        }, PromptEnhancer)));

        ctx.effect(() => ctx.slots.inject('shell.overlay', () => ctx.slots.register({
          name: 'shell.overlay',
          id: 'prompt-enhancer.negotiation',
          inject: () => ({ store, poller, translate, services }),
        }, NegotiationPanel)));
      },
    };
  },
});
