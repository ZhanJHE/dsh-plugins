/**
 * Client half of the prompt-quickfill subpackage.
 *
 * One composer-dock trigger plus one root `shell.overlay` popover. The trigger
 * only owns a button; the popover owns the preset library and calls back into
 * the trigger's captured `inputActions.setDraft`. No DOM outside the slots is
 * written and no stacking literal is used: `shell.overlay` owns the layer.
 */
window.__ModuleLoader__.load({
  id: '@local/prompt-quickfill',
  factory(require) {
    const React = require('react');
    const { useState, useEffect, useCallback, useRef, useSyncExternalStore } = React;
    const h = React.createElement;

    const NS = 'prompt-quickfill';
    const ROUTE = '/dsh-prompt-quickfill';
    const MAX_PRESETS = 50;
    const MAX_NAME = 60;
    const MAX_TEXT = 8000;
    const REQUEST_TIMEOUT_MS = 8000;

    const zh = {
      'action.label': '快捷提示词',
      'action.title': '打开自定义提示词列表，点一条把正文填入输入框。',
      'panel.title': '快捷提示词',
      'panel.subtitle': '点一条填入输入框；草稿非空时先确认。',
      'panel.empty': '还没有提示词。点「新增提示词」创建第一条。',
      'panel.loading': '正在读取提示词…',
      'panel.loadFailed': '读取提示词失败。',
      'panel.retry': '重试',
      'panel.close': '关闭',
      'panel.add': '新增提示词',
      'panel.name': '名称（可留空，取正文首行）',
      'panel.namePlaceholder': '例如：代码审查',
      'panel.text': '提示词正文',
      'panel.textPlaceholder': '填入输入框的完整文本',
      'panel.save': '保存',
      'panel.saving': '保存中…',
      'panel.cancel': '取消',
      'panel.edit': '编辑',
      'panel.delete': '删除',
      'panel.up': '上移',
      'panel.down': '下移',
      'panel.deleteConfirm': '删除「{name}」？此操作不可撤销。',
      'panel.deleteAction': '确认删除',
      'panel.fillConfirm': '当前输入框已有内容。填入「{name}」会替换草稿，引用 chip 也会被清掉。',
      'panel.fillReplace': '替换草稿',
      'notice.emptyText': '正文不能为空。',
      'notice.nameTooLong': '名称最多 60 个字符。',
      'notice.textTooLong': '正文最多 8000 个字符。',
      'notice.listFull': '最多保存 50 条预设。',
      'notice.unknownPreset': '这条预设已不存在，列表已刷新。',
      'notice.corrupt': '预设文件损坏，请修复或删除后重试。',
      'notice.writeFailed': '预设文件保存失败，请检查磁盘权限。',
      'notice.locked': '输入框正在提交或已被占用，稍后再试。',
      'notice.noComposer': '当前输入框不支持写入。',
      'notice.saved': '已保存',
      'notice.timeout': '请求超时，请重试。',
      'notice.unavailable': 'Host 未提供快捷提示词接口，请确认插件已启用并重启后重试。',
      'notice.network': '没有连上本地服务，请刷新后重试。',
      'notice.unauthorized': '页面尚未通过认证，请刷新后重试。',
      'notice.server': '服务暂时不可用，请稍后重试。',
      'notice.failed': '操作失败，请重试。',
    };

    const en = {
      'action.label': 'Quick prompts',
      'action.title': 'Open the custom prompt library; click one to fill the composer.',
      'panel.title': 'Quick prompts',
      'panel.subtitle': 'Click one to fill the composer. A non-empty draft asks first.',
      'panel.empty': 'No prompts yet. Choose "Add prompt" to create the first one.',
      'panel.loading': 'Loading prompts…',
      'panel.loadFailed': 'Could not load prompts.',
      'panel.retry': 'Retry',
      'panel.close': 'Close',
      'panel.add': 'Add prompt',
      'panel.name': 'Name (optional; defaults to the first line)',
      'panel.namePlaceholder': 'For example: code review',
      'panel.text': 'Prompt text',
      'panel.textPlaceholder': 'The text inserted into the composer',
      'panel.save': 'Save',
      'panel.saving': 'Saving…',
      'panel.cancel': 'Cancel',
      'panel.edit': 'Edit',
      'panel.delete': 'Delete',
      'panel.up': 'Move up',
      'panel.down': 'Move down',
      'panel.deleteConfirm': 'Delete "{name}"? This cannot be undone.',
      'panel.deleteAction': 'Delete',
      'panel.fillConfirm': 'The composer already holds content. Filling "{name}" replaces the draft and drops reference chips.',
      'panel.fillReplace': 'Replace draft',
      'notice.emptyText': 'The prompt text cannot be empty.',
      'notice.nameTooLong': 'The name must stay within 60 characters.',
      'notice.textTooLong': 'The text must stay within 8000 characters.',
      'notice.listFull': 'At most 50 prompts can be stored.',
      'notice.unknownPreset': 'That prompt no longer exists; the list was refreshed.',
      'notice.corrupt': 'The preset file is unreadable; fix or remove it, then retry.',
      'notice.writeFailed': 'The preset file could not be saved; check disk permissions.',
      'notice.locked': 'The composer is submitting or locked right now. Try again in a moment.',
      'notice.noComposer': 'This composer does not accept a draft write.',
      'notice.saved': 'Saved',
      'notice.timeout': 'The request timed out. Try again.',
      'notice.unavailable': 'The Host did not expose the quick-prompt route. Confirm the plugin is enabled and restarted.',
      'notice.network': 'The local Host is unreachable. Check the page connection.',
      'notice.unauthorized': 'This page is not authenticated yet. Reload and retry.',
      'notice.server': 'The service is temporarily unavailable. Try again.',
      'notice.failed': 'The request failed. Try again.',
    };

    const ERROR_KEY = {
      'invalid-name': 'notice.nameTooLong',
      'invalid-text': 'notice.textTooLong',
      'list-full': 'notice.listFull',
      'unknown-preset': 'notice.unknownPreset',
      'store-corrupt': 'notice.corrupt',
      'write-failed': 'notice.writeFailed',
    };

    const LIST_ICON = h('svg', { viewBox: '0 0 16 16', 'aria-hidden': 'true' },
      h('path', { d: 'M2.5 4h11M2.5 8h11M2.5 12h6', fill: 'none', stroke: 'currentColor', 'stroke-width': 1.5, 'stroke-linecap': 'round' }),
      h('path', { d: 'M12.6 9.4l.7 1.6 1.6.7-1.6.7-.7 1.6-.7-1.6-1.6-.7 1.6-.7z', fill: 'currentColor' }),
    );

    function firstLine(text) {
      const line = typeof text === 'string' ? text.split('\n')[0].trim() : '';
      return line.length > 80 ? `${line.slice(0, 80)}…` : line;
    }

    /** One shared snapshot: the trigger owns it, the overlay consumes it. */
    function createOverlayStore() {
      let snapshot = null;
      const listeners = new Set();
      const notify = () => {
        for (const listener of [...listeners]) listener();
      };
      const close = (restoreFocus = true) => {
        const value = snapshot;
        if (value === null) return;
        snapshot = null;
        notify();
        if (restoreFocus && value.trigger && typeof value.trigger.focus === 'function') {
          queueMicrotask(() => {
            try {
              value.trigger.focus();
            } catch {
              /* The composer may have gone away. */
            }
          });
        }
      };
      return {
        getSnapshot: () => snapshot,
        subscribe(fn) {
          listeners.add(fn);
          return () => { listeners.delete(fn); };
        },
        open(value) {
          snapshot = { ...value, close };
          notify();
        },
        close,
      };
    }

    /**
     * One request with a bounded lifetime. The caller's signal (component
     * close/unmount) cancels it too, so a closed popover never commits state.
     */
    async function request(method, body, outerSignal) {
      const controller = new AbortController();
      const timer = window.setTimeout(() => controller.abort('timeout'), REQUEST_TIMEOUT_MS);
      const relay = () => controller.abort('closed');
      if (outerSignal) outerSignal.addEventListener('abort', relay);
      try {
        const response = await fetch(ROUTE, {
          method,
          credentials: 'same-origin',
          cache: 'no-store',
          headers: body === undefined ? undefined : { 'content-type': 'application/json' },
          body: body === undefined ? undefined : JSON.stringify(body),
          signal: controller.signal,
        });
        const data = await response.json().catch(() => undefined);
        if (!response.ok || !data || data.ok !== true) {
          const error = new Error('request rejected');
          error.status = response.status;
          error.code = data && typeof data.code === 'string' ? data.code : '';
          error.serverMessage = data && typeof data.message === 'string' ? data.message : '';
          throw error;
        }
        return data;
      } finally {
        window.clearTimeout(timer);
        if (outerSignal) outerSignal.removeEventListener('abort', relay);
      }
    }

    function messageFor(error, translate) {
      if (error && error.name === 'AbortError') return translate('notice.timeout');
      if (error && (error.code === 'store-corrupt' || error.code === 'write-failed')
        && typeof error.serverMessage === 'string' && error.serverMessage !== '') {
        return error.serverMessage;
      }
      const key = error && typeof error.code === 'string' ? ERROR_KEY[error.code] : undefined;
      if (key !== undefined) return translate(key);
      if (error && (error.status === 401 || error.status === 403)) return translate('notice.unauthorized');
      if (error && error.status === 404) return translate('notice.unavailable');
      if (error && typeof error.status === 'number' && error.status >= 500) return translate('notice.server');
      if (!error || typeof error.status !== 'number') return translate('notice.network');
      return translate('notice.failed');
    }

    /** Composer dock trigger: button only; the library lives in shell.overlay. */
    function QuickfillTrigger(props) {
      const { store, translate, inputActions } = props;
      const sessionId = typeof props.sessionId === 'string' ? props.sessionId : '';
      const readInput = typeof props.useInput === 'function' ? props.useInput : undefined;
      const draft = readInput
        ? readInput(state => (state && typeof state === 'object' && typeof state.draft === 'string' ? state.draft : ''))
        : '';
      const phase = readInput
        ? readInput(state => (state && typeof state === 'object' && typeof state.phase === 'string' ? state.phase : 'plain'))
        : 'plain';
      const chips = readInput
        ? readInput(state => (state && typeof state === 'object' && Array.isArray(state.occurrences) ? state.occurrences.length : 0))
        : 0;
      const current = useSyncExternalStore(store.subscribe, store.getSnapshot);
      const buttonRef = useRef(null);
      const guard = useRef({ draft: '', phase: 'plain', chips: 0 });

      guard.current = {
        draft: typeof draft === 'string' ? draft : '',
        phase: typeof phase === 'string' ? phase : 'plain',
        chips: Number.isFinite(chips) ? chips : 0,
      };

      const isOpen = current !== null && current.sessionId === sessionId;
      const canFill = Boolean(inputActions) && typeof inputActions.setDraft === 'function';

      // A popover opened for one Session must never survive into the next one.
      useEffect(() => {
        const value = store.getSnapshot();
        if (value !== null && value.sessionId !== sessionId) store.close(false);
      }, [sessionId, store]);

      // Unmounting this seat closes its popover as well.
      useEffect(() => () => {
        const value = store.getSnapshot();
        if (value !== null && value.sessionId === sessionId) store.close(false);
      }, [sessionId, store]);

      const toggle = () => {
        if (store.getSnapshot() !== null) {
          store.close();
          return;
        }
        if (sessionId === '') return;
        const button = buttonRef.current;
        store.open({
          sessionId,
          trigger: button,
          anchor: () => (button ? button.getBoundingClientRect() : null),
          read: () => guard.current,
          apply: text => {
            if (!canFill) return false;
            inputActions.setDraft(text);
            return true;
          },
        });
      };

      return h('div', { className: 'pqf-root', 'data-prompt-quickfill': '' },
        h('style', { dangerouslySetInnerHTML: { __html: CSS } }),
        h('button', {
          ref: buttonRef,
          type: 'button',
          className: 'pqf-button',
          'data-open': isOpen ? 'true' : 'false',
          'aria-haspopup': 'dialog',
          'aria-expanded': isOpen ? 'true' : 'false',
          'aria-label': translate('action.title'),
          title: translate('action.title'),
          disabled: !canFill || sessionId === '',
          onClick: toggle,
        },
          h('span', { className: 'pqf-icon', 'aria-hidden': 'true' }, LIST_ICON),
          h('span', { className: 'pqf-label' }, translate('action.label')),
        ),
      );
    }

    /** Root overlay: the preset library, its editor and one-fill confirmation. */
    function QuickfillOverlay(props) {
      const { store, translate } = props;
      const current = useSyncExternalStore(store.subscribe, store.getSnapshot);
      const [position, setPosition] = useState(null);
      const [status, setStatus] = useState('idle');
      const [presets, setPresets] = useState([]);
      const [error, setError] = useState('');
      const [notice, setNotice] = useState('');
      const [view, setView] = useState('list');
      const [form, setForm] = useState({ id: '', name: '', text: '' });
      const [busy, setBusy] = useState(false);
      const [pendingDelete, setPendingDelete] = useState(null);
      const [pendingFill, setPendingFill] = useState(null);
      const panelRef = useRef(null);
      const focusedFor = useRef(null);
      const controllerRef = useRef(undefined);

      const load = useCallback(async () => {
        if (controllerRef.current !== undefined) controllerRef.current.abort();
        const controller = new AbortController();
        controllerRef.current = controller;
        setStatus('loading');
        setError('');
        try {
          const data = await request('GET', undefined, controller.signal);
          if (controller.signal.aborted) return;
          setPresets(Array.isArray(data.presets) ? data.presets : []);
          setStatus('ready');
        } catch (caught) {
          if (controller.signal.aborted) return;
          setStatus('error');
          setError(messageFor(caught, translate));
        }
      }, [translate]);

      // Open resets the view and pulls a fresh list; close aborts and clears it.
      useEffect(() => {
        if (current === null) {
          if (controllerRef.current !== undefined) controllerRef.current.abort();
          setStatus('idle');
          setPresets([]);
          setError('');
          setNotice('');
          setView('list');
          setForm({ id: '', name: '', text: '' });
          setBusy(false);
          setPendingDelete(null);
          setPendingFill(null);
          setPosition(null);
          focusedFor.current = null;
          return;
        }
        void load();
      }, [current, load]);

      // Anchor the panel just above the dock button, clamped into the viewport.
      useEffect(() => {
        if (current === null) return undefined;
        const update = () => {
          const anchor = typeof current.anchor === 'function' ? current.anchor() : null;
          if (anchor === null) {
            store.close(false);
            return;
          }
          const width = Math.min(440, Math.max(200, window.innerWidth - 16));
          const left = Math.min(Math.max(anchor.left, 8), Math.max(8, window.innerWidth - width - 8));
          const above = anchor.top;
          const below = window.innerHeight - anchor.bottom;
          if (above >= 260 || above >= below) {
            setPosition({ left, width, bottom: Math.max(8, window.innerHeight - anchor.top + 8) });
          } else {
            setPosition({ left, width, top: Math.min(anchor.bottom + 8, Math.max(8, window.innerHeight - 160)) });
          }
        };
        update();
        window.addEventListener('resize', update);
        window.addEventListener('scroll', update, true);
        return () => {
          window.removeEventListener('resize', update);
          window.removeEventListener('scroll', update, true);
        };
      }, [current, store]);

      // Focus the dialog once per open, after the first measured position exists.
      useEffect(() => {
        if (current === null || position === null) return;
        if (focusedFor.current === current) return;
        focusedFor.current = current;
        panelRef.current?.focus?.();
      }, [current, position]);

      // A click outside the popover (or on the trigger) closes it.
      useEffect(() => {
        if (current === null) return undefined;
        const onDown = event => {
          const panel = panelRef.current;
          if (panel !== null && panel.contains(event.target)) return;
          if (current.trigger && current.trigger.contains(event.target)) return;
          store.close(false);
        };
        document.addEventListener('pointerdown', onDown, true);
        return () => document.removeEventListener('pointerdown', onDown, true);
      }, [current, store]);

      // Escape leaves the editor first, then closes the popover.
      useEffect(() => {
        if (current === null) return undefined;
        const onKey = event => {
          if (event.key !== 'Escape') return;
          event.preventDefault();
          event.stopPropagation();
          if (view !== 'list') {
            setView('list');
            setPendingDelete(null);
            setPendingFill(null);
            return;
          }
          store.close();
        };
        window.addEventListener('keydown', onKey, true);
        return () => window.removeEventListener('keydown', onKey, true);
      }, [current, store, view]);

      useEffect(() => {
        if (notice === '') return undefined;
        const timer = window.setTimeout(() => setNotice(''), 3000);
        return () => window.clearTimeout(timer);
      }, [notice]);

      const mutate = useCallback(async action => {
        if (controllerRef.current !== undefined) controllerRef.current.abort();
        const controller = new AbortController();
        controllerRef.current = controller;
        setBusy(true);
        setNotice('');
        setError('');
        try {
          const data = await request('POST', action, controller.signal);
          if (controller.signal.aborted) return false;
          setPresets(Array.isArray(data.presets) ? data.presets : []);
          setStatus('ready');
          return true;
        } catch (caught) {
          if (!controller.signal.aborted) setNotice(messageFor(caught, translate));
          return false;
        } finally {
          if (!controller.signal.aborted) setBusy(false);
        }
      }, [translate]);

      const fill = preset => {
        const target = store.getSnapshot();
        if (target === null || typeof target.apply !== 'function') {
          setNotice(translate('notice.noComposer'));
          return;
        }
        const guard = typeof target.read === 'function' ? target.read() : null;
        if (guard !== null && guard.phase !== 'plain') {
          setPendingFill(null);
          setNotice(translate('notice.locked'));
          return;
        }
        if (target.apply(preset.text) === false) {
          setNotice(translate('notice.noComposer'));
          return;
        }
        store.close();
      };

      const requestFill = preset => {
        const target = store.getSnapshot();
        const guard = target !== null && typeof target.read === 'function' ? target.read() : null;
        if (guard === null) return;
        if (guard.phase !== 'plain') {
          setNotice(translate('notice.locked'));
          return;
        }
        if ((guard.chips ?? 0) > 0 || (typeof guard.draft === 'string' && guard.draft.trim() !== '')) {
          setPendingFill(preset);
          return;
        }
        fill(preset);
      };

      const startCreate = () => {
        setForm({ id: '', name: '', text: '' });
        setPendingDelete(null);
        setPendingFill(null);
        setView('form');
      };

      const startEdit = preset => {
        setForm({ id: preset.id, name: preset.name, text: preset.text });
        setPendingDelete(null);
        setPendingFill(null);
        setView('form');
      };

      const submitForm = async () => {
        if (busy) return;
        if (form.text.trim() === '') {
          setNotice(translate('notice.emptyText'));
          return;
        }
        if (form.name.trim().length > MAX_NAME) {
          setNotice(translate('notice.nameTooLong'));
          return;
        }
        if (form.text.length > MAX_TEXT) {
          setNotice(translate('notice.textTooLong'));
          return;
        }
        const action = form.id === ''
          ? { action: 'create', name: form.name, text: form.text }
          : { action: 'update', id: form.id, name: form.name, text: form.text };
        const saved = await mutate(action);
        if (!saved) return;
        setView('list');
        setForm({ id: '', name: '', text: '' });
        setNotice(translate('notice.saved'));
      };

      const remove = async preset => {
        if (busy) return;
        const removed = await mutate({ action: 'delete', id: preset.id });
        if (removed) setPendingDelete(null);
      };

      const move = async (preset, direction) => {
        if (busy) return;
        await mutate({ action: 'move', id: preset.id, direction });
      };

      if (current === null) return null;

      const style = position === null
        ? undefined
        : {
          left: position.left,
          width: position.width,
          ...(position.top === undefined ? { bottom: position.bottom } : { top: position.top }),
        };

      const header = h('header', { className: 'pqf-head' },
        h('div', { className: 'pqf-head-text' },
          h('strong', null, translate('panel.title')),
          h('span', { className: 'pqf-sub' }, translate('panel.subtitle')),
        ),
        h('button', {
          type: 'button',
          className: 'pqf-close',
          title: translate('panel.close'),
          'aria-label': translate('panel.close'),
          onClick: () => store.close(),
        }, '×'),
      );

      const listBody = presets.length === 0
        ? h('p', { className: 'pqf-empty' }, translate('panel.empty'))
        : h('div', { className: 'pqf-list' },
          presets.map((preset, index) => h('div', { key: preset.id, className: 'pqf-row' },
            h('button', {
              type: 'button',
              className: 'pqf-row-main',
              disabled: busy,
              title: preset.text,
              onClick: () => requestFill(preset),
            },
              h('span', { className: 'pqf-row-name' }, preset.name),
              h('span', { className: 'pqf-row-preview' }, firstLine(preset.text)),
            ),
            h('div', { className: 'pqf-row-actions' },
              h('button', {
                type: 'button', className: 'pqf-icon', disabled: busy || index === 0,
                title: translate('panel.up'), 'aria-label': translate('panel.up'),
                onClick: () => move(preset, 'up'),
              }, '↑'),
              h('button', {
                type: 'button', className: 'pqf-icon', disabled: busy || index === presets.length - 1,
                title: translate('panel.down'), 'aria-label': translate('panel.down'),
                onClick: () => move(preset, 'down'),
              }, '↓'),
              h('button', {
                type: 'button', className: 'pqf-icon', disabled: busy,
                title: translate('panel.edit'), 'aria-label': translate('panel.edit'),
                onClick: () => startEdit(preset),
              }, '✎'),
              h('button', {
                type: 'button', className: 'pqf-icon pqf-danger', disabled: busy,
                title: translate('panel.delete'), 'aria-label': translate('panel.delete'),
                onClick: () => setPendingDelete(preset),
              }, '×'),
            ),
          )),
        );

      const foot = h('div', { className: 'pqf-foot' },
        h('button', {
          type: 'button',
          className: 'pqf-add',
          disabled: busy || presets.length >= MAX_PRESETS,
          title: presets.length >= MAX_PRESETS ? translate('notice.listFull') : translate('panel.add'),
          onClick: startCreate,
        }, translate('panel.add')),
      );

      const fillConfirm = pendingFill === null ? null : h('div', { className: 'pqf-confirm', role: 'alert' },
        h('p', null, translate('panel.fillConfirm').replace('{name}', pendingFill.name)),
        h('div', { className: 'pqf-form-actions' },
          h('button', {
            type: 'button', className: 'pqf-primary', disabled: busy,
            onClick: () => { setPendingFill(null); fill(pendingFill); },
          }, translate('panel.fillReplace')),
          h('button', {
            type: 'button', className: 'pqf-secondary',
            onClick: () => setPendingFill(null),
          }, translate('panel.cancel')),
        ),
      );

      const deleteConfirm = pendingDelete === null ? null : h('div', { className: 'pqf-confirm', role: 'alert' },
        h('p', null, translate('panel.deleteConfirm').replace('{name}', pendingDelete.name)),
        h('div', { className: 'pqf-form-actions' },
          h('button', {
            type: 'button', className: 'pqf-primary', disabled: busy,
            onClick: () => void remove(pendingDelete),
          }, busy ? translate('panel.saving') : translate('panel.deleteAction')),
          h('button', {
            type: 'button', className: 'pqf-secondary', disabled: busy,
            onClick: () => setPendingDelete(null),
          }, translate('panel.cancel')),
        ),
      );

      const formNode = h('form', {
        className: 'pqf-form',
        onSubmit: event => { event.preventDefault(); void submitForm(); },
      },
        h('label', { className: 'pqf-field' },
          h('span', null, translate('panel.name')),
          h('input', {
            type: 'text', className: 'pqf-input', value: form.name, maxLength: MAX_NAME,
            placeholder: translate('panel.namePlaceholder'),
            onChange: event => setForm(currentForm => ({ ...currentForm, name: event.target.value })),
          }),
        ),
        h('label', { className: 'pqf-field' },
          h('span', null, translate('panel.text')),
          h('textarea', {
            className: 'pqf-textarea', rows: 6, value: form.text, maxLength: MAX_TEXT,
            placeholder: translate('panel.textPlaceholder'),
            onChange: event => setForm(currentForm => ({ ...currentForm, text: event.target.value })),
          }),
        ),
        h('div', { className: 'pqf-form-actions' },
          h('button', {
            type: 'submit', className: 'pqf-primary', disabled: busy,
          }, busy ? translate('panel.saving') : translate('panel.save')),
          h('button', {
            type: 'button', className: 'pqf-secondary', disabled: busy,
            onClick: () => { setView('list'); setNotice(''); },
          }, translate('panel.cancel')),
        ),
      );

      const loadingNode = h('p', { className: 'pqf-empty' }, translate('panel.loading'));
      const errorNode = h('div', { className: 'pqf-error', role: 'alert' },
        h('p', null, error === '' ? translate('panel.loadFailed') : error),
        h('button', { type: 'button', className: 'pqf-secondary', onClick: () => void load() }, translate('panel.retry')),
      );

      let body;
      if (status === 'loading') body = loadingNode;
      else if (status === 'error') body = errorNode;
      else if (view === 'form') body = formNode;
      else {
        body = h('div', { className: 'pqf-body' },
          fillConfirm,
          fillConfirm === null ? deleteConfirm : null,
          fillConfirm !== null || deleteConfirm !== null ? null : listBody,
          fillConfirm !== null || deleteConfirm !== null ? null : foot,
        );
      }

      return h('div', { className: 'pqf-layer' },
        h('style', { dangerouslySetInnerHTML: { __html: CSS } }),
        position === null ? null : h('div', {
          ref: panelRef,
          className: 'pqf-panel',
          role: 'dialog',
          'aria-modal': 'false',
          'aria-label': translate('panel.title'),
          tabIndex: -1,
          style,
        },
          header,
          notice === '' ? null : h('div', { className: 'pqf-notice', role: 'alert' }, notice),
          body,
        ),
      );
    }

    const CSS = [
      '.pqf-root{display:inline-flex;align-items:center;gap:8px;min-width:0}',
      '.pqf-button{display:inline-flex;align-items:center;gap:6px;height:24px;padding:0 8px;border:0;',
      'border-radius:var(--dsw-radius-md,6px);background:transparent;color:var(--dsw-alias-label-secondary);',
      'font:inherit;font-size:12px;line-height:18px;white-space:nowrap;cursor:pointer;',
      'transition:background .12s ease,color .12s ease}',
      '.pqf-button:hover:not(:disabled),.pqf-button[data-open="true"]{background:var(--dsw-alias-interactive-bg-hover,var(--dsw-alias-bg-layer-2));',
      'color:var(--dsw-alias-label-primary)}',
      '.pqf-button:disabled{cursor:default;opacity:.55}',
      '.pqf-button:focus-visible{outline:var(--dsw-focus-ring-width,2px) solid ',
      'var(--dsw-focus-ring-color,var(--dsw-alias-brand-primary));outline-offset:1px}',
      '.pqf-icon{display:grid;place-items:center;width:14px;height:14px;flex:none}',
      '.pqf-icon svg{display:block;width:14px;height:14px}',
      '.pqf-layer{position:fixed;inset:0;pointer-events:none;font:inherit}',
      '.pqf-panel{position:fixed;pointer-events:auto;display:flex;flex-direction:column;gap:8px;',
      'box-sizing:border-box;max-height:min(60vh,520px);padding:12px;overflow:hidden;',
      'border-radius:var(--dsw-radius-md,12px);background:var(--dsw-alias-bg-layer-2);',
      'color:var(--dsw-alias-label-primary);',
      'box-shadow:var(--dsw-elevation-prominent,0 12px 36px rgba(0,0,0,.2))}',
      '.pqf-panel:focus{outline:none}',
      '.pqf-head{display:flex;align-items:flex-start;justify-content:space-between;gap:8px}',
      '.pqf-head-text{display:flex;flex-direction:column;gap:2px;min-width:0}',
      '.pqf-head-text strong{font-size:13px;line-height:18px}',
      '.pqf-sub{font-size:11px;line-height:15px;color:var(--dsw-alias-label-secondary)}',
      '.pqf-close,.pqf-icon{border:0;background:transparent;color:var(--dsw-alias-label-secondary);',
      'border-radius:var(--dsw-radius-md,6px);font:inherit;cursor:pointer}',
      '.pqf-close{width:24px;height:24px;font-size:16px;line-height:1}',
      '.pqf-icon{width:24px;height:24px;font-size:12px;flex:none}',
      '.pqf-close:hover,.pqf-icon:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover,var(--dsw-alias-bg-layer-2));',
      'color:var(--dsw-alias-label-primary)}',
      '.pqf-close:focus-visible,.pqf-icon:focus-visible,.pqf-row-main:focus-visible,',
      '.pqf-primary:focus-visible,.pqf-secondary:focus-visible,.pqf-add:focus-visible,',
      '.pqf-input:focus-visible,.pqf-textarea:focus-visible{outline:var(--dsw-focus-ring-width,2px) solid ',
      'var(--dsw-focus-ring-color,var(--dsw-alias-brand-primary));outline-offset:1px}',
      '.pqf-close:disabled,.pqf-icon:disabled,.pqf-primary:disabled,.pqf-secondary:disabled,.pqf-add:disabled,',
      '.pqf-row-main:disabled{cursor:default;opacity:.5}',
      '.pqf-body{display:flex;flex-direction:column;gap:8px;min-height:0}',
      '.pqf-list{display:flex;flex-direction:column;gap:2px;overflow-y:auto;min-height:0}',
      '.pqf-row{display:flex;align-items:center;gap:2px}',
      '.pqf-row-main{flex:1;min-width:0;display:flex;flex-direction:column;align-items:flex-start;gap:2px;',
      'padding:6px 8px;border:0;border-radius:var(--dsw-radius-md,6px);background:transparent;',
      'color:inherit;font:inherit;text-align:left;cursor:pointer}',
      '.pqf-row-main:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover,var(--dsw-alias-bg-layer-2))}',
      '.pqf-row-name{max-width:100%;font-size:13px;line-height:18px;font-weight:600;',
      'overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.pqf-row-preview{max-width:100%;font-size:12px;line-height:16px;color:var(--dsw-alias-label-secondary);',
      'overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.pqf-row-actions{display:flex;align-items:center;gap:0;flex:none}',
      '.pqf-danger:hover:not(:disabled){color:var(--dsw-alias-state-error-primary)}',
      '.pqf-empty{margin:0;padding:12px 4px;font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary)}',
      '.pqf-error{display:flex;flex-direction:column;gap:8px;padding:8px 4px;font-size:12px;line-height:18px}',
      '.pqf-error p{margin:0;color:var(--dsw-alias-state-error-primary)}',
      '.pqf-notice{padding:6px 8px;border-radius:var(--dsw-radius-md,6px);',
      'background:var(--dsw-alias-bg-layer-1,var(--dsw-alias-bg-layer-2));',
      'font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary)}',
      '.pqf-confirm{display:flex;flex-direction:column;gap:8px;padding:8px;',
      'border-radius:var(--dsw-radius-md,8px);background:var(--dsw-alias-bg-layer-1,var(--dsw-alias-bg-layer-2))}',
      '.pqf-confirm p{margin:0;font-size:12px;line-height:18px;color:var(--dsw-alias-label-primary)}',
      '.pqf-foot{display:flex;justify-content:flex-start;padding-top:2px}',
      '.pqf-add{padding:2px 8px;border:0;border-radius:var(--dsw-radius-md,6px);background:transparent;',
      'color:var(--dsw-alias-brand-primary);font:inherit;font-size:12px;line-height:18px;cursor:pointer}',
      '.pqf-add:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover,var(--dsw-alias-bg-layer-2))}',
      '.pqf-form{display:flex;flex-direction:column;gap:8px;min-height:0}',
      '.pqf-field{display:flex;flex-direction:column;gap:4px;font-size:11px;line-height:15px;',
      'color:var(--dsw-alias-label-secondary)}',
      '.pqf-input,.pqf-textarea{box-sizing:border-box;width:100%;padding:6px 8px;',
      'border:1px solid var(--dsw-alias-border-1,var(--dsw-alias-bg-layer-1,transparent));',
      'border-radius:var(--dsw-radius-md,6px);background:var(--dsw-alias-bg-base,transparent);',
      'color:var(--dsw-alias-label-primary);font:inherit;font-size:12px;line-height:18px}',
      '.pqf-textarea{resize:vertical;min-height:96px;max-height:36vh}',
      '.pqf-form-actions{display:flex;align-items:center;gap:8px;flex-wrap:wrap}',
      '.pqf-primary{padding:4px 12px;border:0;border-radius:var(--dsw-radius-md,6px);',
      'background:var(--dsw-alias-brand-primary);color:var(--dsw-alias-bg-base);font:inherit;',
      'font-size:12px;line-height:18px;cursor:pointer}',
      '.pqf-secondary{padding:4px 12px;border:0;border-radius:var(--dsw-radius-md,6px);',
      'background:var(--dsw-alias-bg-layer-1,var(--dsw-alias-bg-layer-2));',
      'color:var(--dsw-alias-label-primary);font:inherit;font-size:12px;line-height:18px;cursor:pointer}',
      '.pqf-primary:hover:not(:disabled){filter:brightness(1.05)}',
      '.pqf-secondary:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover,var(--dsw-alias-bg-layer-2))}',
    ].join('');

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        const translate = ctx.locale.bind(NS);
        ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'prompt-quickfill: dictionaries');

        const store = createOverlayStore();

        ctx.effect(() => ctx.slots.inject('conversation.composer.dock', () => ctx.slots.register({
          name: 'conversation.composer.dock',
          id: 'prompt-quickfill',
          order: 3,
          inject: () => ({ translate, store }),
        }, QuickfillTrigger)));

        ctx.effect(() => ctx.slots.inject('shell.overlay', () => ctx.slots.register({
          name: 'shell.overlay',
          id: 'prompt-quickfill.presets',
          inject: () => ({ translate, store }),
        }, QuickfillOverlay)));
      },
    };
  },
});
