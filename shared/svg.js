/**
 * Host-side SVG whitelist sanitizer.
 *
 * The Client half sanitizes the same markup with DOMParser before rendering.
 * The Host has no DOM, so this module reproduces that whitelist with a small
 * quote-aware scanner: unknown elements are removed with their subtree, unknown
 * attributes are dropped, and CSS is reduced to fragment-only url() targets.
 * Nothing is imported from client.js — this is plain Node code.
 */

/** Elements kept, mirroring the Client's ALLOWED_TAGS. */
const ALLOWED_TAGS = new Set([
  'svg', 'g', 'defs', 'title', 'desc',
  'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon', 'path',
  'text', 'tspan', 'textpath',
  'lineargradient', 'radialgradient', 'stop', 'clippath', 'mask',
  'pattern', 'marker',
  // Inert inside a <img> data URI; needed by real-world generated figures.
  'use', 'symbol', 'a', 'style',
])

/** Attributes kept, mirroring the Client's ALLOWED_ATTRS. */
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
])

const FRAGMENT = /^#[A-Za-z_][\w.:-]*$/
const ACTIVE_CSS = /@import|url\s*\(|javascript\s*:|data\s*:|expression\s*\(/i
const NAMED_ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }

/** Decode XML entities before pattern checks, so `java&#115;cript:` cannot slip through. */
function decodeEntities(value) {
  return String(value).replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, entity) => {
    if (entity[0] === '#') {
      const hex = entity[1] === 'x' || entity[1] === 'X'
      const code = hex ? Number.parseInt(entity.slice(2), 16) : Number.parseInt(entity.slice(1), 10)
      if (!Number.isInteger(code) || code < 1 || code > 0x10ffff) return whole
      try {
        return String.fromCodePoint(code)
      } catch {
        return whole
      }
    }
    const name = entity.toLowerCase()
    return Object.prototype.hasOwnProperty.call(NAMED_ENTITIES, name) ? NAMED_ENTITIES[name] : whole
  })
}

