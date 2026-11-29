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
      'error.SVG_TOO_LARGE': 'SVG 超过大小上限，请拆分成多张图。',
      'error.PATH_OUTSIDE_WORKSPACE': '路径超出工作区，或不是工作区内的相对路径。',
      'error.SVG_REJECTED': 'SVG 净化后为空，或含有不允许的元素/属性。',
      'error.SVG_NOT_FOUND': '找不到 SVG 文件，或读取失败。',
      'error.ARGS_CONFLICT': '请在 svg 与 path 中只给一个，且不要给空值。',
      'error.SVG_ARCHIVE_FAILED': '归档 SVG 失败，请检查工作区是否可写。',
      'error.unknown': '图渲染失败',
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
      'error.SVG_TOO_LARGE': 'The SVG exceeds the size limit. Split it into smaller figures.',
      'error.PATH_OUTSIDE_WORKSPACE': 'The path is absolute or escapes the workspace.',
      'error.SVG_REJECTED': 'The SVG was empty or contained disallowed elements/attributes after sanitizing.',
      'error.SVG_NOT_FOUND': 'The SVG file was not found or could not be read.',
      'error.ARGS_CONFLICT': 'Provide exactly one of svg and path, with a non-empty value.',
      'error.SVG_ARCHIVE_FAILED': 'Archiving the SVG failed. Check that the workspace is writable.',
      'error.unknown': 'The figure could not be rendered',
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

    /** Recover markup echoed by older builds (kept for session-log replay). */
    function echoedSource(block) {
      const text = resultText(block);
      const start = text.indexOf('<svg');
      if (start === -1) return '';
      const end = text.lastIndexOf('</svg>');
      return end === -1 ? text.slice(start) : text.slice(start, end + 6);
    }

    /**
     * Stable failure code from the persisted error field, with a fallback to
     * the `[CODE]` prefix the Host includes in its message. The prefix is
     * portable: a profile-local plugin cannot import DSH's HarnessError class.
     */
    function errorCode(block) {
      if (!block || typeof block !== 'object') return '';
      const error = block.error;
      if (error && typeof error === 'object' && typeof error.code === 'string'
          && /^[A-Z][A-Z0-9_]*$/.test(error.code)) return error.code;
      const match = /^\s*\[([A-Z][A-Z0-9_]*)\]/.exec(resultText(block));
      return match === null ? '' : match[1];
    }

    /** Bounded card facts carried on tool/result.meta by presentationMeta. */
    function resultMeta(block) {
      if (!block || typeof block !== 'object' || block.meta === null
          || typeof block.meta !== 'object') return {};
      return block.meta;
    }

    /**
     * Whitelist parser. A detached XML document cannot run scripts or load
     * subresources; every element and attribute outside these lists is dropped,
     * and CSS is reduced to fragment-only url() references.
     */
    const ALLOWED_TAGS = new Set([
      'svg', 'g', 'defs', 'title', 'desc',
      'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon', 'path',
      'text', 'tspan', 'textpath',
      'lineargradient', 'radialgradient', 'stop', 'clippath', 'mask',
      'pattern', 'marker',
      // Mirror of shared/svg.js: inert inside a data-URI <img>, needed by real figures.
      'use', 'symbol', 'a', 'style',
    ]);
    const ALLOWED_ATTRS = new Set([
      'xmlns', 'xmlns:xlink', 'version', 'id', 'class', 'style', 'transform',
      'viewbox', 'preserveaspectratio', 'width', 'height', 'x', 'y',
      'x1', 'y1', 'x2', 'y2', 'cx', 'cy', 'r', 'rx', 'ry', 'd', 'points',
      'fill', 'fill-opacity', 'fill-rule', 'stroke', 'stroke-width',
      'stroke-opacity', 'stroke-linecap', 'stroke-linejoin',
      'stroke-dasharray', 'stroke-dashoffset', 'stroke-miterlimit', 'opacity',
      'color', 'display', 'visibility', 'overflow',
      'font-family', 'font-size', 'font-style', 'font-weight', 'font-stretch',
      'text-anchor', 'dominant-baseline', 'baseline-shift', 'letter-spacing',
      'word-spacing', 'text-decoration', 'direction', 'unicode-bidi', 'xml:space',
      'clip-path', 'mask', 'gradientunits', 'gradienttransform', 'spreadmethod',
      'offset', 'stop-color', 'stop-opacity', 'clippathunits', 'maskunits',
      'maskcontentunits', 'patternunits', 'patterncontentunits', 'patterntransform',
      'markerunits', 'markerwidth', 'markerheight', 'refx', 'refy', 'orient',
      'startoffset', 'method', 'spacing',
      // `type` is used by <style> and <a>; scripts stay outside ALLOWED_TAGS.
      'type',
    ]);
    const FRAGMENT = /^#[A-Za-z_][\w.:-]*$/;
    const ACTIVE_CSS = /@import|url\s*\(|javascript\s*:|data\s*:|expression\s*\(/i;

    /** Keep fragment-only url(...) references, drop every other target. */
    function stripUrls(value) {
      let out = '';
      let cursor = 0;
      while (cursor < value.length) {
        const marker = /url\s*\(/gi;
        marker.lastIndex = cursor;
        const found = marker.exec(value);
        if (found === null) {
          out += value.slice(cursor);
          break;
        }
        out += value.slice(cursor, found.index);
        let depth = 1;
        let end = marker.lastIndex;
        while (end < value.length && depth > 0) {
          if (value[end] === '(') depth += 1;
          else if (value[end] === ')') depth -= 1;
          end += 1;
        }
        const inner = value.slice(marker.lastIndex, end - 1).trim().replace(/^['"]|['"]$/g, '');
        if (FRAGMENT.test(inner)) out += `url(${inner})`;
        cursor = end;
      }
      return out;
    }

    /** Remove active CSS: imports, expressions, javascript/data targets. */
    function safeValue(value) {
      let out = stripUrls(String(value));
      out = out.replace(/@import[^;]*(?:;|$)/gi, '');
      out = out.replace(/expression\s*\([^)]*\)/gi, '');
      out = out.replace(/javascript\s*:/gi, '');
      out = out.replace(/data\s*:/gi, '');
      return out.trim();
    }

    function cleanAttributes(node) {
      const drop = [];
      for (const attr of Array.from(node.attributes)) {
        const name = attr.name.toLowerCase();
        const value = attr.value;
        if (name.indexOf('on') === 0) {
          drop.push(attr.name);
        } else if (name === 'href' || name === 'xlink:href') {
          if (!FRAGMENT.test(value.trim())) drop.push(attr.name);
        } else if (!ALLOWED_ATTRS.has(name)) {
          drop.push(attr.name);
        } else if (ACTIVE_CSS.test(value)) {
          const next = safeValue(value);
          if (next === '') drop.push(attr.name);
          else node.setAttribute(attr.name, next);
        }
      }
      for (const name of drop) node.removeAttribute(name);
    }

    function sanitize(markup) {
      if (typeof DOMParser === 'undefined' || typeof XMLSerializer === 'undefined') return '';
      let parsed;
      try {
        parsed = new DOMParser().parseFromString(String(markup), 'image/svg+xml');
      } catch {
        return '';
      }
      if (parsed.getElementsByTagName('parsererror').length > 0) return '';
      const root = parsed.documentElement;
      if (!root || root.localName.toLowerCase() === 'parsererror') return '';
      if (root.localName.toLowerCase() !== 'svg') return '';

      const prune = (node) => {
        cleanAttributes(node);
        for (const child of Array.from(node.children)) {
          if (!ALLOWED_TAGS.has(child.localName.toLowerCase())) {
            node.removeChild(child);
            continue;
          }
          prune(child);
        }
      };
      prune(root);
      // <style> text is inert as markup, but its CSS still needs active-content
      // filtering. Keep the same rule as shared/svg.js.
      for (const style of Array.from(root.querySelectorAll('style'))) {
        style.textContent = safeValue(style.textContent);
      }
      try {
        return new XMLSerializer().serializeToString(root);
      } catch {
        return '';
      }
    }

    /** Inline data URI so the browser renders the markup as an image. */
    function dataUri(markup) {
      return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(markup);
    }

    const MODE_INDEX = STORAGE_PREFIX + 'index';
    const MODE_LIMIT = 50;

    function readMode(callId) {
      try {
        const stored = window.localStorage.getItem(STORAGE_PREFIX + callId);
        return stored === 'source' ? 'source' : 'image';
      } catch {
        return 'image';
      }
    }

    /** All mode keys currently in storage, including ones from an older build. */
    function modeIds() {
      const ids = [];
      try {
        for (let index = 0; index < window.localStorage.length; index += 1) {
          const key = window.localStorage.key(index);
          if (key && key.indexOf(STORAGE_PREFIX) === 0 && key !== MODE_INDEX) {
            ids.push(key.slice(STORAGE_PREFIX.length));
          }
        }
      } catch {
        // Storage may be blocked; the in-memory index still limits new writes.
      }
      return ids;
    }

    /** Store one mode and keep only the 50 most recently chosen call ids. */
    function writeMode(callId, mode) {
      if (typeof callId !== 'string' || callId === '') return;
      try {
        window.localStorage.setItem(STORAGE_PREFIX + callId, mode);
        let known = [];
        try {
          const raw = window.localStorage.getItem(MODE_INDEX);
          const parsed = raw === null ? [] : JSON.parse(raw);
          if (Array.isArray(parsed)) known = parsed.filter(id => typeof id === 'string');
        } catch {
          known = [];
        }
        const ordered = [];
        for (const id of known.concat(modeIds(), [callId])) {
          if (id !== '' && ordered.indexOf(id) === -1) ordered.push(id);
        }
        const keep = ordered.slice(-MODE_LIMIT);
        const drop = ordered.slice(0, Math.max(0, ordered.length - MODE_LIMIT));
        for (const id of drop) {
          try {
            window.localStorage.removeItem(STORAGE_PREFIX + id);
          } catch {
            // Best effort.
          }
        }
        window.localStorage.setItem(MODE_INDEX, JSON.stringify(keep));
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
      const meta = React.useMemo(() => (isResult ? resultMeta(block) : {}), [isResult, block]);
      const source = React.useMemo(() => {
        if (inlineSource !== '') return inlineSource;
        if (!isResult) return '';
        // New builds carry a bounded source on tool/result.meta; the echoed
        // text is only a fallback for sessions recorded by older builds.
        if (typeof meta.source === 'string' && meta.source.indexOf('<svg') !== -1) return meta.source;
        return echoedSource(block);
      }, [inlineSource, isResult, block, meta]);
      const archived = typeof meta.archived === 'string' ? meta.archived : '';
      const clean = React.useMemo(() => (source === '' ? '' : sanitize(source)), [source]);
      const title = typeof args.title === 'string' && args.title.trim() !== ''
        ? args.title.trim()
        : translate('card.title');

      const [mode, setMode] = React.useState(() => readMode(callId));
      const [copied, setCopied] = React.useState(false);
      const [downloadUrl, setDownloadUrl] = React.useState('');
      const downloadRef = React.useRef(null);

      const chooseMode = (next) => {
        setMode(next);
        writeMode(callId, next);
      };

      React.useEffect(() => {
        if (!copied) return undefined;
        const timer = window.setTimeout(() => setCopied(false), 1600);
        return () => window.clearTimeout(timer);
      }, [copied]);

      React.useEffect(() => {
        if (downloadUrl === '') return undefined;
        const link = downloadRef.current;
        if (link !== null) link.click();
        const timer = window.setTimeout(() => setDownloadUrl(''), 1000);
        return () => {
          window.clearTimeout(timer);
          if (typeof URL.revokeObjectURL === 'function') URL.revokeObjectURL(downloadUrl);
        };
      }, [downloadUrl]);

      const onCopy = () => {
        if (clean === '') return;
        const clipboard = typeof navigator === 'object' && navigator !== null ? navigator.clipboard : undefined;
        if (clipboard && typeof clipboard.writeText === 'function') {
          clipboard.writeText(clean).then(() => setCopied(true), () => setCopied(false));
        }
      };

      const onDownload = () => {
        if (clean === '' || typeof URL.createObjectURL !== 'function') return;
        const blob = new Blob([clean], { type: 'image/svg+xml;charset=utf-8' });
        setDownloadUrl(URL.createObjectURL(blob));
      };

      const failed = isResult && block !== undefined && block !== null && block.isError === true;

      if (!isResult) {
        return h(React.Fragment, null,
          h('style', { dangerouslySetInnerHTML: { __html: CSS } }),
          h('div', { className: 'sf-row' }, h('span', null, translate('card.running'))),
        );
      }

      if (failed || clean === '') {
        const code = failed ? errorCode(block) : '';
        const KNOWN_CODES = ['SVG_TOO_LARGE', 'PATH_OUTSIDE_WORKSPACE', 'SVG_REJECTED',
          'SVG_NOT_FOUND', 'ARGS_CONFLICT', 'SVG_ARCHIVE_FAILED'];
        const note = failed
          ? translate(KNOWN_CODES.includes(code) ? `error.${code}` : 'error.unknown')
          : translate('card.empty');
        const fileOnly = !failed && source === ''
          && ((typeof args.path === 'string' && args.path.trim() !== '') || archived !== '');
        const target = archived !== '' ? archived : (typeof args.path === 'string' ? args.path : '');
        return h(React.Fragment, null,
          h('style', { dangerouslySetInnerHTML: { __html: CSS } }),
          h('div', { className: 'sf-card' },
            h('div', { className: 'sf-head' }, h('span', { className: 'sf-title' }, title)),
            h('div', { className: 'sf-note', 'data-kind': failed ? 'error' : undefined },
              fileOnly ? `${translate('card.fileOnly')}：${target}` : note),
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
            : h('pre', { className: 'sf-source' }, clean),
          downloadUrl !== ''
            ? h('a', {
                key: 'download',
                ref: downloadRef,
                href: downloadUrl,
                download: 'figure.svg',
                style: { display: 'none' },
              })
            : null,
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