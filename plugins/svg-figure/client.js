window.__ModuleLoader__.load({
  id: '@local/dsh-svg-figure',
  factory(require) {
    const React = require('react');
    const h = React.createElement;

    const SLOT = 'tool.call.toolview';
    const KEY = 'svg_figure';
    const STORAGE_PREFIX = 'dsh-svg-figure:mode:';

    const zh = {
      'card.title': '图',
      'card.running': '正在生成图…',
      'card.modeImage': '图形',
      'card.modeSource': '源码',
      'card.copy': '复制源码',
      'card.copied': '已复制',
      'card.download': '下载 SVG',
      'card.empty': '这次调用没有可渲染的 SVG。',
      'card.failed': '图渲染失败',
      'card.fileOnly': '文件过大，未内联渲染',
    };

    const en = {
      'card.title': 'Figure',
      'card.running': 'Drawing the figure…',
      'card.modeImage': 'Picture',
      'card.modeSource': 'Source',
      'card.copy': 'Copy source',
      'card.copied': 'Copied',
      'card.download': 'Download SVG',
      'card.empty': 'This call carried no renderable SVG.',
      'card.failed': 'The figure could not be rendered',
      'card.fileOnly': 'File too large to inline',
    };

    const CSS = [
      '.sf-card{border:1px solid var(--dsw-alias-border-l1);border-radius:var(--dsw-radius-lg,10px);',
      'background:var(--dsw-alias-bg-layer-1);padding:8px 10px 10px;max-width:min(100%,760px);',
      'display:flex;flex-direction:column;gap:8px;box-sizing:border-box}',
      '.sf-head{display:flex;align-items:center;gap:8px;min-height:22px}',
      '.sf-title{font-size:12px;line-height:18px;font-weight:600;color:var(--dsw-alias-label-primary);',
      'overflow:hidden;text-overflow:ellipsis;white-space:nowrap;flex:1 1 auto;min-width:0}',
      '.sf-spacer{flex:1 1 auto}',
      '.sf-group{display:inline-flex;align-items:center;gap:2px;padding:2px;border-radius:var(--dsw-radius-md,6px);',
      'background:var(--dsw-alias-bg-layer-2);flex:none}',
      '.sf-tab{border:0;background:transparent;color:var(--dsw-alias-label-secondary);cursor:pointer;',
      'font:inherit;font-size:12px;line-height:18px;padding:1px 8px;border-radius:calc(var(--dsw-radius-md,6px) - 2px)}',
      '.sf-tab[data-active="true"]{background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);font-weight:600}',
      '.sf-tab:hover{color:var(--dsw-alias-label-primary)}',
      '.sf-action{border:0;background:transparent;color:var(--dsw-alias-label-secondary);cursor:pointer;',
      'font:inherit;font-size:12px;line-height:18px;padding:1px 6px;border-radius:var(--dsw-radius-md,6px);white-space:nowrap}',
      '.sf-action:hover{background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary)}',
      '.sf-tab:focus-visible,.sf-action:focus-visible{outline:var(--dsw-focus-ring-width,2px) solid ',
      'var(--dsw-focus-ring-color,var(--dsw-alias-brand-primary));outline-offset:1px}',
      '.sf-canvas{border-radius:var(--dsw-radius-md,6px);background:var(--dsw-alias-bg-layer-2);',
      'padding:10px;display:grid;place-items:center;overflow:auto;max-height:360px}',
      '.sf-image{display:block;max-width:100%;max-height:340px;height:auto;width:auto}',
      '.sf-source{margin:0;padding:10px;border-radius:var(--dsw-radius-md,6px);background:var(--dsw-alias-bg-layer-2);',
      'color:var(--dsw-alias-label-primary);font:12px/1.55 ui-monospace,SFMono-Regular,Consolas,monospace;',
      'overflow:auto;max-height:360px;white-space:pre;tab-size:2}',
      '.sf-note{font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary)}',
      '.sf-note[data-kind="error"]{color:var(--dsw-alias-state-error-primary)}',
      '.sf-row{display:flex;align-items:center;gap:8px;font-size:12px;line-height:18px;',
      'color:var(--dsw-alias-label-secondary);padding:2px 0}',
    ].join('');

    /** Parse the logged argument JSON, tolerating an unfinished stream. */
    function parseArgs(raw) {
      if (typeof raw !== 'string' || raw.trim() === '') return {};
      try {
        const parsed = JSON.parse(raw);
        return parsed !== null && typeof parsed === 'object' ? parsed : {};
      } catch {
        return {};
      }
    }

    /** Flatten a settled result's text blocks. */
    function resultText(block) {
      if (block === undefined || block === null || !Array.isArray(block.content)) return '';
      const parts = [];
      for (const part of block.content) {
        if (part !== null && typeof part === 'object' && part.type === 'text' && typeof part.text === 'string') {
          parts.push(part.text);
        }
      }
      return parts.join('\n');
    }

    /** Recover markup echoed by path mode. */
    function echoedSource(block) {
      const text = resultText(block);
      const start = text.indexOf('<svg');
      if (start === -1) return '';
      const end = text.lastIndexOf('</svg>');
      return end === -1 ? text.slice(start) : text.slice(start, end + 6);
    }

    /**
     * Drop active content before the markup reaches an <img>: scripts, foreign
     * objects, inline event handlers, and off-document links.
     */
    function sanitize(markup) {
      let svg = String(markup);
      svg = svg.replace(/<script[\s\S]*?<\/script\s*>/gi, '');
      svg = svg.replace(/<foreignObject[\s\S]*?<\/foreignObject\s*>/gi, '');
      svg = svg.replace(/\son[a-z]+\s*=\s*"[^"]*"/gi, '');
      svg = svg.replace(/\son[a-z]+\s*=\s*'[^']*'/gi, '');
      svg = svg.replace(/\son[a-z]+\s*=\s*[^\s>]+/gi, '');
      svg = svg.replace(/\s(?:href|xlink:href)\s*=\s*"(?!\s*#)(?!\s*data:)[^"]*"/gi, '');
      svg = svg.replace(/\s(?:href|xlink:href)\s*=\s*'(?!\s*#)(?!\s*data:)[^']*'/gi, '');
      return svg;
    }

    /** Inline data URI so the browser renders the markup as an image. */
    function dataUri(markup) {
      return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(markup);
    }

    function readMode(callId) {
      try {
        const stored = window.localStorage.getItem(STORAGE_PREFIX + callId);
        return stored === 'source' ? 'source' : 'image';
      } catch {
        return 'image';
      }
    }

    function writeMode(callId, mode) {
      try {
        window.localStorage.setItem(STORAGE_PREFIX + callId, mode);
      } catch {
        // A blocked storage must not break the card.
      }
    }

    /** One figure card: picture or source, chosen by the reader. */
    function SvgFigureView(props) {
      const translate = typeof props.translate === 'function' ? props.translate : (key) => key;
      const block = props.block;
      const isResult = props.phase === 'result';
      const callId = typeof props.callId === 'string' ? props.callId : '';
      const rawArgs = isResult
        ? (block && block.call && typeof block.call.argsRaw === 'string' ? block.call.argsRaw : '')
        : (block && typeof block.argsRaw === 'string' ? block.argsRaw : '');

      const args = React.useMemo(() => parseArgs(rawArgs), [rawArgs]);
      const inlineSource = React.useMemo(() => {
        if (typeof args.svg !== 'string') return '';
        return args.svg.indexOf('<svg') === -1 ? '' : args.svg;
      }, [args.svg]);
      const source = React.useMemo(() => {
        if (inlineSource !== '') return inlineSource;
        return isResult ? echoedSource(block) : '';
      }, [inlineSource, isResult, block]);
      const clean = React.useMemo(() => (source === '' ? '' : sanitize(source)), [source]);
      const title = typeof args.title === 'string' && args.title.trim() !== ''
        ? args.title.trim()
        : translate('card.title');

      const [mode, setMode] = React.useState(() => readMode(callId));
      const [copied, setCopied] = React.useState(false);

      const chooseMode = (next) => {
        setMode(next);
        writeMode(callId, next);
      };

      React.useEffect(() => {
        if (!copied) return undefined;
        const timer = window.setTimeout(() => setCopied(false), 1600);
        return () => window.clearTimeout(timer);
      }, [copied]);

      const onCopy = () => {
        if (source === '') return;
        const clipboard = typeof navigator === 'object' && navigator !== null ? navigator.clipboard : undefined;
        if (clipboard && typeof clipboard.writeText === 'function') {
          clipboard.writeText(source).then(() => setCopied(true), () => setCopied(false));
        }
      };

      const onDownload = () => {
        if (clean === '') return;
        const blob = new Blob([source], { type: 'image/svg+xml;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = 'figure.svg';
        document.body.appendChild(link);
        link.click();
        link.remove();
        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      };

      const failed = isResult && block !== undefined && block !== null && block.isError === true;

      if (!isResult) {
        return h(React.Fragment, null,
          h('style', { dangerouslySetInnerHTML: { __html: CSS } }),
          h('div', { className: 'sf-row' }, h('span', null, translate('card.running'))),
        );
      }

      if (failed || clean === '') {
        const note = failed
          ? resultText(block) || translate('card.failed')
          : translate('card.empty');
        const fileOnly = !failed && source === '' && typeof args.path === 'string' && args.path.trim() !== '';
        return h(React.Fragment, null,
          h('style', { dangerouslySetInnerHTML: { __html: CSS } }),
          h('div', { className: 'sf-card' },
            h('div', { className: 'sf-head' }, h('span', { className: 'sf-title' }, title)),
            h('div', { className: 'sf-note', 'data-kind': failed ? 'error' : undefined },
              fileOnly ? `${translate('card.fileOnly')}：${args.path}` : note),
          ),
        );
      }

      return h(React.Fragment, null,
        h('style', { dangerouslySetInnerHTML: { __html: CSS } }),
        h('div', { className: 'sf-card' },
          h('div', { className: 'sf-head' },
            h('span', { className: 'sf-title', title }, title),
            h('span', { className: 'sf-spacer' }),
            h('span', { className: 'sf-group', role: 'group' },
              h('button', {
                type: 'button',
                className: 'sf-tab',
                'data-active': mode === 'image' ? 'true' : 'false',
                'aria-pressed': mode === 'image',
                onClick: () => chooseMode('image'),
              }, translate('card.modeImage')),
              h('button', {
                type: 'button',
                className: 'sf-tab',
                'data-active': mode === 'source' ? 'true' : 'false',
                'aria-pressed': mode === 'source',
                onClick: () => chooseMode('source'),
              }, translate('card.modeSource')),
            ),
            h('button', { type: 'button', className: 'sf-action', onClick: onCopy },
              copied ? translate('card.copied') : translate('card.copy')),
            h('button', { type: 'button', className: 'sf-action', onClick: onDownload },
              translate('card.download')),
          ),
          mode === 'image'
            ? h('div', { className: 'sf-canvas' },
                h('img', { className: 'sf-image', src: dataUri(clean), alt: title }))
            : h('pre', { className: 'sf-source' }, source),
        ),
      );
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        const translate = ctx.locale.bind('svg-figure');
        ctx.effect(() => ctx.locale.register('svg-figure', { zh, en }), 'svg-figure: dictionaries');
        ctx.slots.inject(SLOT, () => ctx.slots.register({
          name: SLOT,
          key: KEY,
          inject: () => ({ translate }),
        }, SvgFigureView));
      },
    };
  },
});