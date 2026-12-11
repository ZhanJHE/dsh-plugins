/**
 * ZhanJH的插件包 — merged Client entry.
 * Generated from 10 functional client.js files by scripts/merge-clients.mjs.
 * Each module lives in its own IIFE so its const/let names never collide; the
 * root factory's require is passed through, so React and builtin modules resolve
 * exactly as they did when each file was a standalone factory.
 */
window.__ModuleLoader__.load({
  id: '@local/ck-plugin-suite',
  factory(require) {
    const modules = new Map()
const turnChime = ((require) => {


    // Tunables stay inside this subpackage; no shared Config is touched.
    const TURNS_PATH = '/dsh-turn-chime/turns'
    const SIGNAL_DELAY_MS = 150
    const PULL_RETRY_MS = 300
    const MAX_PULL_RETRIES = 2
    const MAX_SEEN_KEYS = 400
    const FAILED_REASONS = new Set(['error', 'failed', 'aborted', 'cancelled', 'canceled'])

    // Runtime dictionaries live here because a Client bundle cannot import
    // locale/*.json (those files only carry Plugin Manager `meta` copy).
    const zh = {
      'notify.title': 'DeepSeek Harness',
      'notify.body': '本轮已完成',
      'notify.body.failure': '本轮执行失败',
    };
    const en = {
      'notify.title': 'DeepSeek Harness',
      'notify.body': 'The turn has finished.',
      'notify.body.failure': 'The turn failed.',
    };

    /**
     * The AudioContext lives in the owning effect, never at module scope.
     * `disposed` blocks any creation after that effect has been cleaned up.
     */
    function unlockAudio(audioRef) {
      try {
        if (!audioRef || audioRef.disposed) return null;
        if (audioRef.current !== null) {
          if (audioRef.current.state === 'suspended') audioRef.current.resume().catch(() => {});
          return audioRef.current;
        }
        const Ctor = window.AudioContext || window.webkitAudioContext;
        if (!Ctor || audioRef.disposed) return null;
        audioRef.current = new Ctor();
        if (audioRef.current.state === 'suspended') audioRef.current.resume().catch(() => {});
        return audioRef.current;
      } catch {
        audioRef.current = null;
        return null;
      }
    }

    /**
     * Two short sine tones, quiet enough to run beside other audio.
     * `onResolved(audible)` is called exactly once: false when the tones were
     * scheduled, true when the browser refused or stalled the context.
     */
    function playChime(audioRef, onResolved) {
      const context = unlockAudio(audioRef);
      if (context === null) {
        onResolved(true);
        return;
      }
      let settled = false;
      const resolve = audible => {
        if (settled) return;
        settled = true;
        onResolved(audible);
      };
      const play = () => {
        try {
          const start = context.currentTime + 0.02;
          const tones = [[880, 0], [1174.66, 0.16]];
          for (const tone of tones) {
            const frequency = tone[0];
            const offset = tone[1];
            const oscillator = context.createOscillator();
            const gain = context.createGain();
            oscillator.type = 'sine';
            oscillator.frequency.setValueAtTime(frequency, start + offset);
            gain.gain.setValueAtTime(0.0001, start + offset);
            gain.gain.exponentialRampToValueAtTime(0.16, start + offset + 0.02);
            gain.gain.exponentialRampToValueAtTime(0.0001, start + offset + 0.42);
            oscillator.connect(gain);
            gain.connect(context.destination);
            oscillator.start(start + offset);
            oscillator.stop(start + offset + 0.46);
          }
          resolve(false);
        } catch {
          resolve(true);
        }
      };
      if (context.state === 'suspended') {
        context.resume().then(() => {
          if (context.state === 'running') play();
          else resolve(true);
        }, () => resolve(true));
        setTimeout(() => resolve(true), 500);
      } else {
        play();
      }
    }

    /** Show a system notification when the page already holds that permission. */
    function showNotification(translate, audible, bodyText) {
      try {
        if (typeof Notification === 'undefined') return false;
        if (Notification.permission !== 'granted') return false;
        const notice = new Notification(translate('notify.title'), {
          body: bodyText || translate('notify.body'),
          tag: 'turn-chime',
          silent: !audible,
        });
        notice.onclick = () => {
          try {
            window.focus();
            notice.close();
          } catch {
            /* Focus is best effort. */
          }
        };
        return true;
      } catch {
        /* Notification is optional. */
        return false;
      }
    }

    /** Ask once, from a user gesture, so the browser accepts the prompt. */
    function requestPermission() {
      try {
        if (typeof Notification === 'undefined') return;
        if (Notification.permission !== 'default') return;
        const pending = Notification.requestPermission();
        if (pending && typeof pending.catch === 'function') pending.catch(() => {});
      } catch {
        /* Permission stays refused. */
      }
    }

    /** True when the user is somewhere else: another app, a hidden or minimised window. */
    function isAway() {
      if (typeof document === 'undefined') return false;
      if (document.visibilityState === 'hidden' || document.hidden === true) return true;
      if (typeof document.hasFocus !== 'function') return false;
      return !document.hasFocus();
    }

    
  return {
      inject: ['locale', 'remote'],
      apply(ctx) {
        const translate = ctx.locale.bind('turn-chime');
        ctx.effect(() => ctx.locale.register('turn-chime', { zh, en }), 'turn-chime: dictionaries');

        const seen = new Set();
        const reported = new Set();
        const reportOnce = (key, message) => {
          if (reported.has(key)) return;
          reported.add(key);
          console.debug(`[turn-chime] ${message}`);
        };
        const timers = new Set();
        const later = (fn, delay) => {
          const timer = setTimeout(() => {
            timers.delete(timer);
            fn();
          }, delay);
          timers.add(timer);
        };

        let audioRef = null;
        ctx.effect(() => {
          const state = { current: null, disposed: false };
          audioRef = state;
          const unlock = () => {
            unlockAudio(state);
            requestPermission();
            if (typeof Notification !== 'undefined' && Notification.permission === 'denied') {
              reportOnce('notification-denied', 'desktop notifications are blocked; enable them in system settings');
            }
          };
          window.addEventListener('pointerdown', unlock, { once: true });
          window.addEventListener('keydown', unlock, { once: true });
          return () => {
            state.disposed = true;
            window.removeEventListener('pointerdown', unlock);
            window.removeEventListener('keydown', unlock);
            if (state.current !== null) {
              try {
                state.current.close();
              } catch {
                /* Already closed. */
              }
              state.current = null;
            }
            if (audioRef === state) audioRef = null;
          };
        }, 'turn-chime: gesture unlock');

        const notifyTurn = turn => {
          if (!isAway()) return;
          const failed = FAILED_REASONS.has(turn.reason);
          const body = failed ? translate('notify.body.failure') : translate('notify.body');
          playChime(audioRef, audible => {
            showNotification(translate, audible, body);
          });
        };

        const pullTurns = async (sessionId, attempt) => {
          try {
            const response = await fetch(TURNS_PATH, { credentials: 'same-origin' });
            if (!response.ok) return;
            const payload = await response.json();
            if (!payload || payload.ok !== true || !Array.isArray(payload.turns)) return;
            let matched = false;
            let hadSessionRecord = false;
            for (const turn of payload.turns) {
              if (!turn || typeof turn !== 'object') continue;
              if (sessionId && turn.sessionId !== sessionId) continue;
              hadSessionRecord = true;
              const key = `${turn.sessionId}:${turn.seq}`;
              if (seen.has(key)) continue;
              seen.add(key);
              matched = true;
              notifyTurn(turn);
            }
            if (seen.size > MAX_SEEN_KEYS) {
              const iterator = seen.values();
              for (let i = 0; i < MAX_SEEN_KEYS / 2 && !iterator.done; i += 1) seen.delete(iterator.next().value);
            }
            // The durable event can commit slightly after the status signal;
            // retry a bounded number of times before giving up on this signal.
            if (!matched && !hadSessionRecord && attempt < MAX_PULL_RETRIES) {
              later(() => { void pullTurns(sessionId, attempt + 1); }, PULL_RETRY_MS);
            }
          } catch {
            /* A failed pull is retried by the next status signal. */
          }
        };

        ctx.effect(() => {
          const stop = ctx.remote.$on('api-session/status', (sessionId, running) => {
            if (running !== false) return;
            later(() => { void pullTurns(sessionId, 0); }, SIGNAL_DELAY_MS);
          });
          return () => {
            stop();
            for (const timer of timers) clearTimeout(timer);
            timers.clear();
          };
        }, 'turn-chime: completion signal');
      },
    }
})(require);

modules.set('turnChime', turnChime);

const promptQuickfill = ((require) => {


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
    }
})(require);

modules.set('promptQuickfill', promptQuickfill);

const tokenUsage = ((require) => {


    const React = require('react')
    const h = React.createElement

    const NS = 'token-usage'
    const ROUTE_TODAY = '/dsh-token-usage/today'
    const ROUTE_SOURCES = '/dsh-token-usage/sources'
    const ROUTE_REVISION = '/dsh-token-usage/revision'
    const PANEL_KEY = 'token-usage'
    // Durable-ish session events drive refresh; the revision probe is only a
    // low-frequency safety net for sessions whose completion event is missed.
    const REFRESH_DEBOUNCE_MS = 120
    const REVISION_POLL_MS = 5_000
    const SELECT_SEP = '\t'

    // One debounced signal shared by the strip and the panel: any session
    // settling a turn asks every mounted consumer to read the host aggregate
    // once. A 5s revision probe only covers missed completion events.
    const refreshListeners = new Set()
    let refreshTimer
    function requestRefresh() {
      if (refreshTimer !== undefined) return
      refreshTimer = setTimeout(() => {
        refreshTimer = undefined
        for (const listener of [...refreshListeners]) listener()
      }, REFRESH_DEBOUNCE_MS)
    }

    const RANGES = [7, 30, 90, 180, 365]

    /**
     * Series shown in the hover tooltip, in this order. Colours are deliberately
     * desaturated mid-tones: legible on the dark and the light theme without
     * neon glare. `total` follows the theme accent.
     */
    const SERIES = [
      { key: 'inputHit', labelKey: 'hit', color: '#6D8BAE', width: 1.3, opacity: 0.95 },
      { key: 'inputMiss', labelKey: 'miss', color: '#A57E4F', width: 1.3, opacity: 0.95 },
      { key: 'output', labelKey: 'output', color: '#5F8F79', width: 1.3, opacity: 0.95 },
      { key: 'total', labelKey: 'total', color: 'var(--dsw-alias-brand-primary)', width: 1.8, opacity: 0.95 },
    ]

    /** Pie palette: distinct mid-tones, one per model, reused cyclically. */
    const PIE_COLORS = [
      '#5B8DB8', '#B97A4E', '#6B9B6E', '#9B72A8', '#C06B6B',
      '#7FA9A0', '#A39A55', '#8E83A8', '#B48F6C', '#6E7E9B',
      '#8FA05C', '#A9768C',
    ]

    const DICT = {
      en: {
        title: 'Today tokens',
        panelTitle: 'Token usage',
        miss: 'Input (uncached)',
        hit: 'Input (cached)',
        output: 'Output',
        total: 'Total',
        chars: 'Characters',
        inputChars: 'Input characters',
        outputChars: 'Output characters',
        tokensPerChar: 'Tokens per character',
        detail: 'Details',
        close: 'Back to conversation',
        dailyAverage: 'Daily average',
        noData: 'No usage recorded in this range',
        scanning: 'Scanning history',
        unavailable: 'Unavailable',
        panelFailed: 'Token usage panel failed',
        remapHint: 'Provider mapping changed. History still uses the old mapping; reload the plugin to rescan.',
        sessions: 'Sessions',
        range7: '7 days',
        range30: '30 days',
        range90: '90 days',
        range180: '6 months',
        range365: '1 year',
        note: 'Counted from every committed model request. Input characters are the request context at call time; output characters are the generated text.',
        sourcesTitle: 'By endpoint / model',
        clearHighlight: 'Clear highlight',
        loading: 'Loading…',
        endpoint: 'Endpoint',
        addressUnknown: 'address not recorded',
        requests: 'Requests',
        share: 'Share',
        cacheHit: 'Cache hit',
        sourceNote: 'Two-level grouping: each endpoint expands to the models it served. Rows are informational; the ranking and every chart always cover all APIs. Renaming a provider route does not split history when its address is unchanged.',
        modelsTitle: 'By model',
        model: 'Model',
        expand: 'Expand models',
        collapse: 'Collapse models',
        modelNote: 'The ranking merges the same model across every endpoint, sorted by total tokens. Rows highlight only; the totals and charts stay on all APIs.',
        shareTitle: 'Actual model share',
        shareNote: 'Share of total tokens in the selected range. The same model is merged across all endpoints; the sum of every slice is the total above.',
      },
      zh: {
        title: '今日 Token',
        panelTitle: 'Token 用量',
        miss: '输入（未命中）',
        hit: '输入（命中）',
        output: '输出',
        total: '总数',
        chars: '字符数',
        inputChars: '输入字符',
        outputChars: '输出字符',
        tokensPerChar: 'Token / 字符',
        detail: '详情',
        close: '返回对话',
        dailyAverage: '日均',
        noData: '该区间没有用量记录',
        scanning: '正在统计历史',
        unavailable: '不可用',
        panelFailed: 'Token 用量面板渲染失败',
        remapHint: '接入点映射已变更，历史仍按旧映射归组；重载插件后会重扫。',
        sessions: '会话',
        range7: '近 7 天',
        range30: '近 30 天',
        range90: '近 90 天',
        range180: '近半年',
        range365: '近一年',
        note: '统计口径为每次已提交的模型请求。输入字符是调用时的请求上下文字符数，输出字符是生成文本的字符数。',
        sourcesTitle: '按接入点 / 模型',
        clearHighlight: '清除高亮',
        loading: '加载中…',
        endpoint: '接入点',
        addressUnknown: '地址未记录',
        requests: '请求',
        share: '占比',
        cacheHit: '缓存命中',
        sourceNote: '二级统计：按接入点分组，展开后是该接入点用到的模型。表格行只做高亮，统计与图表始终是全部接入点汇总。路由改名但地址不变时不会拆开历史。',
        modelsTitle: '模型排行',
        model: '模型',
        expand: '展开模型',
        collapse: '收起模型',
        modelNote: '排行把所有接入点上的同名模型合并统计，按总 Token 排序。点行只做高亮，统计卡片与曲线不随点击切换。',
        shareTitle: '模型实际占比',
        shareNote: '按所选区间的总 Token 计算，同名模型跨全部接入点合并，所有扇区相加等于上方总数。',
      },
    }

    const FALLBACK = DICT.zh

    function compact(value) {
      const n = Math.max(0, Math.round(Number(value) || 0))
      if (n < 1000) return String(n)
      if (n < 1000000) {
        const k = n / 1000
        if (k < 10) return `${k.toFixed(2)}k`
        if (k < 100) return `${k.toFixed(1)}k`
        return `${Math.round(k)}k`
      }
      const m = n / 1000000
      if (m < 10) return `${m.toFixed(2)}M`
      if (m < 1000) return `${m < 100 ? m.toFixed(1) : Math.round(m)}M`
      return `${(m / 1000).toFixed(2)}B`
    }

    function exact(value) {
      return Math.max(0, Math.round(Number(value) || 0)).toLocaleString()
    }

    function ratio(value) {
      const n = Number(value)
      if (!Number.isFinite(n) || n <= 0) return '—'
      if (n < 10) return n.toFixed(2)
      if (n < 100) return n.toFixed(1)
      return String(Math.round(n))
    }

    function percent(part, whole) {
      const p = Number(part)
      const w = Number(whole)
      if (!Number.isFinite(p) || !Number.isFinite(w) || w <= 0) return '—'
      return `${((p / w) * 100).toFixed(1)}%`
    }

    function shortDate(key) {
      return typeof key === 'string' && key.length >= 10 ? key.slice(5) : String(key)
    }

    const styles = {
      strip: {
        display: 'flex',
        alignItems: 'center',
        gap: '6px 14px',
        flexWrap: 'wrap',
        padding: '4px 16px',
        borderTop: '1px solid var(--dsw-alias-border-l1)',
        background: 'var(--dsw-alias-bg-base)',
        color: 'var(--dsw-alias-label-secondary)',
        fontSize: '12px',
        lineHeight: '18px',
        fontVariantNumeric: 'tabular-nums',
      },
      stripTitle: {
        color: 'var(--dsw-alias-label-secondary)',
        fontWeight: 500,
      },
      stripItem: {
        display: 'inline-flex',
        alignItems: 'baseline',
        gap: '4px',
        whiteSpace: 'nowrap',
      },
      stripKey: {
        color: 'var(--dsw-alias-label-secondary)',
      },
      stripValue: {
        color: 'var(--dsw-alias-label-primary)',
        fontWeight: 500,
      },
      stripTotal: {
        color: 'var(--dsw-alias-brand-primary)',
        fontWeight: 600,
      },
      stripButton: {
        marginLeft: 'auto',
        padding: '1px 8px',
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
      page: {
        display: 'flex',
        flexDirection: 'column',
        gap: '14px',
        flex: '1 1 auto',
        height: '100%',
        minHeight: 0,
        overflowY: 'auto',
        overflowX: 'auto',
        boxSizing: 'border-box',
        padding: '12px 24px 28px',
        paddingTop: 'calc(var(--dsh-frame-top-clearance, 48px) + 12px)',
        color: 'var(--dsw-alias-label-primary)',
      },
      header: {
        display: 'flex',
        alignItems: 'center',
        gap: '12px',
      },
      headerTitle: {
        fontSize: '16px',
        fontWeight: 600,
      },
      headerSpacer: {
        flex: '1 1 auto',
      },
      chips: {
        display: 'flex',
        gap: '8px',
        flexWrap: 'wrap',
      },
      chip: {
        display: 'inline-flex',
        alignItems: 'center',
        padding: '4px 13px',
        border: 'none',
        borderRadius: '999px',
        background: 'transparent',
        color: 'var(--dsw-alias-label-secondary)',
        fontSize: '12px',
        lineHeight: '20px',
        cursor: 'pointer',
        userSelect: 'none',
        outline: 'none',
        boxShadow: 'none',
        fontVariantNumeric: 'tabular-nums',
        transition: 'background-color 120ms ease, color 120ms ease',
      },
      stats: {
        display: 'grid',
        gridTemplateColumns: 'repeat(auto-fit, minmax(132px, 1fr))',
        gap: '10px',
      },
      stat: {
        border: '1px solid var(--dsw-alias-border-l1)',
        borderRadius: '10px',
        padding: '8px 12px',
        background: 'var(--dsw-alias-bg-layer-1)',
        display: 'flex',
        flexDirection: 'column',
        gap: '2px',
        minWidth: 0,
      },
      statKey: {
        fontSize: '12px',
        color: 'var(--dsw-alias-label-secondary)',
        whiteSpace: 'nowrap',
        overflow: 'hidden',
        textOverflow: 'ellipsis',
      },
      statValue: {
        fontSize: '18px',
        fontWeight: 600,
        fontVariantNumeric: 'tabular-nums',
      },
      statValueAccent: {
        fontSize: '18px',
        fontWeight: 600,
        color: 'var(--dsw-alias-brand-primary)',
        fontVariantNumeric: 'tabular-nums',
      },
      chartCard: {
        border: '1px solid var(--dsw-alias-border-l1)',
        borderRadius: '12px',
        background: 'var(--dsw-alias-bg-layer-1)',
        padding: '10px 12px 6px',
      },
      pieCard: {
        border: '1px solid var(--dsw-alias-border-l1)',
        borderRadius: '12px',
        background: 'var(--dsw-alias-bg-layer-1)',
        padding: '10px 12px 8px',
        display: 'flex',
        flexDirection: 'column',
        gap: '6px',
      },
      pieTitle: {
        fontSize: '12px',
        fontWeight: 600,
        color: 'var(--dsw-alias-label-primary)',
      },
      pieBody: {
        display: 'flex',
        alignItems: 'center',
        gap: '18px',
        flexWrap: 'wrap',
      },
      pieLegend: {
        flex: '1 1 260px',
        minWidth: '220px',
        maxHeight: '220px',
        overflowY: 'auto',
        display: 'flex',
        flexDirection: 'column',
        gap: '2px',
      },
      pieLegendHead: {
        display: 'grid',
        gridTemplateColumns: '10px minmax(0, 1fr) 62px 50px',
        gap: '8px',
        padding: '0 4px 2px',
        fontSize: '11px',
        color: 'var(--dsw-alias-label-secondary)',
      },
      pieLegendRow: {
        display: 'grid',
        gridTemplateColumns: '10px minmax(0, 1fr) 62px 50px',
        gap: '8px',
        alignItems: 'center',
        padding: '2px 4px',
        borderRadius: '6px',
        fontSize: '12px',
        fontVariantNumeric: 'tabular-nums',
      },
      pieSwatch: {
        width: '8px',
        height: '8px',
        borderRadius: '2px',
      },
      pieLegendName: {
        minWidth: 0,
        overflow: 'hidden',
        textOverflow: 'ellipsis',
        whiteSpace: 'nowrap',
        color: 'var(--dsw-alias-label-primary)',
      },
      pieLegendValue: {
        textAlign: 'right',
        color: 'var(--dsw-alias-label-secondary)',
      },
      pieLegendPercent: {
        textAlign: 'right',
        color: 'var(--dsw-alias-label-primary)',
        fontWeight: 500,
      },
      sourceCard: {
        border: '1px solid var(--dsw-alias-border-l1)',
        borderRadius: '12px',
        background: 'var(--dsw-alias-bg-layer-1)',
        padding: '10px 12px 8px',
        display: 'flex',
        flexDirection: 'column',
        gap: '4px',
      },
      sourceHead: {
        display: 'grid',
        gridTemplateColumns: 'minmax(0, 1.7fr) repeat(4, minmax(58px, 0.75fr))',
        gap: '8px',
        padding: '0 8px 2px',
        fontSize: '11px',
        color: 'var(--dsw-alias-label-secondary)',
      },
      sourceRow: {
        display: 'grid',
        gridTemplateColumns: 'minmax(0, 1.7fr) repeat(4, minmax(58px, 0.75fr))',
        gap: '8px',
        alignItems: 'center',
        padding: '5px 8px',
        borderRadius: '8px',
        fontSize: '12px',
        cursor: 'pointer',
        outline: 'none',
        fontVariantNumeric: 'tabular-nums',
        transition: 'background-color 120ms ease',
      },
      sourceName: {
        minWidth: 0,
        display: 'flex',
        flexDirection: 'column',
        gap: '1px',
      },
      sourceLabel: {
        color: 'var(--dsw-alias-label-primary)',
        fontWeight: 500,
        overflow: 'hidden',
        textOverflow: 'ellipsis',
        whiteSpace: 'nowrap',
      },
      sourceAddress: {
        fontSize: '11px',
        color: 'var(--dsw-alias-label-secondary)',
        overflow: 'hidden',
        textOverflow: 'ellipsis',
        whiteSpace: 'nowrap',
      },
      sourceNumber: {
        textAlign: 'right',
        fontVariantNumeric: 'tabular-nums',
      },
      sourceCaret: {
        flex: '0 0 14px',
        width: '14px',
        padding: 0,
        border: 'none',
        background: 'transparent',
        color: 'var(--dsw-alias-label-secondary)',
        fontSize: '11px',
        lineHeight: '16px',
        cursor: 'pointer',
        outline: 'none',
        boxShadow: 'none',
      },
      modelName: {
        paddingLeft: '17px',
        color: 'var(--dsw-alias-label-primary)',
        overflow: 'hidden',
        textOverflow: 'ellipsis',
        whiteSpace: 'nowrap',
      },
      modelOf: {
        paddingLeft: '17px',
        fontSize: '11px',
        color: 'var(--dsw-alias-label-secondary)',
        overflow: 'hidden',
        textOverflow: 'ellipsis',
        whiteSpace: 'nowrap',
      },
      rankHead: {
        display: 'grid',
        gridTemplateColumns: 'minmax(0, 1.7fr) repeat(3, minmax(58px, 0.75fr))',
        gap: '8px',
        padding: '0 8px 2px',
        fontSize: '11px',
        color: 'var(--dsw-alias-label-secondary)',
      },
      rankRow: {
        display: 'grid',
        gridTemplateColumns: 'minmax(0, 1.7fr) repeat(3, minmax(58px, 0.75fr))',
        gap: '8px',
        alignItems: 'center',
        padding: '5px 8px',
        borderRadius: '8px',
        fontSize: '12px',
        cursor: 'pointer',
        outline: 'none',
        fontVariantNumeric: 'tabular-nums',
        transition: 'background-color 120ms ease',
      },
      note: {
        fontSize: '11px',
        color: 'var(--dsw-alias-label-secondary)',
        lineHeight: '16px',
      },
      emptyCard: {
        textAlign: 'center',
        padding: '48px 0',
        color: 'var(--dsw-alias-label-secondary)',
        fontSize: '12px',
      },
    }

    function makeLabel(t) {
      return function label(key) {
        const text = t(key)
        return typeof text === 'string' && text !== key ? text : FALLBACK[key]
      }
    }

    /** Keep a render failure visible on the page and on disk instead of blanking the panel. */
    function reportPanelError(payload) {
      try {
        fetch('/dsh-token-usage/client-error', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(payload),
          keepalive: true,
        }).catch(() => {})
      } catch {
        // Reporting is best effort; the on-page message still renders.
      }
    }

    class PanelErrorBoundary extends React.Component {
      constructor(props) {
        super(props)
        this.state = { error: null }
      }

      componentDidCatch(error, info) {
        this.setState({ error })
        reportPanelError({
          message: String((error && error.message) || error),
          stack: String((error && error.stack) || '').slice(0, 4000),
          componentStack: String((info && info.componentStack) || '').slice(0, 4000),
        })
      }

      render() {
        if (this.state.error) {
          return h('div', {
            style: {
              padding: '24px',
              fontSize: '12px',
              lineHeight: '18px',
              color: 'var(--dsw-alias-state-error-primary)',
              whiteSpace: 'pre-wrap',
              fontFamily: 'ui-monospace, monospace',
            },
          }, `${(this.props.label && this.props.label('panelFailed')) || 'Token usage panel failed'}: ${String((this.state.error && this.state.error.message) || this.state.error)}`)
        }
        return this.props.children
      }
    }

    function useLiveJson(url) {
      const [state, setState] = React.useState({ data: null, failed: false })
      const [revision, setRevision] = React.useState(0)
      React.useEffect(() => {
        const listener = () => setRevision(value => value + 1)
        refreshListeners.add(listener)
        return () => { refreshListeners.delete(listener) }
      }, [])
      React.useEffect(() => {
        let stopped = false
        let inFlight = false
        const tick = async () => {
          if (inFlight) return
          inFlight = true
          try {
            const response = await fetch(url, { cache: 'no-store' })
            if (!response.ok) throw new Error(String(response.status))
            const body = await response.json()
            if (!stopped && body && typeof body === 'object') setState({ data: body, failed: false })
          } catch {
            if (!stopped) setState((previous) => ({ data: previous.data, failed: true }))
          } finally {
            inFlight = false
          }
        }
        tick()
        return () => {
          stopped = true
        }
      }, [url, revision])
      return state
    }

    function Stat({ label, value, accent }) {
      return h('div', { style: styles.stat }, [
        h('span', { key: 'k', style: styles.statKey }, label),
        h('span', { key: 'v', style: accent ? styles.statValueAccent : styles.statValue }, value),
      ])
    }

    function BarChart({ points, ariaLabel, tr }) {
      const wrapRef = React.useRef(null)
      const [width, setWidth] = React.useState(720)
      const [hover, setHover] = React.useState(null)

      React.useEffect(() => {
        const node = wrapRef.current
        if (!node || typeof ResizeObserver === 'undefined') return undefined
        const measure = () => {
          const next = Math.round(node.getBoundingClientRect().width)
          if (next > 0) setWidth(next)
        }
        measure()
        const observer = new ResizeObserver(measure)
        observer.observe(node)
        return () => observer.disconnect()
      }, [])

      const pad = { top: 16, right: 16, bottom: 24, left: 52 }
      const height = 220
      const viewWidth = Math.max(200, width)
      const innerWidth = Math.max(120, viewWidth - pad.left - pad.right)
      const innerHeight = height - pad.top - pad.bottom
      const count = points.length

      let maxValue = 1
      for (const point of points) {
        const value = Number(point.total) || 0
        if (value > maxValue) maxValue = value
      }

      const band = count > 0 ? innerWidth / count : innerWidth
      const barWidth = Math.max(1, Math.min(28, band * 0.72))
      const baseline = pad.top + innerHeight
      const yAt = (value) => baseline - (Math.max(0, value) / maxValue) * innerHeight

      const ticks = [0, 0.25, 0.5, 0.75, 1].map((fraction) => ({
        value: maxValue * fraction,
        label: compact(maxValue * fraction),
      }))

      const labelIndices = []
      if (count > 0) {
        const wanted = Math.min(6, count)
        for (let step = 0; step < wanted; step += 1) {
          const index = wanted === 1 ? 0 : Math.round((step / (wanted - 1)) * (count - 1))
          if (!labelIndices.includes(index)) labelIndices.push(index)
        }
      }

      const onMove = (event) => {
        const rect = event.currentTarget.getBoundingClientRect()
        const ratioX = rect.width > 0 ? (event.clientX - rect.left) / rect.width : 0
        const index = Math.floor((ratioX * viewWidth - pad.left) / band)
        if (index < 0 || index >= count) {
          setHover(null)
          return
        }
        setHover({ index })
      }

      const hovered = hover && hover.index >= 0 && hover.index < count ? points[hover.index] : null
      const hoverCenter = hovered ? pad.left + band * hover.index + band / 2 : 0

      const bars = points.map((point, index) => {
        const value = Number(point.total) || 0
        if (value <= 0) return null
        const top = yAt(value)
        return h('rect', {
          key: `bar-${index}`,
          x: (pad.left + band * index + (band - barWidth) / 2).toFixed(1),
          y: top.toFixed(1),
          width: barWidth.toFixed(1),
          height: Math.max(1, baseline - top).toFixed(1),
          rx: Math.min(2, barWidth / 2).toFixed(1),
          fill: 'var(--dsw-alias-brand-primary)',
          opacity: hovered && hover.index === index ? 1 : 0.55,
        })
      })

      return h('div', { ref: wrapRef, style: { position: 'relative', width: '100%' } }, [
        h('svg', {
          key: 'svg',
          viewBox: `0 0 ${viewWidth} ${height}`,
          width: '100%',
          height,
          style: { display: 'block', overflow: 'visible' },
          role: 'img',
          'aria-label': ariaLabel,
        }, [
          ...ticks.map((tick, index) => h('line', {
            key: `grid-${index}`,
            x1: pad.left,
            x2: pad.left + innerWidth,
            y1: yAt(tick.value),
            y2: yAt(tick.value),
            stroke: 'var(--dsw-alias-border-l1)',
            strokeWidth: 1,
            opacity: tick.value === 0 ? 0.9 : 0.4,
          })),
          ...ticks.map((tick, index) => h('text', {
            key: `ylabel-${index}`,
            x: pad.left - 8,
            y: yAt(tick.value) + 4,
            textAnchor: 'end',
            fontSize: 11,
            fill: 'var(--dsw-alias-label-secondary)',
          }, tick.label)),
          hovered ? h('rect', {
            key: 'band',
            x: (pad.left + band * hover.index).toFixed(1),
            y: pad.top,
            width: band.toFixed(1),
            height: innerHeight,
            fill: 'var(--dsw-alias-label-primary)',
            opacity: 0.06,
          }) : null,
          ...bars,
          ...labelIndices.map((index) => h('text', {
            key: `xlabel-${index}`,
            x: Math.min(Math.max(pad.left + band * index + band / 2, pad.left + 10), pad.left + innerWidth - 10),
            y: height - 6,
            textAnchor: index === 0 ? 'start' : index === count - 1 ? 'end' : 'middle',
            fontSize: 11,
            fill: 'var(--dsw-alias-label-secondary)',
          }, shortDate(points[index].date))),
          h('rect', {
            key: 'hit',
            x: pad.left,
            y: pad.top,
            width: innerWidth,
            height: innerHeight,
            fill: 'transparent',
            onPointerMove: onMove,
            onPointerLeave: () => setHover(null),
          }),
        ]),
        hovered ? h('div', {
          key: 'tip',
          style: {
            position: 'absolute',
            pointerEvents: 'none',
            left: `${Math.min(Math.max(hoverCenter - 75, 0), Math.max(0, viewWidth - 160))}px`,
            top: '4px',
            minWidth: '152px',
            padding: '6px 10px',
            border: '1px solid var(--dsw-alias-border-l1)',
            borderRadius: '8px',
            background: 'var(--dsw-alias-bg-overlay)',
            color: 'var(--dsw-alias-label-primary)',
            fontSize: '11px',
            lineHeight: '17px',
            boxShadow: '0 6px 18px rgba(0, 0, 0, 0.18)',
            fontVariantNumeric: 'tabular-nums',
          },
        }, [
          h('div', { key: 'd', style: { fontWeight: 600, marginBottom: '2px' } }, hovered.date),
          ...SERIES.map((series) => h('div', {
            key: series.key,
            style: { display: 'flex', alignItems: 'center', gap: '6px' },
          }, [
            h('span', {
              key: 'sw',
              style: { width: '8px', height: '8px', borderRadius: '2px', background: series.color, opacity: series.opacity },
            }),
            h('span', { key: 'lb', style: { flex: '1 1 auto', color: 'var(--dsw-alias-label-secondary)' } }, tr(series.labelKey)),
            h('span', { key: 'v' }, exact(hovered[series.key])),
          ])),
        ]) : null,
      ])
    }

    /** Pie chart: each model's share of the total tokens in the range. */
    function PieChart({ rows, tr }) {
      const [hover, setHover] = React.useState(null)
      const items = (rows || [])
        .map((row) => ({ row, value: Math.max(0, Number(row.total) || 0) }))
        .filter((entry) => entry.value > 0)
      const grand = items.reduce((sum, entry) => sum + entry.value, 0)

      if (items.length === 0 || grand <= 0) {
        return h('div', {
          style: { textAlign: 'center', padding: '24px 0', color: 'var(--dsw-alias-label-secondary)', fontSize: '12px' },
        }, tr('noData'))
      }

      const cx = 100
      const cy = 100
      const radius = 82
      let cursor = -Math.PI / 2
      const slices = items.map((entry, index) => {
        const sweep = (entry.value / grand) * Math.PI * 2
        const start = cursor
        const end = start + sweep
        cursor = end
        const point = (angle) => [
          (cx + radius * Math.cos(angle)).toFixed(2),
          (cy + radius * Math.sin(angle)).toFixed(2),
        ]
        const [x1, y1] = point(start)
        const [x2, y2] = point(end)
        const share = entry.value / grand
        const mid = (start + end) / 2
        return {
          ...entry,
          id: entry.row.key === undefined ? `model-${index}` : entry.row.key,
          index,
          color: PIE_COLORS[index % PIE_COLORS.length],
          path: `M ${cx} ${cy} L ${x1} ${y1} A ${radius} ${radius} 0 ${sweep > Math.PI ? 1 : 0} 1 ${x2} ${y2} Z`,
          share,
          labelX: (cx + radius * 0.62 * Math.cos(mid)).toFixed(2),
          labelY: (cy + radius * 0.62 * Math.sin(mid)).toFixed(2),
        }
      })

      const sliceNode = (slice) => h(slices.length === 1 ? 'circle' : 'path', {
        key: `slice-${slice.id}`,
        ...(slices.length === 1 ? { cx, cy, r: radius } : { d: slice.path }),
        fill: slice.color,
        opacity: hover === null || hover === slice.id ? 1 : 0.32,
        stroke: 'var(--dsw-alias-bg-layer-1)',
        strokeWidth: 1,
        onPointerEnter: () => setHover(slice.id),
        onPointerLeave: () => setHover(null),
      }, [
        h('title', { key: 'tip' }, `${slice.row.label || slice.row.model}: ${exact(slice.row.total)} (${(slice.share * 100).toFixed(1)}%)`),
      ])

      const chart = h('svg', {
        viewBox: '0 0 200 200',
        width: 200,
        height: 200,
        style: { flex: '0 0 200px', display: 'block' },
        role: 'img',
        'aria-label': tr('shareTitle'),
      }, [
        ...slices.map(sliceNode),
        ...slices.filter((slice) => slice.share >= 0.08).map((slice) => h('text', {
          key: `label-${slice.id}`,
          x: slice.labelX,
          y: slice.labelY,
          textAnchor: 'middle',
          dominantBaseline: 'middle',
          fontSize: 10,
          fontWeight: 600,
          fill: '#FFFFFF',
          stroke: 'rgba(0,0,0,0.35)',
          strokeWidth: 2,
          paintOrder: 'stroke',
          pointerEvents: 'none',
        }, `${(slice.share * 100).toFixed(0)}%`)),
      ])

      const legendHead = h('div', { key: 'head', style: styles.pieLegendHead }, [
        h('span', { key: 'sw' }),
        h('span', { key: 'name' }, tr('model')),
        h('span', { key: 'value', style: styles.sourceNumber }, tr('total')),
        h('span', { key: 'pct', style: styles.sourceNumber }, tr('share')),
      ])
      const legendRows = slices.map((slice) => h('div', {
        key: `legend-${slice.id}`,
        role: 'img',
        tabIndex: 0,
        'aria-label': `${slice.row.label || slice.row.model}: ${exact(slice.row.total)} ${(slice.share * 100).toFixed(1)}%`,
        style: {
          ...styles.pieLegendRow,
          background: hover === slice.id ? 'var(--dsw-alias-bg-layer-2)' : 'transparent',
        },
        onPointerEnter: () => setHover(slice.id),
        onPointerLeave: () => setHover(null),
        onFocus: () => setHover(slice.id),
        onBlur: () => setHover(null),
        title: `${slice.row.label || slice.row.model}: ${exact(slice.row.total)} (${(slice.share * 100).toFixed(1)}%)`,
      }, [
        h('span', { key: 'sw', style: { ...styles.pieSwatch, background: slice.color } }),
        h('span', { key: 'name', style: styles.pieLegendName }, slice.row.label || slice.row.model),
        h('span', { key: 'value', style: styles.pieLegendValue }, compact(slice.row.total)),
        h('span', { key: 'pct', style: styles.pieLegendPercent }, `${(slice.share * 100).toFixed(1)}%`),
      ]))
      const legend = h('div', { style: styles.pieLegend }, [legendHead, ...legendRows])

      return h('div', { style: styles.pieBody }, [chart, legend])
    }

    /** Ranking of one model across all endpoints. */
    function ModelRankTable({ rows, activeKey, onSelect, t }) {
      const label = makeLabel(t)
      if (!rows || rows.length === 0) {
        return h('div', {
          style: { textAlign: 'center', padding: '18px 0', color: 'var(--dsw-alias-label-secondary)', fontSize: '12px' },
        }, label('noData'))
      }
      const grand = rows.reduce((sum, row) => sum + (Number(row.total) || 0), 0)
      const header = h('div', { key: 'head', style: styles.rankHead }, [
        h('span', { key: 'name' }, label('model')),
        h('span', { key: 'total', style: styles.sourceNumber }, label('total')),
        h('span', { key: 'share', style: styles.sourceNumber }, label('share')),
        h('span', { key: 'req', style: styles.sourceNumber }, label('requests')),
      ])
      const body = rows.map((row) => {
        const active = row.selectKey === activeKey
        const select = () => onSelect(active ? null : row.selectKey)
        return h('div', {
          key: row.key,
          role: 'button',
          tabIndex: 0,
          'aria-pressed': active,
          title: row.model,
          style: {
            ...styles.rankRow,
            background: active ? 'var(--dsw-alias-bg-layer-2)' : 'transparent',
          },
          onClick: select,
          onKeyDown: (event) => {
            if (event.key === 'Enter' || event.key === ' ') {
              event.preventDefault()
              select()
            }
          },
        }, [
          h('span', { key: 'name', style: styles.sourceLabel }, row.label || row.model),
          h('span', { key: 'total', style: styles.sourceNumber }, compact(row.total)),
          h('span', { key: 'share', style: styles.sourceNumber }, percent(row.total, grand)),
          h('span', { key: 'req', style: styles.sourceNumber }, exact(row.requests)),
        ])
      })
      return h('div', { style: { display: 'flex', flexDirection: 'column' } }, [header, ...body])
    }

    /** Two-level table: one endpoint row with its model rows nested beneath it. */
    function SourcesTable({ rows, activeKey, onSelect, t }) {
      const label = makeLabel(t)
      const [expanded, setExpanded] = React.useState(() => new Set())
      React.useEffect(() => {
        if (!activeKey || !activeKey.startsWith('m:')) return
        const parts = activeKey.slice(2).split(SELECT_SEP)
        if (parts.length < 2) return
        setExpanded((previous) => {
          if (previous.has(parts[0])) return previous
          const next = new Set(previous)
          next.add(parts[0])
          return next
        })
      }, [activeKey])

      if (!rows || rows.length === 0) {
        return h('div', {
          style: { textAlign: 'center', padding: '18px 0', color: 'var(--dsw-alias-label-secondary)', fontSize: '12px' },
        }, label('noData'))
      }
      const grand = rows.reduce((sum, row) => sum + (Number(row.total) || 0), 0)
      const header = h('div', { key: 'head', style: styles.sourceHead }, [
        h('span', { key: 'name' }, `${label('endpoint')} / ${label('model')}`),
        h('span', { key: 'total', style: styles.sourceNumber }, label('total')),
        h('span', { key: 'share', style: styles.sourceNumber }, label('share')),
        h('span', { key: 'req', style: styles.sourceNumber }, label('requests')),
        h('span', { key: 'hit', style: styles.sourceNumber }, label('cacheHit')),
      ])

      const numberCells = (row) => [
        h('span', { key: 'total', style: styles.sourceNumber }, compact(row.total)),
        h('span', { key: 'share', style: styles.sourceNumber }, percent(row.total, grand)),
        h('span', { key: 'req', style: styles.sourceNumber }, exact(row.requests)),
        h('span', {
          key: 'hit',
          style: styles.sourceNumber,
        }, row.cacheHitRate == null ? '—' : `${(row.cacheHitRate * 100).toFixed(1)}%`),
      ]

      const body = []
      for (const row of rows) {
        const active = row.selectKey === activeKey
        const open = expanded.has(row.key)
        const select = () => onSelect(active ? null : row.selectKey)
        const toggle = (event) => {
          event.stopPropagation()
          event.preventDefault()
          setExpanded((previous) => {
            const next = new Set(previous)
            if (next.has(row.key)) next.delete(row.key)
            else next.add(row.key)
            return next
          })
        }
        body.push(h('div', {
          key: `e:${row.key}`,
          role: 'button',
          tabIndex: 0,
          'aria-pressed': active,
          style: {
            ...styles.sourceRow,
            background: active ? 'var(--dsw-alias-bg-layer-2)' : 'transparent',
          },
          onClick: select,
          onKeyDown: (event) => {
            if (event.key === 'Enter' || event.key === ' ') {
              event.preventDefault()
              select()
            }
          },
        }, [
          h('div', { key: 'name', style: styles.sourceName }, [
            h('div', { key: 'line', style: { display: 'flex', alignItems: 'center', gap: '4px', minWidth: 0 } }, [
              h('button', {
                key: 'caret',
                type: 'button',
                style: styles.sourceCaret,
                'aria-label': open ? label('collapse') : label('expand'),
                'aria-expanded': open ? 'true' : 'false',
                onClick: toggle,
              }, open ? '▾' : '▸'),
              h('span', { key: 'l', style: styles.sourceLabel }, row.label || row.key),
            ]),
            h('span', { key: 'a', style: styles.sourceAddress }, row.address || label('addressUnknown')),
          ]),
          ...numberCells(row),
        ]))

        if (!open) continue
        const models = row.models || []
        if (models.length === 0) {
          body.push(h('div', {
            key: `e:${row.key}:none`,
            style: { padding: '4px 8px 6px 24px', color: 'var(--dsw-alias-label-secondary)', fontSize: '11px' },
          }, label('noData')))
          continue
        }
        for (const model of models) {
          const modelActive = model.selectKey === activeKey
          const modelSelect = () => onSelect(modelActive ? null : model.selectKey)
          body.push(h('div', {
            key: model.selectKey,
            role: 'button',
            tabIndex: 0,
            'aria-pressed': modelActive,
            title: model.model,
            style: {
              ...styles.sourceRow,
              background: modelActive ? 'var(--dsw-alias-bg-layer-2)' : 'transparent',
            },
            onClick: modelSelect,
            onKeyDown: (event) => {
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault()
                modelSelect()
              }
            },
          }, [
            h('div', { key: 'name', style: styles.sourceName }, [
              h('span', { key: 'm', style: styles.modelName }, model.label || model.model),
              h('span', { key: 'of', style: styles.modelOf }, `${label('endpoint')}: ${row.label || row.key}`),
            ]),
            ...numberCells(model),
          ]))
        }
      }
      return h('div', { style: { display: 'flex', flexDirection: 'column' } }, [header, ...body])
    }

    function createStrip(t, openPanel) {
      const label = makeLabel(t)
      return function TokenUsageStrip() {
        const { data, failed } = useLiveJson(ROUTE_TODAY)
        const totals = data || {}
        const pending = !data
        const title = data
          ? [
              `${label('miss')} ${exact(totals.inputMiss)}`,
              `${label('hit')} ${exact(totals.inputHit)}`,
              `${label('output')} ${exact(totals.output)}`,
              `${label('total')} ${exact(totals.total)}`,
              `${label('chars')} ${exact(totals.chars)}`,
            ].join('  |  ')
          : ''

        const items = [
          { key: 'miss', value: totals.inputMiss },
          { key: 'hit', value: totals.inputHit },
          { key: 'output', value: totals.output },
          { key: 'total', value: totals.total, total: true },
        ]

        return h('div', { style: styles.strip, title }, [
          h('span', { key: 'title', style: styles.stripTitle }, label('title')),
          ...items.map((item) => h('span', { key: item.key, style: styles.stripItem }, [
            h('span', { key: 'k', style: styles.stripKey }, label(item.key)),
            h('span', {
              key: 'v',
              style: item.total ? styles.stripTotal : styles.stripValue,
            }, failed ? label('unavailable') : pending ? '…' : compact(item.value)),
          ])),
          h('span', { key: 'ratio', style: styles.stripItem }, [
            h('span', { key: 'k', style: styles.stripKey }, label('tokensPerChar')),
            h('span', { key: 'v', style: styles.stripValue }, pending || failed ? '—' : ratio(data.tokensPerChar)),
          ]),
          data && data.scanning
            ? h('span', { key: 'scan', style: { color: 'var(--dsw-alias-state-warn-primary)' } }, label('scanning'))
            : null,
          h('button', {
            key: 'open',
            type: 'button',
            style: styles.stripButton,
            onClick: openPanel,
          }, label('detail')),
        ])
      }
    }

    function createPanel(t, closePanel) {
      const label = makeLabel(t)
      return function TokenUsagePanel() {
        const [range, setRange] = React.useState(RANGES[1])
        const [selected, setSelected] = React.useState(null)
        const url = `${ROUTE_SOURCES}?days=${range}`
        const { data, failed } = useLiveJson(url)
        const endpoints = (data && data.endpoints) || []
        const models = (data && data.models) || []
        const allRows = [...models]
        for (const endpoint of endpoints) {
          allRows.push(endpoint)
          if (Array.isArray(endpoint.models)) allRows.push(...endpoint.models)
        }
        const activeRow = selected ? allRows.find((row) => row.selectKey === selected) || null : null
        // Stats and charts always cover all APIs; a table row is only a highlight.
        const points = (data && data.points) || []
        const totals = (data && data.totals) || {}

        // Every state-dependent property is written in both states, so nothing is
        // ever "left over" from the previously selected chip. No border is drawn at
        // all: the selection reads as a filled pill, and there is no ring that could
        // survive a deselection.
        const chipStyle = (active) => ({
          ...styles.chip,
          background: active ? 'var(--dsw-alias-bg-layer-2)' : 'transparent',
          color: active ? 'var(--dsw-alias-label-primary)' : 'var(--dsw-alias-label-secondary)',
          fontWeight: active ? 600 : 400,
        })

        const chips = RANGES.map((value) => h('span', {
          key: value,
          role: 'button',
          tabIndex: 0,
          'aria-pressed': value === range,
          style: chipStyle(value === range),
          onClick: () => setRange(value),
          onKeyDown: (event) => {
            if (event.key === 'Enter' || event.key === ' ') {
              event.preventDefault()
              setRange(value)
            }
          },
        }, label(`range${value}`)))

        const stats = [
          { key: 'total', value: totals.total, accent: true },
          { key: 'dailyAverage', value: totals.dailyAverage },
          { key: 'miss', value: totals.inputMiss },
          { key: 'hit', value: totals.inputHit },
          { key: 'output', value: totals.output },
          { key: 'chars', value: totals.chars },
          { key: 'tokensPerChar', value: totals.tokensPerChar, formatted: true },
        ]

        return h('div', { style: styles.page }, [
          h('div', { key: 'header', style: styles.header }, [
            h('span', { key: 'title', style: styles.headerTitle }, label('panelTitle')),
            activeRow
              ? h('span', {
                  key: 'active',
                  style: { fontSize: '12px', color: 'var(--dsw-alias-label-secondary)' },
                }, `· ${activeRow.label || activeRow.model}`)
              : null,
            activeRow
              ? h('button', {
                  key: 'clear',
                  type: 'button',
                  style: { ...styles.stripButton, marginLeft: 0 },
                  onClick: () => setSelected(null),
                }, label('clearHighlight'))
              : null,
            h('span', { key: 'spacer', style: styles.headerSpacer }),
            data && data.scanning
              ? h('span', { key: 'scan', style: { fontSize: '12px', color: 'var(--dsw-alias-state-warn-primary)' } }, label('scanning'))
              : null,
            h('button', {
              key: 'close',
              type: 'button',
              style: styles.stripButton,
              onClick: closePanel,
            }, label('close')),
          ]),
          data && data.remapNeeded
            ? h('div', {
                key: 'remap',
                style: { ...styles.note, color: 'var(--dsw-alias-state-warn-primary)' },
              }, label('remapHint'))
            : null,
          h('div', { key: 'chips', style: styles.chips }, chips),
          h('div', { key: 'stats', style: styles.stats }, stats.map((stat) => h(Stat, {
            key: stat.key,
            label: label(stat.key),
            accent: stat.accent,
            value: failed
              ? '—'
              : stat.formatted
                ? ratio(stat.value)
                : compact(stat.value),
          }))),
          h('div', { key: 'chart', style: styles.chartCard }, [
            !data
              ? h('div', { key: 'loading', style: styles.emptyCard }, label('loading'))
              : failed
                ? h('div', { key: 'failed', style: styles.emptyCard }, label('unavailable'))
                : points.length > 0 && (totals.total > 0)
                  ? h(BarChart, { key: 'bars', points, ariaLabel: label('total'), tr: label })
                  : h('div', { key: 'empty', style: styles.emptyCard }, label('noData')),
          ]),
          h('div', { key: 'share', style: styles.pieCard }, [
            h('div', { key: 'title', style: styles.pieTitle }, label('shareTitle')),
            !data
              ? h('div', { key: 'loading', style: styles.emptyCard }, label('loading'))
              : failed
                ? h('div', { key: 'failed', style: styles.emptyCard }, label('unavailable'))
                : h(PieChart, { key: 'pie', rows: models, tr: label }),
            h('div', { key: 'shareNote', style: styles.note }, label('shareNote')),
          ]),
          h('div', { key: 'models', style: styles.sourceCard }, [
            h('div', {
              key: 'head',
              style: { display: 'flex', alignItems: 'center', gap: '8px', padding: '0 8px 2px' },
            }, [
              h('span', {
                key: 'title',
                style: { fontSize: '12px', fontWeight: 600, color: 'var(--dsw-alias-label-primary)' },
              }, label('modelsTitle')),
            ]),
            h(ModelRankTable, {
              key: 'rank',
              rows: models,
              activeKey: selected,
              onSelect: setSelected,
              t,
            }),
            h('div', { key: 'modelNote', style: styles.note }, label('modelNote')),
          ]),
          h('div', { key: 'sources', style: styles.sourceCard }, [
            h('div', {
              key: 'head',
              style: { display: 'flex', alignItems: 'center', gap: '8px', padding: '0 8px 2px' },
            }, [
              h('span', {
                key: 'title',
                style: { fontSize: '12px', fontWeight: 600, color: 'var(--dsw-alias-label-primary)' },
              }, label('sourcesTitle')),
            ]),
            h(SourcesTable, {
              key: 'table',
              rows: endpoints,
              activeKey: selected,
              onSelect: setSelected,
              t,
            }),
            h('div', { key: 'sourceNote', style: styles.note }, label('sourceNote')),
          ]),
          h('div', { key: 'note', style: styles.note }, label('note')),
        ])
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
        h('rect', { key: 'b1', x: 12, y: 34, width: 8, height: 18, rx: 3, fill: color }),
        h('rect', { key: 'b2', x: 24, y: 26, width: 8, height: 26, rx: 3, fill: color, opacity: 0.85 }),
        h('rect', { key: 'b3', x: 36, y: 18, width: 8, height: 34, rx: 3, fill: color, opacity: 0.7 }),
        h('rect', { key: 'b4', x: 48, y: 12, width: 8, height: 40, rx: 3, fill: color, opacity: 0.55 }),
      ])
    }

    
  return {
      inject: ['slots', 'locale', 'layout', 'remote'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, { zh: DICT.zh, en: DICT.en }))

        ctx.effect(() => {
          // Host folding is driven by durable session/event; these signals only
          // decide when the browser re-reads the aggregate. turn/end is preferred
          // when the Client carrier forwards it; status/activity are fallbacks.
          let stopTurnEnd = () => {}
          try {
            if (typeof ctx.remote.$on === 'function') stopTurnEnd = ctx.remote.$on('turn/end', requestRefresh) || (() => {})
          } catch {
            // Not forwarded in this DSH build; the status edge and probe cover it.
          }
          const stopStatus = ctx.remote.$on('api-session/status', (_sessionId, running) => {
            if (!running) requestRefresh()
          })
          const stopActivity = ctx.remote.$on('api-session/activity', () => requestRefresh())
          const stopReset = ctx.on('connection/reset', requestRefresh)
          // Low-cost probe: only re-read the aggregate when the Host revision moved.
          let lastRevision = -1
          const pollTimer = setInterval(() => {
            fetch(ROUTE_REVISION, { cache: 'no-store' })
              .then((response) => response.ok ? response.json() : null)
              .then((body) => {
                if (body && body.updatedAt !== lastRevision) {
                  lastRevision = body.updatedAt
                  requestRefresh()
                }
              })
              .catch(() => {})
          }, REVISION_POLL_MS)
          const onVisible = () => {
            if (document.visibilityState === 'visible') requestRefresh()
          }
          document.addEventListener('visibilitychange', onVisible)
          return () => {
            stopTurnEnd()
            stopStatus()
            stopActivity()
            stopReset()
            clearInterval(pollTimer)
            document.removeEventListener('visibilitychange', onVisible)
            if (refreshTimer !== undefined) {
              clearTimeout(refreshTimer)
              refreshTimer = undefined
            }
          }
        })

        const t = ctx.locale.bind(NS)
        const openPanel = () => {
          try {
            ctx.layout.selectPanel(PANEL_KEY)
          } catch {
            // The panel key is registered below; a failure here means it is not mounted yet.
          }
        }
        const closePanel = () => {
          try {
            ctx.layout.selectPanel(null)
          } catch {
            // Nothing to restore.
          }
        }

        const Strip = createStrip(t, openPanel)
        const Panel = createPanel(t, closePanel)

        function GuardedPanel() {
          return h(PanelErrorBoundary, { label: t }, h(Panel))
        }

        ctx.slots.inject('shell.bottom', () => ctx.slots.register({
          name: 'shell.bottom',
        }, Strip))

        ctx.slots.inject('main', () => ctx.slots.register({
          name: 'main',
          key: PANEL_KEY,
        }, GuardedPanel))

        ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
          name: 'sidebar.panellist',
          id: PANEL_KEY,
          order: 20,
          label: () => t('panelTitle') === 'panelTitle' ? FALLBACK.panelTitle : t('panelTitle'),
        }, PanelIcon))
      },
    }
})(require);

