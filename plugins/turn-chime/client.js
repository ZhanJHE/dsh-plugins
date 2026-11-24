window.__ModuleLoader__.load({
  id: '@local/turn-chime',
  factory(require) {
    const React = require('react');

    const zh = {
      'notify.title': 'DeepSeek Harness',
      'notify.body': '这一轮跑完了',
    };
    const en = {
      'notify.title': 'DeepSeek Harness',
      'notify.body': 'The turn has finished.',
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

    /** Two short sine tones, quiet enough to run beside other audio. */
    function playChime(audioRef) {
      const context = unlockAudio(audioRef);
      if (context === null) return;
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
        } catch {
          /* A dead context only costs one chime. */
        }
      };
      if (context.state === 'suspended') context.resume().then(play, () => {});
      else play();
    }

    /** Show a system notification when the page already holds that permission. */
    function showNotification(translate) {
      try {
        if (typeof Notification === 'undefined') return;
        if (Notification.permission !== 'granted') return;
        const notice = new Notification(translate('notify.title'), {
          body: translate('notify.body'),
          tag: 'turn-chime',
          silent: true,
        });
        notice.onclick = () => {
          try {
            window.focus();
            notice.close();
          } catch {
            /* Focus is best effort. */
          }
        };
      } catch {
        /* Notification is optional. */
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

    /** Read the Session's running flag through the slot's selector hook. */
    function readRunning(props) {
      const value = typeof props.useSession === 'function'
        ? props.useSession((snapshot) => (snapshot && typeof snapshot === 'object' ? snapshot.running : snapshot))
        : undefined;
      if (typeof value === 'boolean') return value;
      if (value && typeof value === 'object' && typeof value.running === 'boolean') return value.running;
      return undefined;
    }

    /** Renderless seat: it exists only to observe the running -> idle edge. */
    function TurnChime(props) {
      const running = readRunning(props);
      const previous = React.useRef(undefined);
      React.useEffect(() => {
        const before = previous.current;
        previous.current = running;
        if (before !== true || running !== false) return;
        if (!isAway()) return;
        playChime(props.audioRef);
        showNotification(props.translate);
      }, [running, props.translate]);
      return null;
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        const translate = ctx.locale.bind('turn-chime');
        ctx.effect(() => ctx.locale.register('turn-chime', { zh, en }), 'turn-chime: dictionaries');
        let audioRef = null;
        ctx.effect(() => {
          const state = { current: null, disposed: false };
          audioRef = state;
          const unlock = () => {
            unlockAudio(state);
            requestPermission();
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
        ctx.slots.inject('conversation.composer.dock', () => ctx.slots.register({
          name: 'conversation.composer.dock',
          id: 'turn-chime',
          order: 90,
          inject: () => ({ translate, audioRef }),
        }, TurnChime));
      },
    };
  },
});