/** Re-escape a decoded attribute value for serialization. */
function escapeAttribute(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

/** XML entities that can survive a DOCTYPE-less SVG document. */
const XML_ENTITY = /&(?:amp|lt|gt|quot|apos|#[0-9]+|#[xX][0-9a-fA-F]+);/g

/**
 * Escape bare ampersands and `>` in a text node while preserving real XML
 * entities. The Client parses the result as XML; an unescaped `&` makes it
 * report `parsererror` and drop the whole figure.
 */
function escapeText(value) {
  let out = ''
  let last = 0
  for (const match of String(value).matchAll(XML_ENTITY)) {
    out += escapeBare(String(value).slice(last, match.index)) + match[0]
    last = match.index + match[0].length
  }
  return out + escapeBare(String(value).slice(last))
}

function escapeBare(part) {
  return part.replace(/&/g, '&amp;').replace(/>/g, '&gt;')
}

/** Keep fragment-only url(...) references, drop every other target. */
function stripUrls(value) {
  let out = ''
  let cursor = 0
  while (cursor < value.length) {
    const marker = /url\s*\(/gi
    marker.lastIndex = cursor
    const found = marker.exec(value)
    if (found === null) {
      out += value.slice(cursor)
      break
    }
    out += value.slice(cursor, found.index)
    let depth = 1
    let end = marker.lastIndex
    while (end < value.length && depth > 0) {
      if (value[end] === '(') depth += 1
      else if (value[end] === ')') depth -= 1
      end += 1
    }
    const inner = value.slice(marker.lastIndex, end - 1).trim().replace(/^['"]|['"]$/g, '')
    if (FRAGMENT.test(inner)) out += `url(${inner})`
    cursor = end
  }
  return out
}

/** Remove active CSS: imports, expressions, javascript/data targets. */
function safeValue(value) {
  let out = stripUrls(String(value))
  out = out.replace(/@import[^;]*(?:;|$)/gi, '')
  out = out.replace(/expression\s*\([^)]*\)/gi, '')
  out = out.replace(/javascript\s*:/gi, '')
  out = out.replace(/data\s*:/gi, '')
  return out.trim()
}

/** Drop event handlers, external hrefs and unknown attributes; clean active CSS. */
function cleanAttributes(source) {
  let result = ''
  let cursor = 0
  while (cursor < source.length) {
    while (cursor < source.length && /\s/u.test(source[cursor])) cursor += 1
    if (cursor >= source.length || source[cursor] === '/') break
    const nameStart = cursor
    while (cursor < source.length && !/[\s=/>]/u.test(source[cursor])) cursor += 1
    const name = source.slice(nameStart, cursor).toLowerCase()
    if (name === '') {
      cursor += 1
      continue
    }
    while (cursor < source.length && /\s/u.test(source[cursor])) cursor += 1
    let value = ''
    if (source[cursor] === '=') {
      cursor += 1
      while (cursor < source.length && /\s/u.test(source[cursor])) cursor += 1
      const quote = source[cursor]
      if (quote === '"' || quote === "'") {
        cursor += 1
        const end = source.indexOf(quote, cursor)
        value = end === -1 ? source.slice(cursor) : source.slice(cursor, end)
        cursor = end === -1 ? source.length : end + 1
      } else {
        const valueStart = cursor
        while (cursor < source.length && !/[\s>]/u.test(source[cursor])) cursor += 1
        value = source.slice(valueStart, cursor)
      }
    }
    const decoded = decodeEntities(value)
    let cleaned = decoded
    let dropped = false
    if (name.startsWith('on')) {
      dropped = true
    } else if (name === 'href' || name === 'xlink:href') {
      if (!FRAGMENT.test(decoded.trim())) dropped = true
    } else if (!ALLOWED_ATTRS.has(name)) {
      dropped = true
    } else if (ACTIVE_CSS.test(decoded)) {
      cleaned = safeValue(decoded)
      if (cleaned === '') dropped = true
    }
    if (!dropped) result += ` ${name}="${escapeAttribute(cleaned)}"`
  }
  return result
}

/**
 * Sanitize one SVG document. Returns '' when the root is not `svg`, when a
 * disallowed element is left unclosed, or when the markup cannot be scanned.
 * Text nodes are XML-escaped; <style> text additionally loses active CSS.
 * @param {unknown} markup - raw SVG source.
 * @returns {string} sanitized markup, or '' if rejected.
 */
export function sanitizeSvg(markup) {
  if (typeof markup !== 'string' || markup === '') return ''
  const source = markup
  let out = ''
  let cursor = 0
  let rootSeen = false
  let styleDepth = 0
  /** Names of dropped elements whose subtree must still be skipped. */
  const suppressed = []
  const appendText = (text) => {
    if (suppressed.length !== 0) return
    out += styleDepth > 0 ? escapeText(safeValue(text)) : escapeText(text)
  }

  while (cursor < source.length) {
    const open = source.indexOf('<', cursor)
    if (open === -1) {
      appendText(source.slice(cursor))
      break
    }
    appendText(source.slice(cursor, open))

    if (source.startsWith('<!--', open)) {
      const end = source.indexOf('-->', open + 4)
      cursor = end === -1 ? source.length : end + 3
      continue
    }
    if (source.startsWith('<![CDATA[', open)) {
      const end = source.indexOf(']]>', open + 9)
      cursor = end === -1 ? source.length : end + 3
      continue
    }
    if (source.startsWith('<?', open)) {
      const end = source.indexOf('?>', open + 2)
      cursor = end === -1 ? source.length : end + 2
      continue
    }
    if (source.startsWith('<!', open)) {
      // DOCTYPE and other declarations: entities and external subsets never
      // survive the sanitizer, so the whole declaration is dropped.
      const end = source.indexOf('>', open + 2)
      cursor = end === -1 ? source.length : end + 1
      continue
    }

    let pos = open + 1
    let closing = false
    if (source[pos] === '/') {
      closing = true
      pos += 1
    }
    const nameStart = pos
    while (pos < source.length && /[\w.:-]/u.test(source[pos])) pos += 1
    const name = source.slice(nameStart, pos).toLowerCase()
    if (name === '') {
      if (suppressed.length === 0) out += '&lt;'
      cursor = open + 1
      continue
    }

    // Scan to the tag's closing '>', ignoring '>' inside quoted attribute values.
    let quote = null
    let attrEnd = pos
    while (attrEnd < source.length) {
      const char = source[attrEnd]
      if (quote !== null) {
        if (char === quote) quote = null
      } else if (char === '"' || char === "'") {
        quote = char
      } else if (char === '>') {
        break
      }
      attrEnd += 1
    }
    if (attrEnd >= source.length) return ''
    const attrText = source.slice(pos, attrEnd)
    cursor = attrEnd + 1
    const selfClosing = /\/\s*$/u.test(attrText)

    const allowed = ALLOWED_TAGS.has(name)
    if (suppressed.length > 0) {
      if (allowed) continue
      if (closing) {
        const index = suppressed.lastIndexOf(name)
        if (index !== -1) suppressed.splice(index, 1)
      } else if (!selfClosing) {
        suppressed.push(name)
      }
      continue
    }
    if (!allowed) {
      if (!closing && !selfClosing) suppressed.push(name)
      continue
    }
    if (closing) {
      if (name === 'style' && styleDepth > 0) styleDepth -= 1
      out += `</${name}>`
      continue
    }
    if (!rootSeen) {
      if (name !== 'svg') return ''
      rootSeen = true
    }
    const attrs = selfClosing ? attrText.replace(/\/\s*$/u, '') : attrText
    if (name === 'style' && !selfClosing) styleDepth += 1
    out += `<${name}${cleanAttributes(attrs)}${selfClosing ? '/>' : '>'}`
  }

  if (!rootSeen || suppressed.length > 0) return ''
  return out
}