modules.set('tokenUsage', tokenUsage);

const skillsManager = ((require) => {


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
        rootsHint: 'Configured in the profile. The filesystem provider watches these directories for changes.',
        noRoots: 'No custom directories yet',
        rootsUnsupported: 'This DSH release does not expose customSkillDirs as an editable setting. Add skill-filesystem customSkillDirs in the profile configuration; the list below is read-only.',
        builtinReadonly: 'Built-in · read-only',
        skillsTitle: 'Skills',
        open: 'Open',
        opening: 'Opening…',
        openFailed: 'The system opener rejected the skill file',
        remoteUnavailable: 'The session opener is unavailable',
        noSkills: 'No skills found',
        loading: 'Loading skills…',
        on: 'On',
        off: 'Off',
        note: 'The switch writes both disable-model-invocation and user-invocable in the YAML frontmatter. Built-in skills and skills without a file path cannot be toggled.',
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
        rootsHint: '在配置文件中设置。文件系统 provider 会监听这些目录的变化。',
        noRoots: '还没有自定义目录',
        rootsUnsupported: '当前 DSH 版本不提供可编辑的 customSkillDirs 设置。请在配置文件中配置 skill-filesystem 的 customSkillDirs；下方列表只读。',
        builtinReadonly: '内置 · 只读',
        skillsTitle: '技能列表',
        open: '打开',
        opening: '打开中…',
        openFailed: '系统打开程序拒绝了该技能文件',
        remoteUnavailable: '会话打开能力不可用',
        noSkills: '没有找到技能',
        loading: '正在读取技能…',
        on: '开',
        off: '关',
        note: '切换会修改技能的启用标记。内置技能与没有文件的技能不可切换。',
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
            h(Stat, { key: 'enabled', label: label('enabledCount'), value: enabledCount }),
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
                        skill.source === 'bundled'
                          ? h('span', { key: 'readonly', style: S.pill }, label('builtinReadonly'))
                          : null,
                      ]),
                      skill.path ? h('div', { key: 'path', style: S.skillId, title: skill.path }, skill.path) : null,
                      h('div', { key: 'actions', style: S.skillActions }, [
                        h(ToggleButton, {
                          key: 'switch',
                          on: enabled,
                          disabled: !!busy || !skill.writable,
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
                          style: busy || !skill.writable ? { ...S.smallButton, ...S.buttonDisabled } : S.smallButton,
                          disabled: !!busy || !skill.writable,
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
})(require);

modules.set('skillsManager', skillsManager);

const mcpConsole = ((require) => {


    const React = require('react')
    const { useEffect, useState, useCallback } = React
    const h = React.createElement

    const NS = 'mcp-console'
    const API = '/mcp-console/api'
    const PANEL_KEY = 'mcp-console'

    const DICT = {
      en: {
        panelTitle: 'MCP manager',
        title: 'MCP server manager',
        hint: 'View live status, add / edit / remove configured servers, toggle, restart and probe.',
        live: 'Live',
        streamFailed: 'Status stream failed',
        nsHint: 'Settings namespace',
        refresh: 'Refresh',
        add: 'Add server',
        edit: 'Edit',
        save: 'Save',
        cancel: 'Cancel',
        restart: 'Restart',
        probe: 'Probe',
        remove: 'Delete',
        confirmDelete: 'Delete this MCP server configuration?',
        name: 'Name',
        transport: 'Transport',
        status: 'Status',
        enabled: 'Enabled',
        actions: 'Actions',
        command: 'Command',
        args: 'Arguments (one per line)',
        cwd: 'Working directory',
        url: 'URL',
        headers: 'Headers (JSON)',
        env: 'Environment (JSON)',
        startupTimeoutMs: 'Startup timeout (ms)',
        toolCallTimeoutMs: 'Tool call timeout (ms)',
        closeTimeoutMs: 'Close timeout (ms)',
        reconnect: 'Reconnect policy (JSON)',
        probeResult: 'Probe result',
        loading: 'Loading…',
        empty: 'No MCP servers yet. Use “Add server” to create one.',
        saved: 'saved',
        deleted: 'deleted',
        restarted: 'restarted',
        enable: 'Enable',
        disable: 'Disable',
        on: 'on',
        off: 'off',
        configured: 'from settings',
        profileRow: 'profile row',
        plugin: 'plugin-registered',
        nameRequired: 'Enter a server name first',
        loadFailed: 'The server list could not be loaded. Please retry.',
        operationFailed: 'The operation failed. Please retry.',
        probeFailed: 'The probe failed. Please retry.',
      },
      zh: {
        panelTitle: 'MCP 管理',
        title: 'MCP 服务器管理',
        hint: '查看实时状态，增删改配置来源的服务器，并可启停、重启与探测。',
        live: '实时',
        streamFailed: '状态推送中断',
        nsHint: '设置命名空间',
        refresh: '刷新',
        add: '新增服务器',
        edit: '编辑',
        save: '保存',
        cancel: '取消',
        restart: '重启',
        probe: '探测',
        remove: '删除',
        confirmDelete: '确定删除这个 MCP 服务器配置？',
        name: '名称',
        transport: '传输',
        status: '状态',
        enabled: '启用',
        actions: '操作',
        command: '命令',
        args: '参数（每行一个）',
        cwd: '工作目录',
        url: 'URL',
        headers: '请求头（JSON）',
        env: '环境变量（JSON）',
        startupTimeoutMs: '启动超时（毫秒）',
        toolCallTimeoutMs: '工具调用超时（毫秒）',
        closeTimeoutMs: '关闭超时（毫秒）',
        reconnect: '重连策略（JSON）',
        probeResult: '探测结果',
        loading: '正在读取…',
        empty: '还没有 MCP 服务器。点击「新增服务器」创建一条配置。',
        saved: '已保存',
        deleted: '已删除',
        restarted: '已重启',
        enable: '启用',
        disable: '停用',
        on: '开',
        off: '关',
        configured: '配置来源',
        profileRow: '配置文件',
        plugin: '插件注册',
        nameRequired: '请先填写服务器名称',
        loadFailed: '无法读取服务器列表，请重试。',
        operationFailed: '操作失败，请重试。',
        probeFailed: '探测失败，请重试。',
      },
    }

    const S = {
      root: {
        display: 'flex', flexDirection: 'column', gap: '12px',
        padding: '16px 20px 28px', height: '100%', minHeight: 0, boxSizing: 'border-box',
        overflowX: 'hidden', overflowY: 'auto',
        color: 'var(--dsw-alias-label-primary, #e6e6e6)',
      },
      head: { display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap' },
      title: { margin: 0, fontSize: '16px', fontWeight: 600 },
      hint: { margin: 0, fontSize: '12px', lineHeight: 1.6, color: 'var(--dsw-alias-label-secondary, #9aa0aa)' },
      error: { margin: 0, fontSize: '12px', color: 'var(--dsw-alias-state-error-primary, #ff8b8b)' },
      notice: { margin: 0, fontSize: '12px', color: 'var(--dsw-alias-state-success-primary, #79d3a4)' },
      toolbar: { display: 'flex', gap: '8px', flexWrap: 'wrap' },
      button: {
        padding: '5px 10px', border: '1px solid var(--dsw-alias-border-l1, rgba(255,255,255,.12))',
        borderRadius: '6px', background: 'transparent', color: 'var(--dsw-alias-label-primary, #e6e6e6)',
        fontSize: '12px', cursor: 'pointer', fontFamily: 'inherit',
      },
      primary: {
        padding: '5px 12px', border: '1px solid var(--dsw-alias-brand-primary, #4f7cff)',
        borderRadius: '6px', background: 'var(--dsw-alias-brand-primary, #4f7cff)',
        color: 'var(--dsw-alias-bg-base, #1f2024)', fontSize: '12px', cursor: 'pointer', fontFamily: 'inherit',
      },
      danger: {
        padding: '4px 8px', border: '1px solid var(--dsw-alias-state-error-primary, #ff8b8b)',
        borderRadius: '6px', background: 'transparent', color: 'var(--dsw-alias-state-error-primary, #ff8b8b)',
        fontSize: '11px', cursor: 'pointer', fontFamily: 'inherit',
      },
      mini: {
        padding: '4px 8px', border: '1px solid var(--dsw-alias-border-l1, rgba(255,255,255,.12))',
        borderRadius: '6px', background: 'transparent', color: 'var(--dsw-alias-label-primary, #e6e6e6)',
        fontSize: '11px', cursor: 'pointer', fontFamily: 'inherit',
      },
      disabled: { opacity: 0.45, cursor: 'default' },
      tableWrap: {
        border: '1px solid var(--dsw-alias-border-l1, rgba(255,255,255,.12))', borderRadius: '8px',
        background: 'var(--dsw-alias-bg-layer-1, rgba(255,255,255,.04))', overflow: 'auto',
      },
      table: { width: '100%', borderCollapse: 'collapse', fontSize: '12px' },
      th: {
        textAlign: 'left', padding: '8px 10px', whiteSpace: 'nowrap', fontWeight: 500,
        borderBottom: '1px solid var(--dsw-alias-border-l1, rgba(255,255,255,.12))',
        color: 'var(--dsw-alias-label-secondary, #9aa0aa)',
      },
      td: {
        padding: '8px 10px', verticalAlign: 'middle',
        borderBottom: '1px solid var(--dsw-alias-border-l1, rgba(255,255,255,.08))',
      },
      nameCell: { fontWeight: 500, wordBreak: 'break-all' },
      subCell: { marginTop: '2px', fontSize: '11px', color: 'var(--dsw-alias-label-secondary, #9aa0aa)' },
      statusOk: { color: 'var(--dsw-alias-state-success-primary, #79d3a4)' },
      statusBad: { color: 'var(--dsw-alias-state-error-primary, #ff8b8b)' },
      statusIdle: { color: 'var(--dsw-alias-label-secondary, #9aa0aa)' },
      actionBar: { display: 'flex', gap: '6px', flexWrap: 'wrap' },
      empty: { padding: '18px', textAlign: 'center', fontSize: '12px', color: 'var(--dsw-alias-label-secondary, #9aa0aa)' },
      toggle: {
        position: 'relative', flex: '0 0 auto', width: '34px', height: '20px',
        boxSizing: 'border-box', border: '1px solid var(--dsw-alias-label-secondary, #9aa0aa)',
        borderRadius: '999px', padding: 0,
        background: 'var(--dsw-alias-bg-layer-2, rgba(128,128,128,.35))', cursor: 'pointer',
      },
      toggleOn: {
        background: 'var(--dsw-alias-brand-primary, #4f7cff)',
        borderColor: 'var(--dsw-alias-brand-primary, #4f7cff)',
      },
      knob: {
        position: 'absolute', top: '3px', left: '3px', width: '14px', height: '14px',
        borderRadius: '50%', background: 'var(--dsw-alias-label-secondary, #9aa0aa)',
      },
      knobOn: {
        transform: 'translateX(14px)',
        background: 'var(--dsw-alias-bg-base, #1f2024)',
      },
      form: {
        display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: '10px 14px',
        padding: '12px', border: '1px solid var(--dsw-alias-border-l1, rgba(255,255,255,.12))',
        borderRadius: '8px', background: 'var(--dsw-alias-bg-layer-1, rgba(255,255,255,.04))',
      },
      full: { gridColumn: '1 / -1' },
      field: { display: 'flex', flexDirection: 'column', gap: '4px', minWidth: 0 },
      label: { fontSize: '11px', color: 'var(--dsw-alias-label-secondary, #9aa0aa)' },
      input: {
        width: '100%', boxSizing: 'border-box', padding: '5px 7px',
        border: '1px solid var(--dsw-alias-border-l1, rgba(255,255,255,.12))', borderRadius: '4px',
        background: 'transparent', color: 'var(--dsw-alias-label-primary, #e6e6e6)',
        fontSize: '12px', fontFamily: 'inherit',
      },
      readOnly: { opacity: 0.6, cursor: 'default' },
      textarea: {
        minHeight: '66px', resize: 'vertical', fontFamily: 'monospace', lineHeight: 1.5,
      },
      checkboxRow: { display: 'flex', alignItems: 'center', gap: '6px', fontSize: '12px' },
      formActions: { gridColumn: '1 / -1', display: 'flex', gap: '8px', flexWrap: 'wrap' },
      probeWrap: { display: 'flex', flexDirection: 'column', gap: '4px' },
      probeBox: {
        margin: 0, padding: '10px', maxHeight: '220px', overflow: 'auto',
        border: '1px solid var(--dsw-alias-border-l1, rgba(255,255,255,.12))', borderRadius: '6px',
        background: 'var(--dsw-alias-bg-layer-1, rgba(255,255,255,.04))',
        color: 'var(--dsw-alias-label-secondary, #9aa0aa)',
        fontSize: '11px', lineHeight: 1.5, whiteSpace: 'pre-wrap', wordBreak: 'break-all',
      },
    }

    function transportOf(row) {
      if (row?.transport === 'stdio' || row?.transport === 'streamable-http') return row.transport
      if (typeof row?.url === 'string' && row.url) return 'streamable-http'
      if (typeof row?.command === 'string' && row.command) return 'stdio'
      return '—'
    }

    function statusStyle(status, base) {
      const text = typeof status === 'string' ? status : ''
      if (text.includes('connected') && !text.includes('dis')) return { ...base, ...S.statusOk }
      if (text.includes('failed') || text.includes('error')) return { ...base, ...S.statusBad }
      return { ...base, ...S.statusIdle }
    }

    function Toggle({ checked, disabled, busy, label, onClick }) {
      return h('button', {
        type: 'button', role: 'switch', 'aria-checked': checked ? 'true' : 'false',
        'aria-label': label, title: label, disabled: disabled || busy,
        style: {
          ...S.toggle,
          ...(checked ? S.toggleOn : null),
          ...(disabled || busy ? S.disabled : null),
        },
        onClick,
      }, h('span', { style: { ...S.knob, ...(checked ? S.knobOn : null) } }))
    }

    function PanelIcon({ size, active }) {
      const edge = Math.round(Number(size) || 18)
      const color = active ? 'var(--dsw-alias-label-primary)' : 'var(--dsw-alias-label-secondary)'
      return h('svg', {
        viewBox: '0 0 64 64', width: edge, height: edge,
        style: { display: 'block' }, 'aria-hidden': true,
      }, [
        h('rect', { key: 'box', x: 10, y: 12, width: 44, height: 38, rx: 7, fill: 'none', stroke: color, 'stroke-width': 5 }),
        h('circle', { key: 'dot1', cx: 22, cy: 25, r: 3.5, fill: color }),
        h('circle', { key: 'dot2', cx: 22, cy: 37, r: 3.5, fill: color, opacity: 0.6 }),
        h('path', { key: 'lines', d: 'M33 25h13M33 37h13', stroke: color, 'stroke-width': 4, 'stroke-linecap': 'round' }),
      ])
    }

    const emptyForm = () => ({
      name: '', transport: 'stdio', command: '', args: '',
      cwd: '', url: '', headers: '', env: '', enabled: true,
      startupTimeoutMs: '', toolCallTimeoutMs: '', closeTimeoutMs: '', reconnect: '',
    })

    function Panel({ t, ctx }) {
      const [rows, setRows] = useState([])
      const [ns, setNs] = useState('')
      const [loading, setLoading] = useState(true)
      const [error, setError] = useState('')
      const [notice, setNotice] = useState('')
      const [busy, setBusy] = useState('')
      const [showForm, setShowForm] = useState(false)
      const [editing, setEditing] = useState(null)
      const [form, setForm] = useState(emptyForm)
      const [probeResult, setProbeResult] = useState('')
      const [live, setLive] = useState(false)

      const fetchRows = useCallback(async () => {
        const response = await fetch(API, { credentials: 'same-origin' })
        let data = {}
        try { data = await response.json() } catch { /* keep empty */ }
        if (!response.ok || !data.ok) throw new Error(data.error || `HTTP ${response.status}`)
        setRows(Array.isArray(data.servers) ? data.servers : [])
        setNs(typeof data.ns === 'string' ? data.ns : '')
      }, [])

      const load = useCallback(async () => {
        setLoading(true)
        setError('')
        try {
          await fetchRows()
        } catch {
          setError(t('loadFailed'))
        } finally {
          setLoading(false)
        }
      }, [fetchRows, t])

      useEffect(() => { void load() }, [load])

      // The built-in manager already publishes status through Remote. Ride that
      // stream instead of polling; `watch` yields the full list on subscribe
      // and again after every status or entry change.
      useEffect(() => {
        const remote = ctx && ctx.remote && ctx.remote.mcpManager
        if (!remote || typeof remote.watch !== 'function') return undefined
        const controller = new AbortController()
        let timer = null
        void (async () => {
          try {
            for await (const batch of remote.watch(controller.signal)) {
              if (controller.signal.aborted) break
              setLive(true)
              if (Array.isArray(batch)) {
                setRows(previous => previous.map(row => {
                  const view = batch.find(item => item && item.name === row.name)
                  if (!view) return row
                  const status = view.status && typeof view.status === 'object'
                    ? (typeof view.status.state === 'string' ? view.status.state : '')
                    : (typeof view.status === 'string' ? view.status : '')
                  return {
                    ...row,
                    configured: row.configured === true || view.configured === true,
                    status: status || row.status,
                  }
                }))
              }
              if (timer) clearTimeout(timer)
              timer = setTimeout(() => { void fetchRows() }, 200)
            }
          } catch {
            if (!controller.signal.aborted) {
              setLive(false)
              setError(t('streamFailed'))
            }
          }
        })()
        return () => {
          controller.abort()
          if (timer) clearTimeout(timer)
        }
      }, [ctx, fetchRows, t])

      const post = useCallback(async (body) => {
        const response = await fetch(API, {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body),
        })
        let data = {}
        try { data = await response.json() } catch { /* keep empty */ }
        if (!response.ok || !data.ok) throw new Error(data.error || `HTTP ${response.status}`)
        return data
      }, [])

      const run = useCallback(async (key, body, successText) => {
        setBusy(key)
        setError('')
        setNotice('')
        try {
          await post(body)
          if (successText) setNotice(successText)
          await fetchRows()
        } catch {
          setError(t('operationFailed'))
        } finally {
          setBusy('')
        }
      }, [post, fetchRows, t])

      const toggle = useCallback(async (row) => {
        const next = !row.enabled
        setRows(items => items.map(item => item.name === row.name ? { ...item, enabled: next } : item))
        setBusy(`toggle:${row.name}`)
        setError('')
        setNotice('')
        try {
          if (row.source === 'profile' && row.rowId) {
            await post({ action: 'setRowEnabled', rowId: row.rowId, enabled: next })
          } else {
            await post({ action: 'toggle', name: row.name, enabled: next })
          }
          setNotice(`${row.name} ${next ? t('on') : t('off')}`)
          await fetchRows()
        } catch {
          // Revert only the optimistic toggle; keep any stream updates that
          // arrived while the request was in flight.
          setRows(items => items.map(item => item.name === row.name ? { ...item, enabled: !next } : item))
          setError(t('operationFailed'))
        } finally {
          setBusy('')
        }
      }, [post, fetchRows, t])

      const remove = useCallback(async (row) => {
        if (!window.confirm(`${t('confirmDelete')}\n${row.name}`)) return
        await run(`delete:${row.name}`, { action: 'delete', name: row.name }, `${row.name} ${t('deleted')}`)
      }, [run, t])

      const restart = useCallback((row) => {
        void run(`restart:${row.name}`, { action: 'restart', name: row.name }, `${row.name} ${t('restarted')}`)
      }, [run, t])

      const probe = useCallback(async (row) => {
        setBusy(`probe:${row.name}`)
        setError('')
        setNotice('')
        try {
          const data = await post({ action: 'probe', name: row.name })
          const result = data.result
          setProbeResult(typeof result === 'string' ? result : (result === undefined ? '' : JSON.stringify(result, null, 2)))
          setShowForm(true)
        } catch {
          setProbeResult('')
          setError(t('probeFailed'))
        } finally {
          setBusy('')
        }
      }, [post, t])

      const setField = useCallback((key, value) => {
        setForm(previous => ({ ...previous, [key]: value }))
      }, [])

      const startAdd = () => {
        setEditing(null)
        setForm(emptyForm())
        setProbeResult('')
        setShowForm(true)
        setError('')
        setNotice('')
      }

      const startEdit = (row) => {
        setEditing(row.name)
        setForm({
          name: typeof row.name === 'string' ? row.name : '',
          transport: transportOf(row) === 'streamable-http' ? 'streamable-http' : 'stdio',
          command: row.command || '',
          args: Array.isArray(row.args) ? row.args.join('\n') : '',
          cwd: row.cwd || '',
          url: row.url || '',
          headers: row.headers && typeof row.headers === 'object' ? JSON.stringify(row.headers, null, 2) : '',
          env: row.env && typeof row.env === 'object' ? JSON.stringify(row.env, null, 2) : '',
          enabled: row.enabled !== false,
          startupTimeoutMs: row.startupTimeoutMs ? String(row.startupTimeoutMs) : '',
          toolCallTimeoutMs: row.toolCallTimeoutMs ? String(row.toolCallTimeoutMs) : '',
          closeTimeoutMs: row.closeTimeoutMs ? String(row.closeTimeoutMs) : '',
          reconnect: row.reconnect && typeof row.reconnect === 'object' && Object.keys(row.reconnect).length
            ? JSON.stringify(row.reconnect, null, 2) : '',
        })
        setProbeResult('')
        setShowForm(true)
        setError('')
        setNotice('')
      }

      const cancelForm = () => {
        setShowForm(false)
        setEditing(null)
        setForm(emptyForm())
      }

      const save = useCallback(async () => {
        const name = typeof form.name === 'string' ? form.name.trim() : ''
        if (!name) {
          setError(t('nameRequired'))
          return
        }
        const body = {
          action: 'save',
          name,
          transport: form.transport,
          command: form.command,
          args: typeof form.args === 'string'
            ? form.args.split(/\r?\n/).map(part => part.trim()).filter(Boolean)
            : [],
          cwd: form.cwd,
          url: form.url,
          headers: form.headers,
          env: form.env,
          enabled: !!form.enabled,
          startupTimeoutMs: form.startupTimeoutMs,
          toolCallTimeoutMs: form.toolCallTimeoutMs,
          closeTimeoutMs: form.closeTimeoutMs,
          reconnect: form.reconnect,
        }
        setBusy('save')
        setError('')
        setNotice('')
        try {
          await post(body)
          setShowForm(false)
          setEditing(null)
          setForm(emptyForm())
          setNotice(`${name} ${t('saved')}`)
          await fetchRows()
        } catch {
          setError(t('operationFailed'))
        } finally {
          setBusy('')
        }
      }, [form, post, fetchRows, t])

      const field = (key, label, control, full) => h('div', {
        key,
        style: { ...S.field, ...(full ? S.full : null) },
      }, [
        h('label', { key: 'label', style: S.label }, label),
        control,
      ])

      const textInput = (key, value, onChange, extra = {}) => {
        const { style: extraStyle, ...rest } = extra
        return h('input', {
          key,
          type: 'text',
          value: value ?? '',
          style: { ...S.input, ...(extraStyle ?? null) },
          onChange: event => onChange(event.target.value),
          ...rest,
        })
      }

      const textArea = (key, value, onChange) => h('textarea', {
        key,
        value: value ?? '',
        style: { ...S.input, ...S.textarea },
        spellCheck: false,
        onChange: event => onChange(event.target.value),
      })

      const header = h('header', { key: 'head', style: S.head }, [
        h('h1', { key: 'title', style: S.title }, t('title')),
        live ? h('span', {
          key: 'live',
          style: { fontSize: '11px', color: 'var(--dsw-alias-state-success-primary, #79d3a4)' },
        }, `● ${t('live')}`) : null,
        h('button', {
          key: 'refresh', type: 'button', style: S.button,
          disabled: busy === 'refresh', onClick: () => { void load() },
        }, t('refresh')),
      ])

      const hintText = ns ? `${t('hint')}  ${t('nsHint')}: ${ns}` : t('hint')

      return h('div', { style: S.root }, [
        header,
        h('p', { key: 'hint', style: S.hint }, hintText),
        h('p', {
          key: 'status',
          style: {
            ...S.notice,
            minHeight: '18px',
            color: error ? 'var(--dsw-alias-state-error-primary, #ff8b8b)' : 'var(--dsw-alias-state-success-primary, #79d3a4)',
          },
          role: error ? 'alert' : 'status',
        }, error || notice || ''),
        h('div', { key: 'toolbar', style: S.toolbar },
          h('button', { type: 'button', style: S.primary, onClick: startAdd }, t('add')),
        ),
        showForm ? h('section', { key: 'form', style: S.form }, [
          field('name', t('name'), textInput('name', form.name, value => setField('name', value), {
            readOnly: !!editing,
            style: editing ? S.readOnly : null,
          })),
          field('transport', t('transport'), h('select', {
            key: 'transport', value: form.transport, style: S.input,
            onChange: event => setField('transport', event.target.value),
          }, [
            h('option', { key: 'stdio', value: 'stdio' }, 'stdio'),
            h('option', { key: 'http', value: 'streamable-http' }, 'streamable-http'),
          ])),
          field('command', t('command'), textInput('command', form.command, value => setField('command', value))),
          field('url', t('url'), textInput('url', form.url, value => setField('url', value))),
          field('args', t('args'), textArea('args', form.args, value => setField('args', value)), true),
          field('cwd', t('cwd'), textInput('cwd', form.cwd, value => setField('cwd', value))),
          field('headers', t('headers'), textArea('headers', form.headers, value => setField('headers', value))),
          field('env', t('env'), textArea('env', form.env, value => setField('env', value))),
          field('startupTimeoutMs', t('startupTimeoutMs'), textInput('startupTimeoutMs', form.startupTimeoutMs, value => setField('startupTimeoutMs', value), { type: 'number', min: 0, step: 1000 })),
          field('toolCallTimeoutMs', t('toolCallTimeoutMs'), textInput('toolCallTimeoutMs', form.toolCallTimeoutMs, value => setField('toolCallTimeoutMs', value), { type: 'number', min: 0, step: 1000 })),
          field('closeTimeoutMs', t('closeTimeoutMs'), textInput('closeTimeoutMs', form.closeTimeoutMs, value => setField('closeTimeoutMs', value), { type: 'number', min: 0, step: 1000 })),
          field('reconnect', t('reconnect'), textArea('reconnect', form.reconnect, value => setField('reconnect', value))),
          field('enabled', t('enabled'), h('label', { key: 'enabled', style: S.checkboxRow }, [
            h('input', {
              key: 'check', type: 'checkbox', checked: !!form.enabled,
              onChange: event => setField('enabled', event.target.checked),
            }),
            h('span', { key: 'text' }, form.enabled ? t('on') : t('off')),
          ])),
          h('div', { key: 'formActions', style: S.formActions }, [
            h('button', {
              key: 'save', type: 'button', style: S.primary,
              disabled: busy === 'save', onClick: () => { void save() },
            }, busy === 'save' ? `${t('save')}…` : t('save')),
            h('button', {
              key: 'cancel', type: 'button', style: S.button, onClick: cancelForm,
            }, t('cancel')),
          ]),
        ]) : null,
        probeResult ? h('section', { key: 'probe', style: S.probeWrap }, [
          h('div', { key: 'label', style: S.label }, t('probeResult')),
          h('pre', { key: 'box', style: S.probeBox }, probeResult || '—'),
        ]) : null,
        h('div', { key: 'tableWrap', style: S.tableWrap }, h('table', { style: S.table }, [
          h('thead', { key: 'head' }, h('tr', null, [
            h('th', { key: 'name', style: S.th }, t('name')),
            h('th', { key: 'transport', style: S.th }, t('transport')),
            h('th', { key: 'status', style: S.th }, t('status')),
            h('th', { key: 'enabled', style: S.th }, t('enabled')),
            h('th', { key: 'actions', style: S.th }, t('actions')),
          ])),
          h('tbody', { key: 'body' }, rows.length === 0
            ? h('tr', { key: 'empty' }, h('td', {
              colSpan: 5, style: S.empty,
            }, loading ? t('loading') : t('empty')))
            : rows.map((row, index) => {
              const editable = row?.configured === true
              const isProfile = row?.source === 'profile'
              const name = typeof row?.name === 'string' && row.name ? row.name : `(${index})`
              const status = typeof row?.status === 'string' ? row.status : ''
              const detail = typeof row?.statusDetail === 'string' ? row.statusDetail : ''
              const description = [
                row?.command ? `${t('command')}: ${row.command}` : '',
                row?.url ? `${t('url')}: ${row.url}` : '',
                Array.isArray(row?.args) && row.args.length ? `args: ${row.args.join(' ')}` : '',
                detail,
              ].filter(Boolean).join('\n')
              return h('tr', { key: name }, [
                h('td', { key: 'name', style: S.td }, [
                  h('div', { key: 'value', style: S.nameCell }, name),
                  h('div', { key: 'source', style: S.subCell }, isProfile ? t('profileRow') : (editable ? t('configured') : t('plugin'))),
                ]),
                h('td', { key: 'transport', style: S.td }, transportOf(row)),
                h('td', {
                  key: 'status', style: statusStyle(status, S.td), title: description || undefined,
                }, status || '—'),
                h('td', { key: 'enabled', style: S.td }, h(Toggle, {
                  checked: row?.enabled === true,
                  disabled: !editable && !isProfile,
                  busy: busy === `toggle:${row?.name}`,
                  label: row?.enabled ? t('disable') : t('enable'),
                  onClick: () => { void toggle(row) },
                })),
                h('td', { key: 'actions', style: S.td }, h('div', { style: S.actionBar }, [
                  h('button', {
                    key: 'edit', type: 'button', style: { ...S.mini, ...(editable ? null : S.disabled) },
                    disabled: !editable, title: editable ? t('edit') : t('plugin'),
                    onClick: () => startEdit(row),
                  }, t('edit')),
                  h('button', {
                    key: 'restart', type: 'button',
                    style: { ...S.mini, ...(busy === `restart:${row?.name}` ? S.disabled : null) },
                    disabled: isProfile || busy === `restart:${row?.name}`, onClick: () => restart(row),
                  }, busy === `restart:${row?.name}` ? '…' : t('restart')),
                  h('button', {
                    key: 'probe', type: 'button',
                    style: { ...S.mini, ...(busy === `probe:${row?.name}` ? S.disabled : null) },
                    disabled: isProfile || busy === `probe:${row?.name}`, onClick: () => { void probe(row) },
                  }, busy === `probe:${row?.name}` ? '…' : t('probe')),
                  h('button', {
                    key: 'delete', type: 'button', style: { ...S.danger, ...(editable ? null : S.disabled) },
                    disabled: !editable, title: editable ? t('remove') : t('plugin'),
                    onClick: () => { void remove(row) },
                  }, t('remove')),
                ])),
              ])
            }),
        )])),
      ])
    }

    
  return {
      inject: ['slots', 'locale', 'remote', 'remote.mcpManager'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, { en: DICT.en, zh: DICT.zh }))

        const t = ctx.locale.bind(NS)
        const label = () => t('panelTitle')
        const PanelView = () => h(Panel, { t, ctx })

        ctx.slots.inject('main', () => ctx.slots.register({
          name: 'main',
          key: PANEL_KEY,
          locale: NS,
        }, PanelView))

        ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
          name: 'sidebar.panellist',
          id: PANEL_KEY,
          order: 23,
          label,
          locale: NS,
        }, PanelIcon))
      },
    }
})(require);

