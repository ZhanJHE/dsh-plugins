window.__ModuleLoader__.load({
  id: '@local/turn-chime',
  factory(require) {
    const React = require('react');
    const { useState, useSyncExternalStore } = React;
    const h = React.createElement;
    // Tunables stay inside this subpackage; no shared Config is touched.
    const TURNS_PATH = '/dsh-turn-chime/turns'
    const ACTIVITY_DEBOUNCE_MS = 500
    const PULL_RETRY_MS = 300
    const MAX_PULL_RETRIES = 2
    const MAX_SEEN_KEYS = 400
    const FAILED_REASONS = new Set([
      'error', 'failed', 'aborted', 'cancelled', 'canceled',
      'blocked', 'interrupted', 'max-tokens', 'forked',
    ])

    // Runtime dictionaries live here because a Client bundle cannot import
    // locale/*.json (those files only carry Plugin Manager `meta` copy).
    const zh = {
      'notify.title': 'DeepSeek Harness',
      'notify.body': '本轮已完成',
      'notify.body.failure': '本轮执行失败',
      'notice.denied': '桌面通知已被浏览器阻止。请在系统或站点通知设置中重新允许，然后重启 DSH。',
      'notice.dismiss': '关闭提示',
    };
    const en = {
      'notify.title': 'DeepSeek Harness',
      'notify.body': 'The turn has finished.',
      'notify.body.failure': 'The turn failed.',
      'notice.denied': 'Desktop notifications are blocked by the browser. Allow them in the system or site notification settings, then restart DSH.',
      'notice.dismiss': 'Dismiss',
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

    function permissionState() {
      try {
        if (typeof Notification === 'undefined') return 'unavailable';
        return Notification.permission || 'default';
      } catch {
        return 'unavailable';
      }
    }

    function createPermissionStore() {
      let snapshot = permissionState();
      const listeners = new Set();
      return {
        subscribe(listener) {
          listeners.add(listener);
          return () => listeners.delete(listener);
        },
        getSnapshot() { return snapshot; },
        refresh() {
          const next = permissionState();
          if (next === snapshot) return;
          snapshot = next;
          for (const listener of [...listeners]) listener();
        },
      };
    }

    function createNotice(translate, store) {
      return function TurnChimeNotice() {
        const permission = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
        const [dismissed, setDismissed] = useState(false);
        if (permission !== 'denied' || dismissed) return null;
        return h('div', {
          role: 'status',
          'aria-live': 'polite',
          style: {
            position: 'fixed', right: '16px', bottom: '16px', maxWidth: '420px', padding: '10px 12px',
            display: 'flex', alignItems: 'center', gap: '10px', borderRadius: '8px',
            border: '1px solid var(--dsw-alias-border-l1, rgba(255,255,255,.16))',
            background: 'var(--dsw-alias-bg-layer-2, var(--dsw-alias-bg-layer-1, #25262a))',
            color: 'var(--dsw-alias-label-primary, #e6e6e6)',
            fontSize: '12px', lineHeight: '1.5',
          },
        }, [
          h('span', { key: 'text' }, translate('notice.denied')),
          h('button', {
            key: 'dismiss',
            type: 'button',
            onClick: () => setDismissed(true),
            style: {
              border: '0', borderRadius: '6px', padding: '4px 8px', cursor: 'pointer', fontFamily: 'inherit',
              background: 'var(--dsw-alias-bg-layer-1, rgba(255,255,255,.08))',
              color: 'var(--dsw-alias-label-primary, #e6e6e6)', whiteSpace: 'nowrap',
            },
          }, translate('notice.dismiss')),
        ]);
      };
    }

    /** Ask once, from a user gesture, so the browser accepts the prompt. */
    function requestPermission() {
      try {
        if (typeof Notification === 'undefined') return;
        if (Notification.permission !== 'default') return;
        const pending = Notification.requestPermission();
        if (pending && typeof pending.catch === 'function') pending.catch(() => {});
        return pending;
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
      inject: ['slots', 'locale', 'remote'],
      apply(ctx) {
        const translate = ctx.locale.bind('turn-chime');
        ctx.effect(() => ctx.locale.register('turn-chime', { zh, en }), 'turn-chime: dictionaries');
        const permissionStore = createPermissionStore();
        const Notice = createNotice(translate, permissionStore);
        ctx.effect(() => ctx.slots.inject('shell.overlay', () => ctx.slots.register({
          name: 'shell.overlay',
          id: 'turn-chime.notice',
        }, Notice)), 'turn-chime: permission notice');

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
            Promise.resolve(requestPermission()).then(
              () => permissionStore.refresh(),
              () => permissionStore.refresh(),
            );
            permissionStore.refresh();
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
            for (const turn of payload.turns) {
              if (!turn || typeof turn !== 'object') continue;
              if (sessionId && turn.sessionId !== sessionId) continue;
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
            // A record for an older turn can already exist for this session.
            // It proves nothing about the newly signalled turn, so retry while
            // no unseen durable record has arrived for this session.
            if (!matched && attempt < MAX_PULL_RETRIES) {
              later(() => { void pullTurns(sessionId, attempt + 1); }, PULL_RETRY_MS);
            }
          } catch {
            /* A failed pull is retried by the next status signal. */
          }
        };

        ctx.effect(() => {
          // Activity marks durable log writes and is forwarded to the browser.
          // Debounce per Session so streaming updates do not cause many pulls;
          // completion is still decided only by a durable turn/end record.
          const activityTimers = new Map()
          const stop = ctx.remote.$on('api-session/activity', sessionId => {
            const previous = activityTimers.get(sessionId)
            if (previous !== undefined) {
              clearTimeout(previous)
              timers.delete(previous)
            }
            const timer = setTimeout(() => {
              timers.delete(timer)
              activityTimers.delete(sessionId)
              void pullTurns(sessionId, 0)
            }, ACTIVITY_DEBOUNCE_MS)
            timers.add(timer)
            activityTimers.set(sessionId, timer)
          })
          return () => {
            stop()
            activityTimers.clear()
            for (const timer of timers) clearTimeout(timer)
            timers.clear()
          }
        }, 'turn-chime: completion signal')
      },
    };
  },
});