modules.set('mcpConsole', mcpConsole);

const psInventory = ((require) => {


    const React = require('react')
    const { useCallback, useEffect, useMemo, useState } = React
    const h = React.createElement

    const NS = 'ps-inventory'
    const PANEL_KEY = 'ps-inventory'
    const API = '/ps-inventory/api'

    const DICT = {
      en: {
        'sidebar.label': 'PS inventory',
        title: 'PowerShell environment inventory',
        subtitle: 'Read-only snapshot of commands, modules, PATH entries and installed packages.',
        refresh: 'Refresh',
        refreshing: 'Refreshing…',
        loading: 'Collecting environment data…',
        error: 'Could not load the inventory:',
        errorRequest: 'Could not load the inventory. Try again later.',
        errorNetwork: 'Could not reach the local service. Try again later.',
        collectedAt: 'Collected at',
        psVersion: 'PowerShell',
        pwshVersion: 'PowerShell 7',
        commands: 'Commands',
        modules: 'Modules',
        packages: 'Packages',
        path: 'PATH',
        commandTotal: 'Commands',
        moduleTotal: 'Modules',
        pathTotal: 'PATH dirs',
        toolTotal: 'Tools found',
        packageTotal: 'Packages',
        typeCounts: 'By command type',
        commandSamples: 'Command samples (up to 150 per type)',
        packageSamples: 'Package samples (up to 200 per source)',
        name: 'Name',
        type: 'Type',
        source: 'Source',
        module: 'Module',
        version: 'Version',
        exported: 'Exported commands',
        filter: 'Filter…',
        noData: 'Nothing to show.',
        unavailable: 'Unavailable',
        note: 'All data is read locally. No command is executed except read-only inventory commands.',
      },
      zh: {
        'sidebar.label': 'PS 环境清单',
        title: 'PowerShell 环境清单',
        subtitle: '本机命令、模块、PATH 与已安装包的只读快照。',
        refresh: '重新采集',
        refreshing: '采集中…',
        loading: '正在读取环境数据…',
        error: '读取失败：',
        errorRequest: '读取失败，请稍后重试。',
        errorNetwork: '无法连接本地服务，请稍后重试。',
        collectedAt: '采集时间',
        psVersion: 'Windows PowerShell',
        pwshVersion: 'PowerShell 7',
        commands: '命令',
        modules: '模块',
        packages: '包',
        path: 'PATH',
        commandTotal: '命令数',
        moduleTotal: '模块数',
        pathTotal: 'PATH 目录',
        toolTotal: '发现工具',
        packageTotal: '包数量',
        typeCounts: '按命令类型',
        commandSamples: '命令样本（每类最多 150 条）',
        packageSamples: '包样本（每个来源最多 200 条）',
        name: '名称',
        type: '类型',
        source: '来源',
        module: '模块',
        version: '版本',
        exported: '导出命令数',
        filter: '筛选…',
        noData: '没有可显示的数据。',
        unavailable: '不可用',
        note: '全部在本机只读采集，除清单命令外不执行其他操作。',
      },
    }

    const S = {
      root: {
        display: 'flex', flexDirection: 'column', gap: '12px', padding: '16px 20px 28px',
        height: '100%', minHeight: 0, boxSizing: 'border-box', overflowY: 'auto',
        color: 'var(--dsw-alias-label-primary, #e6e6e6)',
      },
      head: { display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap' },
      title: { margin: 0, fontSize: '16px', fontWeight: 600 },
      hint: { margin: 0, fontSize: '12px', lineHeight: 1.6, color: 'var(--dsw-alias-label-secondary, #9aa0aa)' },
      error: { margin: 0, fontSize: '12px', color: 'var(--dsw-alias-state-error-primary, #ff8b8b)' },
      button: {
        padding: '5px 10px', border: '1px solid var(--dsw-alias-border-l1, rgba(255,255,255,.12))',
        borderRadius: '6px', background: 'transparent', color: 'var(--dsw-alias-label-primary, #e6e6e6)',
        fontSize: '12px', cursor: 'pointer', fontFamily: 'inherit',
      },
      disabled: { opacity: 0.45, cursor: 'default' },
      cards: { display: 'flex', gap: '8px', flexWrap: 'wrap' },
      card: {
        minWidth: '104px', padding: '10px 12px', borderRadius: '8px',
        border: '1px solid var(--dsw-alias-border-l1, rgba(255,255,255,.12))',
        background: 'var(--dsw-alias-bg-layer-1, rgba(255,255,255,.04))',
      },
      cardLabel: { fontSize: '11px', color: 'var(--dsw-alias-label-secondary, #9aa0aa)' },
      cardValue: { marginTop: '4px', fontSize: '18px', fontWeight: 600, fontVariantNumeric: 'tabular-nums' },
      tabs: { display: 'flex', gap: '6px', flexWrap: 'wrap' },
      tab: {
        padding: '5px 10px', borderRadius: '999px', fontSize: '12px', cursor: 'pointer', fontFamily: 'inherit',
        border: '1px solid var(--dsw-alias-border-l1, rgba(255,255,255,.12))',
        background: 'transparent', color: 'var(--dsw-alias-label-secondary, #9aa0aa)',
      },
      tabActive: {
        borderColor: 'var(--dsw-alias-brand-primary, #4f7cff)',
        background: 'var(--dsw-alias-brand-primary, #4f7cff)',
        color: 'var(--dsw-alias-bg-base, #1f2024)',
      },
      input: {
        padding: '5px 8px', borderRadius: '6px', fontSize: '12px', fontFamily: 'inherit',
        border: '1px solid var(--dsw-alias-border-l1, rgba(255,255,255,.12))',
        background: 'var(--dsw-alias-bg-layer-1, rgba(255,255,255,.04))',
        color: 'var(--dsw-alias-label-primary, #e6e6e6)', minWidth: '180px',
      },
      chips: { display: 'flex', gap: '6px', flexWrap: 'wrap' },
      chip: {
        padding: '3px 8px', borderRadius: '999px', fontSize: '11px',
        border: '1px solid var(--dsw-alias-border-l1, rgba(255,255,255,.12))',
      },
      details: {
        border: '1px solid var(--dsw-alias-border-l1, rgba(255,255,255,.12))', borderRadius: '8px',
        background: 'var(--dsw-alias-bg-layer-1, rgba(255,255,255,.04))',
      },
      summary: { padding: '8px 10px', cursor: 'pointer', fontSize: '12px', fontWeight: 600 },
      tableWrap: { overflow: 'auto', maxHeight: '320px' },
      table: { width: '100%', borderCollapse: 'collapse', fontSize: '12px' },
      th: {
        textAlign: 'left', padding: '6px 10px', whiteSpace: 'nowrap', fontWeight: 500,
        color: 'var(--dsw-alias-label-secondary, #9aa0aa)',
        borderBottom: '1px solid var(--dsw-alias-border-l1, rgba(255,255,255,.12))',
      },
      td: {
        padding: '6px 10px', verticalAlign: 'top', wordBreak: 'break-all',
        borderBottom: '1px solid var(--dsw-alias-border-l1, rgba(255,255,255,.08))',
      },
      list: {
        display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: '8px',
      },
      item: {
        padding: '10px 12px', borderRadius: '8px', fontSize: '12px',
        border: '1px solid var(--dsw-alias-border-l1, rgba(255,255,255,.12))',
        background: 'var(--dsw-alias-bg-layer-1, rgba(255,255,255,.04))',
      },
      empty: { padding: '18px', textAlign: 'center', fontSize: '12px', color: 'var(--dsw-alias-label-secondary, #9aa0aa)' },
    }

    function Card({ label, value }) {
      return h('div', { style: S.card }, [
        h('div', { key: 'l', style: S.cardLabel }, label),
        h('div', { key: 'v', style: S.cardValue }, String(value ?? 0)),
      ])
    }

    function Table({ columns, rows }) {
      if (!rows.length) return h('div', { style: S.empty }, '—')
      return h('div', { style: S.tableWrap }, h('table', { style: S.table }, [
        h('thead', { key: 'h' }, h('tr', null, columns.map((column, i) =>
          h('th', { key: i, style: S.th }, column)))),
        h('tbody', { key: 'b' }, rows.map((row, i) =>
          h('tr', { key: i }, row.map((cell, j) => h('td', { key: j, style: S.td }, String(cell ?? '')))))),
      ]))
    }

    function PanelIcon({ size, active }) {
      const edge = Math.round(Number(size) || 18)
      const color = active ? 'var(--dsw-alias-label-primary)' : 'var(--dsw-alias-label-secondary)'
      return h('svg', {
        viewBox: '0 0 64 64', width: edge, height: edge,
        style: { display: 'block' }, 'aria-hidden': true,
      }, [
        h('path', {
          key: 'box', d: 'M8 14h48v36H8z', fill: 'none', stroke: color, 'stroke-width': 5,
        }),
        h('path', {
          key: 'prompt', d: 'M17 26l8 6-8 6', fill: 'none', stroke: color,
          'stroke-width': 5, 'stroke-linecap': 'round', 'stroke-linejoin': 'round',
        }),
        h('path', {
          key: 'line', d: 'M31 38h16', fill: 'none', stroke: color,
          'stroke-width': 5, 'stroke-linecap': 'round',
        }),
      ])
    }

    function createView(t) {
      function InventoryView() {
        const [data, setData] = useState(null)
        const [loading, setLoading] = useState(true)
        const [busy, setBusy] = useState(false)
        const [error, setError] = useState('')
        const [tab, setTab] = useState('commands')
        const [filter, setFilter] = useState('')

        const load = useCallback(async (force) => {
          setBusy(true)
          setError('')
          try {
            const response = await fetch(force ? `${API}?refresh=1` : API, {
              method: force ? 'POST' : 'GET',
              credentials: 'same-origin',
            })
            const payload = await response.json()
            if (!response.ok || !payload || payload.ok !== true) {
              setError('errorRequest')
              return
            }
            setData(payload)
          } catch {
            setError('errorNetwork')
          } finally {
            setBusy(false)
            setLoading(false)
          }
        }, [])

        useEffect(() => { load(false) }, [load])

        const matched = useMemo(() => {
          const needle = filter.trim().toLowerCase()
          if (!needle) return null
          return value => String(value ?? '').toLowerCase().includes(needle)
        }, [filter])

        if (loading) return h('div', { style: S.root }, h('p', { style: S.hint }, t('loading')))

        const packageTotal = (data?.packages || []).reduce((sum, item) => sum + Number(item.packageCount || 0), 0)
        const tabs = [
          ['commands', t('commands')], ['modules', t('modules')],
          ['packages', t('packages')], ['path', t('path')],
        ]
        const cards = [
          [t('psVersion'), data?.psVersion || '—'],
          [t('commandTotal'), data?.commandTotal || 0],
          [t('moduleTotal'), data?.moduleTotal || 0],
          [t('pathTotal'), data?.pathDirectoryCount || 0],
          [t('toolTotal'), (data?.tools || []).length],
          [t('packageTotal'), packageTotal],
        ]

        function content() {
          if (tab === 'commands') {
            const types = data?.commandTypes || {}
            const samples = data?.commandSamples || {}
            return h('div', null, [
              h('div', { key: 'chips', style: S.chips }, Object.entries(types).map(([name, count]) =>
                h('span', { key: name, style: S.chip }, `${name}: ${count}`))),
              h('p', { key: 'hint', style: S.hint }, t('commandSamples')),
              ...Object.keys(samples).map(name => {
                const rows = (samples[name] || [])
                  .filter(item => !matched || matched(item))
                  .map(item => [item, name])
                return h('details', { key: name, style: S.details }, [
                  h('summary', { key: 's', style: S.summary }, `${name} (${types[name] || 0})`),
                  h(Table, { key: 't', columns: [t('name'), t('type')], rows }),
                ])
              }),
            ])
          }
          if (tab === 'modules') {
            const rows = (data?.modules || [])
              .filter(item => !matched || matched(item.Name) || matched(item.ModuleType))
              .map(item => [item.Name, item.Version, item.ModuleType, item.Exported])
            return h(Table, { columns: [t('name'), t('version'), t('type'), t('exported')], rows })
          }
          if (tab === 'packages') {
            return h('div', { style: S.list }, (data?.packages || []).map((item, index) =>
              h('details', { key: index, style: S.item }, [
                h('summary', { key: 's', style: { cursor: 'pointer' } },
                  `${item.name} · ${item.error ? t('unavailable') : (item.packageCount ?? 0)}`),
                item.error
                  ? h('p', { key: 'e', style: S.error }, t('unavailable'))
                  : h('div', { key: 'x' }, [
                      h('p', { style: S.hint }, t('packageSamples')),
                      ...(item.packages || []).map((pkg, i) =>
                        h('div', { key: i }, `${pkg.name}${pkg.version ? ` ${pkg.version}` : ''}`)),
                    ]),
              ])))
          }
          const rows = (data?.pathDirectories || [])
            .filter(item => !matched || matched(item))
            .map((item, i) => [i + 1, item])
          return h(Table, { columns: ['#', t('path')], rows })
        }

        return h('div', { style: S.root }, [
          h('div', { key: 'head', style: S.head }, [
            h('h2', { key: 'title', style: S.title }, t('title')),
            h('button', {
              key: 'refresh', type: 'button', style: { ...S.button, ...(busy ? S.disabled : null) },
              disabled: busy, onClick: () => load(true),
            }, busy ? t('refreshing') : t('refresh')),
          ]),
          h('p', { key: 'hint', style: S.hint }, `${t('subtitle')} ${t('collectedAt')}: ${data?.collectedAt || '—'}`),
          data?.pwshVersion ? h('p', { key: 'pwsh', style: S.hint }, `${t('pwshVersion')}: ${data.pwshVersion}`) : null,
          error ? h('p', { key: 'error', style: S.error }, t(error) || t('errorRequest')) : null,
          h('div', { key: 'cards', style: S.cards }, cards.map(([label, value], i) =>
            h(Card, { key: i, label, value }))),
          h('div', { key: 'tabs', style: S.tabs }, tabs.map(([key, label]) =>
            h('button', {
              key, type: 'button',
              style: { ...S.tab, ...(tab === key ? S.tabActive : null) },
              onClick: () => { setTab(key); setFilter('') },
            }, label))),
          h('input', {
            key: 'filter', style: S.input, value: filter,
            placeholder: t('filter'), onChange: event => setFilter(event.target.value),
          }),
          h('div', { key: 'content' }, content()),
          h('p', { key: 'note', style: S.hint }, t('note')),
        ])
      }
      return InventoryView
    }

    
  return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, { en: DICT.en, zh: DICT.zh }))
        const t = ctx.locale.bind(NS)
        const View = createView(t)
        ctx.slots.inject('main', () => ctx.slots.register({
          name: 'main',
          key: PANEL_KEY,
          locale: NS,
        }, View))
        ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
          name: 'sidebar.panellist',
          id: PANEL_KEY,
          order: 24,
          label: () => t('sidebar.label'),
          locale: NS,
        }, PanelIcon))
      },
    }
})(require);

modules.set('psInventory', psInventory);

const openingInjections = ((require) => {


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
        systemNote: '整段渲染文本，优先来自 request/header 的 system；段落名只在运行时注册表里存在，日志不保存。',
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
        systemMissing: '本会话日志中没有 system/message 或 request/header.system。',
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
        systemNote: 'The rendered text, taken from request/header system first; section names exist only in the live registry and are not stored in the log.',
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
        systemMissing: 'No system/message or request/header.system in this Session log.',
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
      const result = await ctx.remote.session.openWorkspacePath({ path: body.path }, controller.signal)
      if (result && result.opened === false) throw new Error('The system opener rejected the path')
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
      inject: ['slots', 'locale', 'remote', 'remote.session'],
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
})(require);

modules.set('openingInjections', openingInjections);

const modelSelector = ((require) => {


    const React = require('react')
    const { useState, useEffect, useMemo, useCallback, useRef, useSyncExternalStore } = React
    const h = React.createElement

    const NS = 'model-selector-bigger'

    const DICT = {
      en: {
        loadingModels: 'Loading models…',
        selectModel: 'Select model',
        switchFailed: 'The model could not be changed. Please retry.',
        browser: 'Model browser',
        current: 'Current: ',
        noneSelected: 'None selected',
        close: 'Close',
        search: 'Search model name, ID or description…',
        gotIt: 'Got it',
        loadFailed: 'The model catalog could not be loaded. Please retry.',
        reload: 'Reload',
        providersFailed: 'Some providers failed to load: ',
        retry: 'Retry',
        providers: 'Providers',
        allModels: 'All models',
        loadingDirectory: 'Loading the model catalog…',
        noMatch: 'No matching models.',
        noModels: 'No models available.',
        modelCount: '{count} models',
        openBrowser: 'Open model browser, current {current}',
        effortFor: 'Set {effort} for {model}',
        selectWithEffort: 'Select {model} with {effort}',
      },
      zh: {
        loadingModels: '加载模型…',
        selectModel: '选择模型',
        switchFailed: '切换失败，请重试。',
        browser: '模型浏览器',
        current: '当前：',
        noneSelected: '未选择',
        close: '关闭',
        search: '搜索模型名称、ID 或描述…',
        gotIt: '知道了',
        loadFailed: '模型目录加载失败，请重试。',
        reload: '重新加载',
        providersFailed: '部分提供商加载失败：',
        retry: '重试',
        providers: '提供商',
        allModels: '全部模型',
        loadingDirectory: '正在加载模型目录…',
        noMatch: '没有匹配的模型。',
        noModels: '暂无可用模型。',
        modelCount: '{count} 个模型',
        openBrowser: '打开模型浏览器，当前 {current}',
        effortFor: '为 {model} 设置 {effort}',
        selectWithEffort: '选择 {model} 并使用 {effort}',
      },
    }

    const CSS = `
      .msb-trigger {
        display: flex; align-items: center; gap: 4px; max-width: 360px; height: 28px;
        padding: 0 4px 0 8px; border: 0; border-radius: var(--dsw-radius-sm); background: transparent;
        color: var(--dsw-alias-label-secondary); font-family: inherit;
        font-size: 13px; line-height: 20px; font-weight: 400;
        cursor: pointer; outline: none;
      }
      @media (hover: hover) {
        .msb-trigger:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover); }
      }
      .msb-trigger:focus-visible {
        box-shadow: 0 0 0 var(--dsw-focus-ring-width, 2px) var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary));
      }
      .msb-trigger:disabled { color: var(--dsw-alias-label-dimmed); cursor: default; }
      .msb-trigger-name { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .msb-trigger-effort { color: var(--dsw-alias-label-caption); flex: 0 0 auto; }
      .msb-caret { flex: none; color: var(--dsw-alias-label-caption); }

      .msb-overlay {
        position: absolute; inset: 0; display: flex;
        align-items: center; justify-content: center; padding: 24px;
        background: var(--dsw-alias-bg-mask-1); backdrop-filter: var(--dsw-mask-blur);
      }
      .msb-panel {
        box-sizing: border-box; width: min(1080px, 96vw); height: min(760px, 92vh);
        display: flex; flex-direction: column; overflow: hidden;
        background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-primary);
        border: 0; border-radius: var(--dsw-radius-panel);
        box-shadow: var(--dsw-elevation-prominent);
        font-family: inherit; font-size: 14px; line-height: 1.5;
        --dsh-scrollbar-thumb: var(--dsw-alias-scrollbar-bg-l2);
        --dsh-scrollbar-thumb-hover: var(--dsw-alias-scrollbar-hover-l2);
      }
      .msb-header {
        display: flex; align-items: center; gap: 14px; padding: 18px 20px;
        border-bottom: 0.5px solid var(--dsw-alias-border-l1);
      }
      .msb-title { margin: 0; color: var(--dsw-alias-label-primary); font-size: 16px; line-height: 24px; font-weight: 500; }
      .msb-sub { font-size: 12px; color: var(--dsw-alias-label-secondary); }
      .msb-close {
        margin-left: auto; width: 28px; height: 28px; border: 0; border-radius: var(--dsw-radius-sm);
        background: transparent; color: var(--dsw-alias-label-primary); font-size: 20px; cursor: pointer;
      }
      @media (hover: hover) {
        .msb-close:hover { background: var(--dsw-alias-interactive-bg-hover); }
      }
      .msb-toolbar {
        display: flex; align-items: center; gap: 12px; padding: 12px 20px;
        border-bottom: 0.5px solid var(--dsw-alias-border-l1);
      }
      .msb-search {
        flex: 1; box-sizing: border-box; height: 36px; padding: 0 12px;
        border: 0.5px solid var(--dsw-alias-border-l4); border-radius: var(--dsw-radius-md);
        background: var(--dsw-alias-bg-module-platform); color: var(--dsw-alias-label-primary);
        font: inherit; outline: none;
      }
      .msb-search::placeholder { color: var(--dsw-alias-label-caption); }
      .msb-search:focus {
        border-color: var(--dsw-alias-state-business-primary);
        box-shadow: inset 0 0 0 0.5px var(--dsw-alias-state-business-primary);
      }
      .msb-body { flex: 1; display: flex; min-height: 0; }
      .msb-nav {
        width: 210px; flex: none; overflow-y: auto; padding: 12px 10px;
        border-right: 0.5px solid var(--dsw-alias-border-l1);
      }
      .msb-nav-title {
        padding: 6px 12px 10px; font-size: 16px; line-height: 24px; font-weight: 500;
        color: var(--dsw-alias-label-primary);
      }
      .msb-nav-item {
        display: flex; align-items: center; justify-content: space-between; gap: 8px;
        width: 100%; box-sizing: border-box; padding: 9px 12px; margin-bottom: 4px;
        border: 0; border-radius: var(--dsw-radius-md); background: transparent; text-align: left;
        color: var(--dsw-alias-label-primary); font: inherit; cursor: pointer;
      }
      @media (hover: hover) {
        .msb-nav-item:hover { background: var(--dsw-alias-interactive-bg-hover); }
      }
      .msb-nav-item[data-active="1"] {
        background: var(--dsw-specific-sidebar-nav-item-active); color: var(--dsw-alias-label-primary); font-weight: 500;
      }
      .msb-nav-count { font-size: 12px; color: var(--dsw-alias-label-caption); }
      .msb-main { flex: 1; overflow-y: auto; padding: 18px 22px 28px; }
      .msb-section { margin-bottom: 26px; }
      .msb-section-head {
        display: flex; align-items: baseline; gap: 10px; margin-bottom: 12px;
        padding-bottom: 8px; border-bottom: 0.5px solid var(--dsw-alias-border-l1);
      }
      .msb-section-name { font-size: 14px; font-weight: 500; color: var(--dsw-alias-label-primary); }
      .msb-section-count { font-size: 12px; color: var(--dsw-alias-label-caption); }
      .msb-grid {
        display: grid; grid-template-columns: repeat(auto-fill, minmax(min(250px, 100%), 1fr)); gap: 12px;
      }
      .msb-card {
        box-sizing: border-box; display: flex; flex-direction: column; gap: 8px;
        padding: 14px; border: 0.5px solid var(--dsw-alias-border-l4); border-radius: var(--dsw-radius-xl);
        background: var(--dsw-alias-card-fill); cursor: pointer; text-align: left;
        color: var(--dsw-alias-label-primary); font: inherit; transition: border-color .12s, background .12s;
        content-visibility: auto; contain-intrinsic-size: auto 120px;
      }
      @media (hover: hover) {
        .msb-card:hover { background: var(--dsw-alias-card-fill-hover); }
      }
      .msb-card[data-selected="1"] {
        border-color: var(--dsw-alias-border-selected); background: var(--dsw-alias-bg-module-platform);
      }
      .msb-card[data-busy="1"] { opacity: .6; cursor: wait; }
      .msb-card-top { display: flex; align-items: center; gap: 8px; }
      .msb-card-name { font-size: 14px; font-weight: 600; flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .msb-badge {
        flex: none; padding: 1px 6px; border-radius: var(--dsw-radius-xs); font-size: 11px;
        background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-secondary);
      }
      .msb-check { flex: none; font-size: 13px; font-weight: 700; color: var(--dsw-alias-label-primary); }
      .msb-desc {
        margin: 0; font-size: 12px; line-height: 1.45; color: var(--dsw-alias-label-secondary);
        display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden;
      }
      .msb-efforts { display: flex; flex-wrap: wrap; gap: 5px; margin-top: 2px; }
      .msb-effort {
        padding: 3px 8px; border: 0.5px solid var(--dsw-alias-border-l4); border-radius: var(--dsw-radius-sm);
        background: transparent; color: var(--dsw-alias-label-secondary);
        font-family: inherit; font-size: 11px; line-height: 1.4; font-weight: 500; cursor: pointer;
      }
      @media (hover: hover) {
        .msb-effort:hover { background: var(--dsw-alias-interactive-bg-hover); color: var(--dsw-alias-label-primary); }
      }
      .msb-effort[data-active="1"] {
        border-color: var(--dsw-alias-border-selected); color: var(--dsw-alias-label-primary);
        background: var(--dsw-alias-bg-module-platform);
      }
      .msb-empty { padding: 60px 20px; text-align: center; color: var(--dsw-alias-label-tertiary); }
      .msb-status { padding: 40px 20px; text-align: center; color: var(--dsw-alias-label-tertiary); }
      .msb-error {
        margin: 12px 0; padding: 10px 12px; border-radius: var(--dsw-radius-md);
        background: var(--dsw-alias-interactive-bg-hover-danger); color: var(--dsw-alias-state-error-primary); font-size: 12px;
      }
      .msb-reload {
        margin-left: 8px; padding: 2px 8px; border: 0.5px solid currentColor; border-radius: var(--dsw-radius-sm);
        background: transparent; color: inherit; cursor: pointer; font: inherit;
      }
      .msb-close:focus-visible, .msb-nav-item:focus-visible, .msb-card button:focus-visible,
      .msb-effort:focus-visible, .msb-reload:focus-visible {
        outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary));
        outline-offset: 1px;
      }
    `

    const NOOP_SUBSCRIBE = () => () => {}
    const EMPTY_DIRECTORY = { current: null, groups: [], failures: [], status: 'idle', pending: null, error: null, retainedEffort: undefined }
    const FOCUSABLE = 'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])'

    function createOverlayStore() {
      let snapshot = null
      const listeners = new Set()
      return {
        getSnapshot: () => snapshot,
        subscribe(fn) {
          listeners.add(fn)
          return () => { listeners.delete(fn) }
        },
        set(next) {
          if (snapshot === next) return
          snapshot = next
          for (const fn of [...listeners]) fn()
        },
      }
    }

    function orderProviders(groups) {
      const rank = id => id === 'deepseek-account' ? 0 : id === 'deepseek-official' ? 1 : 2
      return groups.slice().sort((a, b) => rank(a.id) - rank(b.id))
    }

    function caret(open) {
      return h('span', { className: 'msb-caret', 'aria-hidden': 'true' }, open ? '▴' : '▾')
    }

    function Styles() {
      return h('style', null, CSS)
    }

    /** Composer seat: trigger only. The browser itself lives in shell.overlay. */
    function ModelBrowser(props) {
      const {
        sessionId, available, directory, t, renderSlot,
        subscribeBrowser, getBrowser, isBrowserOpen, openBrowser, closeBrowser,
      } = props
      const state = useSyncExternalStore(
        useCallback(fn => directory.subscribe(fn), [directory]),
        useCallback(() => directory.getSnapshot(), [directory]),
      )
      const isOpen = useSyncExternalStore(subscribeBrowser, isBrowserOpen)
      const triggerRef = useRef(null)

      // Leaving this Session must not leave its browser open over the next one.
      useEffect(() => () => {
        const value = getBrowser()
        if (value && value.sessionId === sessionId) closeBrowser(false)
      }, [getBrowser, closeBrowser, sessionId])

      const current = state.current
      const currentModel = useMemo(() => {
        if (!current) return null
        for (const group of state.groups) {
          for (const model of group.models) {
            if (group.id === current.provider && model.id === current.model) return { group, model }
          }
        }
        return null
      }, [current, state.groups])

      const effortName = useMemo(() => {
        if (!currentModel || !current) return state.retainedEffort
        const r = currentModel.model.reasoning
        if (!r) return state.retainedEffort
        const id = current.reasoningEffort ?? r.defaultEffort
        if (!id) return state.retainedEffort
        const level = r.efforts.find(x => x.id === id)
        return level ? level.name : id
      }, [currentModel, current, state.retainedEffort])

      const triggerText = currentModel
        ? currentModel.model.name + (effortName ? ' · ' + effortName : '')
        : state.status === 'loading' ? t('loadingModels') : t('selectModel')

      return h(React.Fragment, null,
        h(Styles),
        h('button', {
          ref: triggerRef, type: 'button', className: 'msb-trigger',
          onClick: () => {
            if (!available || isOpen) return
            openBrowser({ renderSlot, restoreFocus: () => triggerRef.current?.focus() })
          },
          disabled: !available,
          'aria-haspopup': 'dialog', 'aria-expanded': isOpen,
          title: triggerText, 'aria-label': t('openBrowser', { current: triggerText }),
        },
          h('span', { className: 'msb-trigger-name' }, triggerText),
          caret(isOpen),
        ),
      )
    }

    /** Root overlay entry: the browser, rendered only while a seat opened it. */
    function ModelOverlay(props) {
      const { getBrowser, subscribeBrowser, resolveText, t } = props
      const browser = useSyncExternalStore(subscribeBrowser, getBrowser)
      const subscribeDirectory = useCallback(
        fn => browser ? browser.directory.subscribe(fn) : NOOP_SUBSCRIBE,
        [browser],
      )
      const getDirectory = useCallback(
        () => browser ? browser.directory.getSnapshot() : EMPTY_DIRECTORY,
        [browser],
      )
      const state = useSyncExternalStore(subscribeDirectory, getDirectory)
      const [query, setQuery] = useState('')
      const [activeProvider, setActiveProvider] = useState(null)
      const [notice, setNotice] = useState(null)
      const searchRef = useRef(null)
      const panelRef = useRef(null)
      const renderSlot = browser && browser.renderSlot

      // Move focus into the dialog on open; a new browser starts from a clean view.
      useEffect(() => {
        if (!browser) return undefined
        setQuery('')
        setActiveProvider(null)
        setNotice(null)
        const id = setTimeout(() => searchRef.current?.focus(), 0)
        return () => clearTimeout(id)
      }, [browser])

      // Escape closes the browser and returns focus to the composer seat.
      useEffect(() => {
        if (!browser) return undefined
        const onKey = (e) => {
          if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); browser.close() }
        }
        document.addEventListener('keydown', onKey)
        return () => document.removeEventListener('keydown', onKey)
      }, [browser])

      // aria-modal is a promise to keep focus inside; Tab must wrap at the edges.
      const onDialogKeyDown = (e) => {
        if (e.key !== 'Tab') return
        const panel = panelRef.current
        if (!panel) return
        const nodes = Array.from(panel.querySelectorAll(FOCUSABLE))
          .filter(node => node.getClientRects().length > 0)
        if (nodes.length === 0) {
          e.preventDefault()
          panel.focus()
          return
        }
        const first = nodes[0]
        const last = nodes[nodes.length - 1]
        const active = document.activeElement
        if (e.shiftKey) {
          if (active === first || !panel.contains(active)) {
            e.preventDefault()
            last.focus()
          }
        } else if (active === last || !panel.contains(active)) {
          e.preventDefault()
          first.focus()
        }
      }

      const current = state.current
      const selectedModel = useMemo(() => {
        if (!current) return null
        for (const group of state.groups) {
          for (const model of group.models) {
            if (group.id === current.provider && model.id === current.model) return { group, model }
          }
        }
        return null
      }, [current, state.groups])

      const choose = useCallback((selection) => {
        if (!browser || !browser.available) return
        setNotice(null)
        void browser.select(selection).then((result) => {
          if (!result) return
          if (result.ok) browser.close()
          else setNotice(t('switchFailed'))
        }, () => setNotice(t('switchFailed')))
      }, [browser, t])

      const filtered = useMemo(() => {
        const q = query.trim().toLowerCase()
        return orderProviders(state.groups).map(group => ({
          ...group,
          models: group.models.filter(m => !q
            || String(m.name || '').toLowerCase().includes(q)
            || String(m.id || '').toLowerCase().includes(q)
            || String(m.description || '').toLowerCase().includes(q)),
        })).filter(group => group.models.length > 0)
      }, [state.groups, query])

      // A search is global: it must not be hidden by an earlier provider pick.
      const searching = query.trim().length > 0
      const effectiveProvider = searching ? null : activeProvider
      const visibleGroups = effectiveProvider
        ? filtered.filter(g => g.id === effectiveProvider)
        : filtered

      const chooseModel = (group, model) => {
        const effort = model.reasoning?.defaultEffort
        choose({
          provider: group.id,
          model: model.id,
          ...effort === undefined ? {} : { reasoningEffort: effort },
        })
      }

      const chooseEffort = (group, model, effortId) => {
        choose({ provider: group.id, model: model.id, reasoningEffort: effortId })
      }

      if (!browser) return null

      return h(React.Fragment, null,
        h(Styles),
        h('div', {
          className: 'msb-overlay',
          onMouseDown: (e) => { if (e.target === e.currentTarget) browser.close() },
        },
          h('div', {
            ref: panelRef, className: 'msb-panel', role: 'dialog', 'aria-modal': 'true',
            'aria-label': t('browser'), tabIndex: -1, onKeyDown: onDialogKeyDown,
          },
            h('div', { className: 'msb-header' },
              h('h2', { className: 'msb-title' }, t('browser')),
              h('span', { className: 'msb-sub' },
                t('current'), selectedModel ? selectedModel.group.name + ' / ' + selectedModel.model.name : t('noneSelected'),
              ),
              h('button', { className: 'msb-close', onClick: () => browser.close(), 'aria-label': t('close') }, '×'),
            ),
            h('div', { className: 'msb-toolbar' },
              h('input', {
                ref: searchRef, className: 'msb-search', type: 'search',
                placeholder: t('search'), 'aria-label': t('search'), value: query,
                onChange: e => setQuery(e.target.value),
              }),
            ),
            notice && h('div', { className: 'msb-error' }, notice,
              h('button', { className: 'msb-reload', onClick: () => setNotice(null) }, t('gotIt')),
            ),
            state.error && h('div', { className: 'msb-error' },
              t('loadFailed'), h('button', { className: 'msb-reload', onClick: browser.load }, t('reload')),
            ),
            state.failures && state.failures.length > 0 && h('div', { className: 'msb-error' },
              t('providersFailed') + state.failures.map(f => f.name || f.id).join('、'),
              h('button', { className: 'msb-reload', onClick: browser.load }, t('retry')),
            ),
            h('div', { className: 'msb-body' },
              h('div', { className: 'msb-nav' },
                h('div', { className: 'msb-nav-title' }, t('providers')),
                h('button', {
                  className: 'msb-nav-item', 'data-active': effectiveProvider === null ? '1' : '0',
                  'aria-pressed': effectiveProvider === null ? 'true' : 'false',
                  onClick: () => { setQuery(''); setActiveProvider(null) },
                }, h('span', null, t('allModels')), h('span', { className: 'msb-nav-count' },
                  filtered.reduce((n, g) => n + g.models.length, 0))),
                filtered.map(g => h('button', {
                  key: g.id, className: 'msb-nav-item',
                  'data-active': effectiveProvider === g.id ? '1' : '0',
                  'aria-pressed': effectiveProvider === g.id ? 'true' : 'false',
                  // Provider navigation and search are exclusive modes: a pick ends the search.
                  onClick: () => { setQuery(''); setActiveProvider(g.id) },
                }, h('span', null, g.name), h('span', { className: 'msb-nav-count' }, g.models.length))),
              ),
              h('div', { className: 'msb-main' },
                state.status === 'loading' && state.groups.length === 0
                  ? h('div', { className: 'msb-status' }, t('loadingDirectory'))
                  : visibleGroups.length === 0
                    ? h('div', { className: 'msb-empty' }, query ? t('noMatch') : t('noModels'))
                    : visibleGroups.map(g => h('section', { key: g.id, className: 'msb-section' },
                      h('div', { className: 'msb-section-head' },
                        h('span', { className: 'msb-section-name' }, g.name),
                        h('span', { className: 'msb-section-count' }, t('modelCount', { count: String(g.models.length) })),
                      ),
                      h('div', { className: 'msb-grid' }, g.models.map(m => {
                        const isSelected = current && current.provider === g.id && current.model === m.id
                        const busy = state.pending && state.pending.provider === g.id && state.pending.model === m.id
                        const levels = Array.isArray(m.reasoning?.efforts) ? m.reasoning.efforts : []
                        const activeEffort = isSelected && current ? current.reasoningEffort ?? m.reasoning?.defaultEffort : null
                        return h('div', {
                          key: m.id, className: 'msb-card',
                          'data-selected': isSelected ? '1' : '0',
                          'data-busy': busy ? '1' : '0',
                        },
                          h('button', {
                            type: 'button',
                            style: {
                              display: 'flex', flexDirection: 'column', alignItems: 'stretch', gap: '8px', width: '100%',
                              padding: '0', border: '0', background: 'transparent',
                              color: 'inherit', font: 'inherit', textAlign: 'left', cursor: busy ? 'wait' : 'pointer',
                            },
                            disabled: !!busy,
                            onClick: () => chooseModel(g, m),
                          },
                            h('div', { className: 'msb-card-top', style: { width: '100%' } },
                              h('span', { className: 'msb-card-name', title: m.name },
                                renderSlot
                                  ? renderSlot('conversation.input.model.label', {
                                      provider: { id: g.id, name: g.name }, model: m,
                                      placement: 'option', selected: !!isSelected,
                                    }, { fallback: m.name })
                                  : m.name),
                              m.badge && h('span', { className: 'msb-badge' }, resolveText(m.badge.text)),
                              isSelected && h('span', { className: 'msb-check' }, busy ? '◌' : '✓'),
                            ),
                            m.description && h('p', { className: 'msb-desc' }, m.description),
                          ),
                          levels.length > 0 && h('div', { className: 'msb-efforts' }, levels.map(level => {
                            // On a different model this is a combined action: switch model and apply the effort.
                            const label = t(isSelected ? 'effortFor' : 'selectWithEffort', {
                              model: String(m.name || ''), effort: String(level.name || level.id || ''),
                            })
                            return h('button', {
                              key: level.id, className: 'msb-effort',
                              'data-active': isSelected && activeEffort === level.id ? '1' : '0',
                              'aria-pressed': isSelected && activeEffort === level.id ? 'true' : 'false',
                              'aria-label': label, title: label,
                              onClick: (e) => { e.stopPropagation(); if (!busy) chooseEffort(g, m, level.id) },
                            }, level.name)
                          })),
                        )
                      })),
                    )),
              ),
            ),
            renderSlot
              ? h('div', { className: 'msb-toolbar', style: { borderTop: '0.5px solid var(--dsw-alias-border-l1)', borderBottom: '0' } },
                  renderSlot('conversation.input.model.options', {
                    locked: !browser.available || !!state.pending,
                    dismiss: () => browser.close(),
                    reportFailure: () => setNotice(t('switchFailed')),
                  }))
              : null,
          ),
        ),
      )
    }

    
  return {
      inject: ['slots', 'sessions', 'locale'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, { en: DICT.en, zh: DICT.zh }))

        const overlayStore = createOverlayStore()
        const getBrowser = overlayStore.getSnapshot
        const subscribeBrowser = overlayStore.subscribe
        const closeBrowser = (restoreFocus) => {
          const value = overlayStore.getSnapshot()
          if (!value) return
          overlayStore.set(null)
          if (restoreFocus && typeof value.restoreFocus === 'function') {
            queueMicrotask(value.restoreFocus)
          }
        }

        // One root-scoped overlay entry serves every session's composer seat.
        ctx.slots.inject('shell.overlay', () => ctx.slots.register({
          name: 'shell.overlay',
          id: 'model-selector-bigger.browser',
          locale: NS,
          inject: () => ({ getBrowser, subscribeBrowser, resolveText: text => ctx.locale.resolveText(text) }),
        }, ModelOverlay))

        ctx.inject(['modelDirectories'], (scope) => {
          const models = scope.modelDirectories
          const sessions = scope.sessions

          scope.slots.inject('conversation.input.model', () => scope.slots.register({
            name: 'conversation.input.model',
            id: 'model-selector-bigger-browser',
            locale: NS,
            children: {
              'conversation.input.model.label': { kind: 'single', scope: 'session', inline: true },
              'conversation.input.model.options': { kind: 'list', scope: 'session' },
            },
            inject: (sessionId) => {
              const directory = models.directoryFor(sessionId)
              const available = sessions.subagentAddress(sessionId) === undefined
              const load = () => {
                if (available) directory.load().catch(() => { /* surfaced on the store */ })
              }
              return {
                sessionId,
                available,
                directory: directory.store,
                load,
                resolveText: text => ctx.locale.resolveText(text),
                getBrowser,
                subscribeBrowser,
                isBrowserOpen: () => {
                  const value = overlayStore.getSnapshot()
                  return !!value && value.sessionId === sessionId
                },
                openBrowser: (extra) => {
                  const value = {
                    sessionId,
                    directory: directory.store,
                    available,
                    load,
                    select: selection => available
                      ? directory.select(selection)
                      : Promise.resolve(undefined),
                    ...extra,
                  }
                  value.close = () => closeBrowser(true)
                  overlayStore.set(value)
                },
                closeBrowser,
              }
            },
          }, ModelBrowser))
        })
      },
    }
})(require);

modules.set('modelSelector', modelSelector);

const modelQuickPick = ((require) => {


    const React = require('react')
    const { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } = React
    const h = React.createElement

    const NS = 'model-quickpick'
    const API = '/dsh-model-quickpick'
    const BRIDGE_KEY = '__CK_MODEL_QUICKPICKS__'
    const MAX_PINS = 6

    const DICT = {
      en: {
        group: 'Quick model picks',
        unavailable: 'This model is not available right now',
        selectFailed: 'The model could not be changed. Please retry.',
        sessionInUse: 'This session is held by another writer. Try again shortly.',
        busy: 'Switching…',
      },
      zh: {
        group: '快捷模型',
        unavailable: '该模型当前不可用',
        selectFailed: '切换失败，请重试。',
        sessionInUse: '会话正被其他写入方占用，请稍后再试。',
        busy: '切换中…',
      },
    }

    const CSS = `
.mqp-row{display:flex;flex-wrap:wrap;justify-content:center;align-items:center;gap:6px;width:100%;max-width:var(--dsh-composer-card-max-width,952px);margin:0 auto;padding:0 var(--dsh-composer-side-clearance,8px);box-sizing:border-box}
.mqp-chip{display:inline-flex;align-items:center;max-width:100%;height:26px;padding:0 10px;border:1px solid var(--dsw-alias-border-l1,currentColor);border-radius:999px;background:transparent;color:var(--dsw-alias-label-secondary,inherit);font:inherit;font-size:12px;line-height:1;cursor:pointer;transition:border-color .15s,color .15s,background .15s}
.mqp-chip:hover:not([disabled]){background:var(--dsw-alias-interactive-bg-hover,transparent);color:var(--dsw-alias-label-primary,inherit)}
.mqp-chip[data-active="true"]{border-color:var(--dsw-alias-brand-primary,currentColor);color:var(--dsw-alias-label-primary,inherit)}
.mqp-chip[data-missing="true"]{border-style:dashed}
.mqp-chip[disabled]{opacity:.45;cursor:default}
.mqp-chip-text{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.mqp-chip:focus-visible{outline:var(--dsw-focus-ring-width,2px) solid var(--dsw-focus-ring-color,currentColor);outline-offset:1px}
.mqp-note{margin:0;width:100%;text-align:center;font-size:11px;line-height:1.4;color:var(--dsw-alias-state-error-primary,currentColor)}
`

    function Styles() {
      return h('style', null, CSS)
    }

    /** One model route resolved from the live catalog, or null when it is gone. */
    function findModel(groups, pin) {
      for (const group of groups) {
        if (group.id !== pin.provider) continue
        for (const model of group.models) {
          if (model.id === pin.model) return { group, model }
        }
      }
      return null
    }

    /** The effort a click would apply, and the one the Session currently holds. */
    function effectiveEffort(reasoning, explicit) {
      return explicit === undefined ? reasoning?.defaultEffort : explicit
    }

    function effortName(reasoning, id) {
      if (id === undefined) return undefined
      const level = (reasoning?.efforts ?? []).find(item => item.id === id)
      return level === undefined ? id : level.name
    }

    /**
     * Pins bridge: the single owner of the pinned list on the Client.
     * Both the composer row and the control panel read this one snapshot, so a
     * save in the panel repaints the chips without a second fetch.
     */
    function createBridge(loadCatalog) {
      const listeners = new Set()
      let state = { status: 'idle', pins: [], revision: 0, error: null }
      let inflight = null

      const emit = () => {
        for (const listener of [...listeners]) {
          try {
            listener()
          } catch {
            // A subscriber must never break the store for the others.
          }
        }
      }
      const set = (patch) => {
        state = { ...state, ...patch }
        emit()
      }

      async function request(method, body) {
        const response = await fetch(API, {
          method,
          credentials: 'same-origin',
          ...(body === undefined
            ? {}
            : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
        })
        let data = null
        try {
          data = await response.json()
        } catch {
          data = null
        }
        if (data === null || data.ok !== true) {
          const failure = new Error(typeof data?.message === 'string' ? data.message : 'request failed')
          failure.code = typeof data?.code === 'string' ? data.code : `http_${response.status}`
          failure.publicMessage = typeof data?.message === 'string' ? data.message : undefined
          throw failure
        }
        return data
      }

      function refresh() {
        if (inflight !== null) return inflight
        set({ status: 'loading', error: null })
        inflight = request('GET')
          .then((data) => {
            set({ status: 'ready', pins: data.pins ?? [], revision: data.revision ?? 0, error: null })
            return state
          })
          .catch((failure) => {
            set({ status: 'error', error: failure?.code ?? 'internal' })
            return state
          })
          .finally(() => { inflight = null })
        return inflight
      }

      /** Load once; a failed previous attempt is retried. */
      function ensure() {
        if (state.status === 'ready' || state.status === 'loading') return Promise.resolve(state)
        return refresh()
      }

      async function save(pins, baseRevision) {
        const data = await request('POST', { action: 'replace', baseRevision, pins })
        set({ status: 'ready', pins: data.pins ?? [], revision: data.revision ?? baseRevision + 1, error: null })
        return state
      }

      return {
        subscribe(listener) {
          listeners.add(listener)
          return () => { listeners.delete(listener) }
        },
        getState() { return state },
        ensure,
        refresh,
        save,
        maxPins: MAX_PINS,
        catalog: loadCatalog,
      }
    }

    /** The global Host catalog, loaded once per Client activation. */
    function createCatalog(remote) {
      let groups = []
      let status = 'idle'
      let inflight = null

      async function load() {
        if (status === 'ready') return { groups }
        if (inflight !== null) return inflight
        status = 'loading'
        inflight = (async () => {
          try {
            if (remote === undefined) throw new Error('remote.session is not available')
            const response = await remote.modelCatalog()
            if (response === undefined || response.ok !== true) {
              throw new Error(typeof response?.error?.code === 'string' ? response.error.code : 'catalog-unavailable')
            }
            groups = response.value?.groups ?? []
            status = 'ready'
            return { groups }
          } catch (failure) {
            status = 'error'
            throw failure
          } finally {
            inflight = null
          }
        })()
        return inflight
      }

      return {
        load,
        reset() {
          groups = []
          status = 'idle'
          inflight = null
        },
      }
    }

    /**
     * Composer row: one chip per pinned combination, New Sessions only.
     * @param props owner zone values, standard Session props, and the seat's inject face.
     */
    function QuickPickRow(props) {
      const {
        session, sessionId, available, directory, select, load, bridge, t,
      } = props
      const subscribeDirectory = useCallback(fn => directory.subscribe(fn), [directory])
      const getDirectory = useCallback(() => directory.getSnapshot(), [directory])
      const directoryState = useSyncExternalStore(subscribeDirectory, getDirectory)
      const pinsState = useSyncExternalStore(bridge.subscribe, bridge.getState)
      const [notice, setNotice] = useState(null)
      const [busyId, setBusyId] = useState(null)
      const noticeTimer = useRef(null)

      // One catalog load and one pins load per Session; both share an in-flight
      // request, so a re-render never repeats the call.
      useEffect(() => {
        if (!available) return
        load()
        bridge.ensure()
      }, [available, sessionId, load, bridge])

      useEffect(() => () => {
        if (noticeTimer.current !== null) clearTimeout(noticeTimer.current)
      }, [])

      const showNotice = useCallback((text) => {
        setNotice(text)
        if (noticeTimer.current !== null) clearTimeout(noticeTimer.current)
        noticeTimer.current = setTimeout(() => { setNotice(null) }, 4000)
      }, [])

      const apply = useCallback((entry) => {
        if (entry.missing) return
        setNotice(null)
        setBusyId(entry.pin.id)
        const selection = {
          provider: entry.pin.provider,
          model: entry.pin.model,
          ...entry.pin.reasoningEffort === undefined
            ? {}
            : { reasoningEffort: entry.pin.reasoningEffort },
        }
        let pending
        try {
          pending = Promise.resolve(select(selection))
        } catch {
          // The directory refuses synchronously only for an unavailable Session,
          // which the row already hides; keep the failure local just in case.
          showNotice(t('selectFailed'))
          setBusyId(null)
          return
        }
        pending.then((result) => {
          if (result === undefined) return
          if (!result.ok) {
            showNotice(result.error.code === 'session/writer-held' ? t('sessionInUse') : t('selectFailed'))
          }
        }, () => { showNotice(t('selectFailed')) }).then(() => { setBusyId(null) })
      }, [select, showNotice, t])

      const blank = session !== undefined && session.blank === true
      const pins = pinsState.pins ?? []
      const current = directoryState.current ?? null
      const groups = directoryState.groups ?? []

      const entries = useMemo(() => pins.map((pin) => {
        const found = findModel(groups, pin)
        const missing = found === null
        const reasoning = found === null ? undefined : found.model.reasoning
        const pinEffort = effectiveEffort(reasoning, pin.reasoningEffort)
        const name = effortName(reasoning, pinEffort)
        const text = found === null
          ? (pin.label ?? `${pin.provider} / ${pin.model}`)
          : `${found.model.name}${name === undefined ? '' : ` · ${name}`}`
        const active = found !== null
          && current !== null
          && current.provider === pin.provider
          && current.model === pin.model
          && effectiveEffort(reasoning, current.reasoningEffort) === pinEffort
        const provider = found === null ? pin.provider : found.group.name
        return {
          pin,
          missing,
          active,
          text,
          title: missing ? t('unavailable') : `${provider} / ${found.model.name}`,
        }
      }), [pins, groups, current, t])

      // New Session only: the row disappears with the first message of the turn.
      if (!available || !blank || entries.length === 0) return null
      // Nothing resolves before the catalog lands; the model seat owns its own
      // loading and failure surfaces, so the row stays silent meanwhile.
      if (groups.length === 0 || directoryState.status === 'error') return null

      const locked = busyId !== null || directoryState.status === 'selecting'

      return h(React.Fragment, null,
        h(Styles),
        h('div', { className: 'mqp-row', role: 'group', 'aria-label': t('group') },
          entries.map(entry => h('button', {
            key: entry.pin.id,
            type: 'button',
            className: 'mqp-chip',
            'data-active': entry.active ? 'true' : 'false',
            'data-missing': entry.missing ? 'true' : 'false',
            'aria-pressed': entry.active ? 'true' : 'false',
            'aria-busy': busyId === entry.pin.id ? 'true' : undefined,
            disabled: locked || entry.missing,
            title: entry.title,
            onClick: () => { apply(entry) },
          }, h('span', { className: 'mqp-chip-text' }, busyId === entry.pin.id ? t('busy') : entry.text)))),
        notice === null
          ? null
          : h('p', { className: 'mqp-note', role: 'status' }, notice),
      )
    }

    
  return {
      inject: ['slots', 'locale', 'remote', 'remote.session'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, { zh: DICT.zh, en: DICT.en }))

        const catalog = createCatalog(ctx.remote?.session)
        const bridge = createBridge(() => catalog.load())

        ctx.inject(['slots', 'modelDirectories', 'sessions'], (scope) => {
          scope.effect(() => {
            window[BRIDGE_KEY] = bridge
            return () => {
              if (window[BRIDGE_KEY] === bridge) delete window[BRIDGE_KEY]
              catalog.reset()
            }
          }, 'model-quickpick: panel bridge')

          const models = scope.modelDirectories
          const sessions = scope.sessions
          scope.slots.inject('conversation.input.dock', () => scope.slots.register({
            name: 'conversation.input.dock',
            id: 'model-quickpick.chips',
            order: 10,
            locale: NS,
            inject: (sessionId) => {
              const directory = models.directoryFor(sessionId)
              const available = sessions.subagentAddress(sessionId) === undefined
              return {
                sessionId,
                available,
                directory: directory.store,
                load: () => {
                  if (available) directory.load().catch(() => { /* surfaced on the store */ })
                },
                select: selection => available
                  ? directory.select(selection)
                  : Promise.resolve(undefined),
                bridge,
              }
            },
          }, QuickPickRow))
        })
      },
    }
})(require);

modules.set('modelQuickPick', modelQuickPick);

const ckControl = ((require) => {


    const React = require('react')
    const { useEffect, useState, useCallback, useSyncExternalStore } = React
    const h = React.createElement

    const NS = 'ck-control'
    const PANEL_KEY = 'ck-control'
    const API = '/ck-suite/modules'
    // Published by the model-quickpick Client module; the panel only reads it.
    const QUICK_PICKS = '__CK_MODEL_QUICKPICKS__'
    const MAX_QUICK_PICKS = 6

    // Module id -> merged root config key (kept in step with ck-control/index.js).
    const CONFIG_KEY_OF = {
      'turn-chime': 'turnChime', 'prompt-quickfill': 'promptQuickfill',
      'token-usage': 'tokenUsage',
      'skills-manager': 'skillsManager', 'mcp-console': 'mcpConsole',
      'skill-pack': 'skillPack', 'mcp-pack': 'mcpPack',
      'ps-inventory': 'psInventory', 'opening-injections': 'openingInjections',
      'model-selector-bigger': 'modelSelector', 'model-quickpick': 'modelQuickPick',
    }

    const DICT = {
      en: {
        title: 'Plugin bundle settings',
        hint: 'Settings are shown as a multi-level list. Global settings come first, followed by each plugin and its own settings. Changes are written to the current profile and survive a restart.',
        globalTitle: 'Global settings',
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
        updateTitle: 'Plugin suite update',
        updateCurrent: 'Installed: {version}',
        updateLatest: 'Available: {version}',
        updateUpToDate: 'Up to date',
        updateLinkMode: 'Local-link install: updating from GitHub is unavailable. Reinstall from a pinned GitHub version first.',
        updateApply: 'Update to {version}',
        updateApplyConfirm: 'Confirm update',
        updateApplying: 'Updating',
        updateRestart: 'Update saved. Restart DSH to load it.',
        updateApplied: 'Updated to {version}.',
        updateFailed: 'The update did not apply. Please retry.',
        updateErrTimeout: 'Update check timed out.',
        updateErrHttp: 'Update check failed (HTTP {status}).',
        updateErrIndex: 'The remote version index is invalid.',
        updateErrGeneric: 'Update check failed.',
        pinsTitle: 'Quick model picks',
        pinsHint: 'Up to {max} pinned model + reasoning-effort combinations. They appear above the composer in a New Session only.',
        pinsUnavailable: 'The model catalog or the quick-pick module is not available. Enable this plugin first.',
        pinsDisabled: 'Temporarily off. Turn the switch above on to edit the pinned combinations.',
        pinsLoading: 'Loading the model catalog…',
        pinsCatalogFailed: 'The model catalog could not be loaded. Retry after reopening this panel.',
        pinsEmpty: 'No pinned combinations yet. Add one below.',
        pinsAdd: 'Add a combination',
        pinsSave: 'Save',
        pinsSaving: 'Saving',
        pinsReset: 'Discard changes',
        pinsUp: 'Move up',
        pinsDown: 'Move down',
        pinsRemove: 'Remove',
        pinsModel: 'Model',
        pinsEffort: 'Reasoning effort',
        pinsDefaultEffort: 'Model default',
        pinsMissing: 'This model is not available right now',
        pinsCount: '{count} / {max}',
        pinsFull: 'The list is full. Remove one before adding another.',
        pinsStale: 'The list was changed in another window and has been reloaded. Save again to keep this edit.',
        pinsSaveFailed: 'The pinned combinations were not saved. Please retry.',
        pinsStoreCorrupt: 'The sidecar file is unreadable, so nothing was written. Fix or remove the file, then reload.',
      },
      zh: {
        title: '插件包设置',
        hint: '设置按多级列表展示：先是全局设置，再是各插件及其设置项。开关与设置都会写入当前 profile，重启后保留。',
        globalTitle: '全局设置',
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
        updateTitle: '插件包更新',
        updateCurrent: '已安装：{version}',
        updateLatest: '可更新到：{version}',
        updateUpToDate: '已是最新版本',
        updateLinkMode: '当前是本地链接安装，无法从 GitHub 更新。请先用固定 commit 的 GitHub 版本重新安装。',
        updateApply: '更新到 {version}',
        updateApplyConfirm: '确认更新',
        updateApplying: '更新中',
        updateRestart: '更新已保存，重启 DSH 后生效。',
        updateApplied: '已更新到 {version}。',
        updateFailed: '更新未生效，请重试。',
        updateErrTimeout: '检查更新超时。',
        updateErrHttp: '检查更新失败（HTTP {status}）。',
        updateErrIndex: '远端版本索引无效。',
        updateErrGeneric: '检查更新失败。',
        pinsTitle: '模型快捷项',
        pinsHint: '最多固定 {max} 个「模型 + 思考强度」组合。只在新对话的输入框上方显示。',
        pinsUnavailable: '模型目录或快捷模型模块不可用。请先启用这个插件。',
        pinsDisabled: '当前已关闭。打开上面的开关后再编辑固定项。',
        pinsLoading: '正在加载模型目录…',
        pinsCatalogFailed: '模型目录加载失败。重新打开这个面板后重试。',
        pinsEmpty: '还没有固定项，先在下面添加一个。',
        pinsAdd: '添加一项',
        pinsSave: '保存',
        pinsSaving: '保存中',
        pinsReset: '撤销修改',
        pinsUp: '上移',
        pinsDown: '下移',
        pinsRemove: '删除',
        pinsModel: '模型',
        pinsEffort: '思考强度',
        pinsDefaultEffort: '模型默认',
        pinsMissing: '该模型当前不可用',
        pinsCount: '{count} / {max}',
        pinsFull: '已经有 {max} 项了，先删一项再添加。',
        pinsStale: '快捷模型已在其他窗口修改，已重新读取。请再保存一次。',
        pinsSaveFailed: '快捷模型未保存，请重试。',
        pinsStoreCorrupt: '存储文件无法解析，未做任何写入。修好或删除该文件后重新加载。',
      },
    }

    const READ_ONLY_KEY = {
      'management-required': 'readOnlyManagement',
      unaddressable: 'readOnlyUnaddressable',
    }

    const UPDATE_ERRORS = {
      timeout: 'updateErrTimeout',
      invalid_index: 'updateErrIndex',
    }

    function updateErrorText(t, code) {
      if (typeof code === 'string' && code.startsWith('http_')) return t('updateErrHttp', { status: code.slice(5) })
      return t(UPDATE_ERRORS[code] ?? 'updateErrGeneric')
    }

    function publicError(data, fallback) {
      return typeof data?.error === 'string' && data.error ? data.error : fallback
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
.ckctl-row button:focus-visible,.ckctl-row input:focus-visible{outline:var(--dsw-focus-ring-width,2px) solid var(--dsw-focus-ring-color,var(--dsw-alias-brand-primary,#4f7cff));outline-offset:1px}
.ckctl-retry{align-self:flex-start;padding:5px 10px;border:1px solid var(--dsw-alias-border-l2,rgba(255,255,255,.2));border-radius:4px;background:transparent;color:var(--dsw-alias-label-primary,#e6e6e6);cursor:pointer;font:inherit;font-size:11px}
.ckctl-switch{position:relative;flex:0 0 auto;width:34px;height:20px;box-sizing:border-box;border:1px solid var(--dsw-alias-label-secondary,#9aa0aa);border-radius:999px;padding:0;cursor:pointer;background:var(--dsw-alias-bg-layer-2,rgba(128,128,128,.35));transition:background .15s}
.ckctl-switch[aria-checked="true"]{background:var(--dsw-alias-brand-primary,#4f7cff);border-color:var(--dsw-alias-brand-primary,#4f7cff)}
.ckctl-switch[disabled]{opacity:.5;cursor:default}
.ckctl-knob{position:absolute;top:3px;left:3px;width:14px;height:14px;border-radius:50%;background:var(--dsw-alias-label-secondary,#9aa0aa);transition:transform .15s,background .15s}
.ckctl-switch[aria-checked="true"] .ckctl-knob{transform:translateX(14px);background:var(--dsw-alias-bg-base,#1f2024)}
.ckctl-select{max-width:220px;padding:5px 7px;border:1px solid var(--dsw-alias-border-l2,rgba(255,255,255,.2));border-radius:4px;background:var(--dsw-alias-bg-base,transparent);color:inherit;font:inherit;font-size:12px}
.ckctl-pins-head{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:7px 10px 0}
.ckctl-pins-count{font-size:11px;color:var(--dsw-alias-label-secondary,#9aa0aa)}
.ckctl-pins-list{display:flex;flex-direction:column}
.ckctl-pins-row{display:flex;align-items:flex-start;justify-content:space-between;gap:12px}
.ckctl-pins-missing{font-size:11px;line-height:1.5;color:var(--dsw-alias-state-warn-primary,#e0b75a)}
.ckctl-pins-footer{display:flex;align-items:center;gap:8px;padding:8px 10px}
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
      const [confirmUpdate, setConfirmUpdate] = useState(false)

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
          } else {
            // Keep the merged Client factory's flags in step with the Host
            // config before the HMR reload swaps the factory.
            const flagKey = CONFIG_KEY_OF[module.id]
            if (flagKey !== undefined && typeof window.__CK_SET_FLAGS__ === 'function') {
              window.__CK_SET_FLAGS__({ [flagKey]: next })
            }
            if (data.needsRestart) setNotice(t('restartRequired', { name: module.name }))
          }
        } catch {
          revert()
          setError(t('applyFailed'))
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
        setConfirmUpdate(false)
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
          if (data.needsRestart) setNotice(t('updateRestart'))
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
          h('div', { key: 'update', className: 'ckctl-row ckctl-global-row' }, [
            h('div', { key: 'main', className: 'ckctl-row-main' }, [
              h('span', { key: 'label', className: 'ckctl-row-label' }, t('updateTitle')),
              h('span', { key: 'current', className: 'ckctl-row-meta' },
                t('updateCurrent', { version: update?.current ?? '—' })),
              update?.latest
                ? h('span', { key: 'latest', className: 'ckctl-row-meta' }, t('updateLatest', { version: update.latest }))
                : h('span', { key: 'latest', className: 'ckctl-row-meta' }, t('updateUpToDate')),
              update?.sourceKind === 'link' || update?.updatable === false
                ? h('span', { key: 'mode', className: 'ckctl-row-warn' }, t('updateLinkMode'))
                : null,
              update?.error
                ? h('span', { key: 'error', className: 'ckctl-row-warn', role: 'alert' }, updateErrorText(t, update.error))
                : null,
            ]),
            h('div', { key: 'actions', className: 'ckctl-row-actions' }, [
              update?.latest && update?.updatable === true && update?.sourceKind === 'git'
                ? h('button', {
                  key: 'apply',
                  type: 'button',
                  className: 'ckctl-btn',
                  disabled: updateBusy !== '',
                  onClick: () => {
                    if (!confirmUpdate) { setConfirmUpdate(true); return }
                    void requestUpdate('apply')
                  },
                }, confirmUpdate
                  ? t('updateApplyConfirm')
                  : updateBusy === 'apply' ? t('updateApplying') : t('updateApply', { version: update.latest }))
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
              module.editor === 'model-quickpicks'
                ? h(QuickPicksEditor, { key: 'editor', module, t })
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
     * The pinned model+effort editor. It owns no Host API of its own: the
     * model-quickpick Client module publishes the bridge, and this component
     * only renders and calls it, so neither bundle imports the other.
     * @param props - the panel module row, the bound translate, and nothing else.
     */
    function QuickPicksEditor(props) {
      const bridge = typeof window === 'undefined' ? undefined : window[QUICK_PICKS]
      if (bridge === undefined || bridge === null) {
        return h('div', { className: 'ckctl-nested' }, h(HintRow, { text: props.t('pinsUnavailable') }))
      }
      return h(QuickPicksBody, { module: props.module, t: props.t, bridge })
    }

    /** The editor body; hooks run unconditionally and the switches decide the view. */
    function QuickPicksBody({ module, t, bridge }) {
      const state = useSyncExternalStore(bridge.subscribe, bridge.getState)
      const [groups, setGroups] = useState(null)
      const [draft, setDraft] = useState(null)
      const [error, setError] = useState('')
      const [busy, setBusy] = useState(false)
      const [catalogFailed, setCatalogFailed] = useState(false)

      useEffect(() => {
        if (module.enabled) void bridge.ensure()
      }, [module.enabled, bridge])

      useEffect(() => {
        if (!module.enabled) return undefined
        let live = true
        setCatalogFailed(false)
        bridge.catalog().then(
          (value) => { if (live) setGroups(value.groups ?? []) },
          () => { if (live) setCatalogFailed(true) },
        )
        return () => { live = false }
      }, [module.enabled, bridge])

      // The stored list seeds the draft once; later edits stay until save/reset.
      useEffect(() => {
        if (state.status !== 'ready') return
        setDraft(current => current === null ? state.pins.map(pin => ({ ...pin })) : current)
      }, [state.status, state.pins])

      if (!module.enabled) {
        return h('div', { className: 'ckctl-nested' }, h(HintRow, { text: t('pinsDisabled') }))
      }

      const rows = draft ?? []
      const comparable = list => list.map(row => [row.provider, row.model, row.reasoningEffort ?? ''])
      const dirty = draft !== null && JSON.stringify(comparable(rows)) !== JSON.stringify(comparable(state.pins))

      const findEntry = (row) => {
        for (const group of groups ?? []) {
          for (const model of group.models) {
            if (group.id === row.provider && model.id === row.model) return { group, model }
          }
        }
        return null
      }
      const move = (index, delta) => {
        setDraft((current) => {
          const target = index + delta
          if (current === null || target < 0 || target >= current.length) return current
          const next = current.slice()
          const item = next[index]
          next[index] = next[target]
          next[target] = item
          return next
        })
      }
      const remove = (index) => {
        setDraft(current => current === null ? current : current.filter((_, at) => at !== index))
      }
      const add = () => {
        const head = groups?.[0]
        const first = head?.models?.[0]
        if (head === undefined || first === undefined) return
        setDraft((current) => {
          if (current === null || current.length >= MAX_QUICK_PICKS) return current
          return [...current, {
            id: `qp-${Date.now().toString(36)}-${current.length}`,
            provider: head.id,
            model: first.id,
          }]
        })
      }
      const reset = () => {
        setError('')
        setDraft(state.pins.map(pin => ({ ...pin })))
      }
      const save = () => {
        if (draft === null) return
        setBusy(true)
        setError('')
        const payload = draft.map(row => ({
          ...row.id === undefined ? {} : { id: row.id },
          provider: row.provider,
          model: row.model,
          ...row.reasoningEffort === undefined || row.reasoningEffort === ''
            ? {}
            : { reasoningEffort: row.reasoningEffort },
          ...row.label === undefined ? {} : { label: row.label },
        }))
        bridge.save(payload, state.revision).then((saved) => {
          setDraft(saved.pins.map(pin => ({ ...pin })))
        }, (caught) => {
          setError(caught?.code === 'stale-revision'
            ? t('pinsStale')
            : caught?.code === 'store-corrupt'
              ? t('pinsStoreCorrupt')
              : typeof caught?.publicMessage === 'string' && caught.publicMessage !== ''
                ? caught.publicMessage
                : t('pinsSaveFailed'))
          if (caught?.code === 'stale-revision') void bridge.refresh()
        }).then(() => { setBusy(false) }, () => { setBusy(false) })
      }

      const renderRow = (row, index) => {
        const found = findEntry(row)
        const reasoning = found === null ? undefined : found.model.reasoning
        const efforts = reasoning?.efforts ?? []
        const value = `${row.provider}::${row.model}`
        return h('div', { key: row.id ?? `row-${index}`, className: 'ckctl-row ckctl-option-row ckctl-pins-row' },
          h('div', { className: 'ckctl-row-main' },
            h('div', { className: 'ckctl-option-controls' },
              h('select', {
                className: 'ckctl-select',
                value,
                'aria-label': t('pinsModel'),
                onChange: (event) => {
                  const [provider, model] = event.target.value.split('::')
                  setDraft(current => current === null ? current : current.map((item, at) => at === index
                    ? { ...item, provider, model, reasoningEffort: undefined }
                    : item))
                },
              },
                found === null
                  ? h('option', { value }, row.label ?? `${row.provider} / ${row.model}`)
                  : null,
                (groups ?? []).map(group => h('optgroup', { key: group.id, label: group.name },
                  group.models.map(model => h('option', {
                    key: `${group.id}::${model.id}`,
                    value: `${group.id}::${model.id}`,
                  }, model.name))))),
              h('select', {
                className: 'ckctl-select',
                value: row.reasoningEffort ?? '',
                'aria-label': t('pinsEffort'),
                disabled: efforts.length === 0,
                onChange: (event) => {
                  const next = event.target.value
                  setDraft(current => current === null ? current : current.map((item, at) => {
                    if (at !== index) return item
                    if (next === '') {
                      const copy = { ...item }
                      delete copy.reasoningEffort
                      return copy
                    }
                    return { ...item, reasoningEffort: next }
                  }))
                },
              },
                h('option', { value: '' }, t('pinsDefaultEffort')),
                efforts.map(level => h('option', { key: level.id, value: level.id }, level.name)))),
            found === null
              ? h('span', { className: 'ckctl-pins-missing' }, t('pinsMissing'))
              : null),
          h('div', { className: 'ckctl-row-actions' },
            h('button', {
              type: 'button', className: 'ckctl-btn',
              disabled: index === 0, 'aria-label': t('pinsUp'),
              onClick: () => { move(index, -1) },
            }, '↑'),
            h('button', {
              type: 'button', className: 'ckctl-btn',
              disabled: index === rows.length - 1, 'aria-label': t('pinsDown'),
              onClick: () => { move(index, 1) },
            }, '↓'),
            h('button', {
              type: 'button', className: 'ckctl-btn',
              'aria-label': t('pinsRemove'),
              onClick: () => { remove(index) },
            }, '×')))
      }

      return h('div', { className: 'ckctl-nested' },
        h('div', { className: 'ckctl-pins-head' },
          h('span', { className: 'ckctl-option-label' }, t('pinsTitle')),
          h('span', { className: 'ckctl-pins-count' },
            t('pinsCount', { count: String(rows.length), max: String(MAX_QUICK_PICKS) }))),
        h('div', { className: 'ckctl-pins-head' },
          h('span', { className: 'ckctl-row-desc' },
            t('pinsHint', { max: String(MAX_QUICK_PICKS) }))),
        error === '' ? null : h('p', { className: 'ckctl-pins-missing', role: 'alert' }, error),
        catalogFailed ? h(HintRow, { text: t('pinsCatalogFailed') }) : null,
        draft === null
          ? h(HintRow, { text: t('pinsLoading') })
          : rows.length === 0
            ? h(HintRow, { text: t('pinsEmpty') })
            : h('div', { className: 'ckctl-pins-list' }, rows.map(renderRow)),
        h('div', { className: 'ckctl-pins-footer' },
          h('button', {
            type: 'button', className: 'ckctl-btn',
            disabled: busy || draft === null || groups === null || groups.length === 0
              || rows.length >= MAX_QUICK_PICKS,
            onClick: add,
          }, t('pinsAdd')),
          h('button', {
            type: 'button', className: 'ckctl-btn ckctl-btn-primary',
            disabled: busy || !dirty,
            onClick: save,
          }, busy ? t('pinsSaving') : t('pinsSave')),
          h('button', {
            type: 'button', className: 'ckctl-btn',
            disabled: busy || !dirty,
            onClick: reset,
          }, t('pinsReset')),
          rows.length >= MAX_QUICK_PICKS
            ? h('span', { className: 'ckctl-row-meta' }, t('pinsFull', { max: String(MAX_QUICK_PICKS) }))
            : null))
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
})(require);

modules.set('ckControl', ckControl);
    // Feature switches mirror the root patch defaults; the control panel writes
    // overrides to localStorage and the Host writes matching config so a reload
    // (triggered by configEditor) makes both halves agree.
    const DEFAULT_FLAGS = {
      turnChime: true, promptQuickfill: true, tokenUsage: true, skillsManager: true,
      mcpConsole: true, psInventory: true, openingInjections: true,
      modelSelector: true, modelQuickPick: true, ckControl: true,
    }
    function readFlags() {
      try {
        const raw = window.localStorage.getItem('ck-plugin-suite.flags')
        return raw ? { ...DEFAULT_FLAGS, ...JSON.parse(raw) } : { ...DEFAULT_FLAGS }
      } catch { return { ...DEFAULT_FLAGS } }
    }
    window.__CK_SET_FLAGS__ = (patch) => {
      try {
        const next = { ...readFlags(), ...patch }
        window.localStorage.setItem('ck-plugin-suite.flags', JSON.stringify(next))
      } catch {}
    }

    return {
      inject: ['slots', 'locale', 'layout', 'remote', 'remote.mcpManager', 'remote.session'],
      apply(ctx) {
        const flags = readFlags()
        for (const [key, mod] of modules) {
          if (flags[key] === false) continue
          if (typeof mod.apply === 'function') mod.apply(ctx)
        }
      },
    }
  },
})
