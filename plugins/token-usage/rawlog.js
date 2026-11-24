/**
 * Raw reader for historical Session logs.
 *
 * The persistence seam refuses generations it would have to migrate (`formatStatus`
 * `migration-required`), so those logs never reach the fold through
 * `sessionPersistence`. This module decodes them directly: a DSH JSONL log is a
 * concatenation of independently decodable Zstandard frames (one header frame,
 * then one frame per durable append batch), or plain newline-delimited text when
 * the root was configured with `compression: 'none'`.
 *
 * Frame scanning follows the same structural rules the persistence backend uses:
 * magic, frame header descriptor, block header triples, optional checksum. A torn
 * final frame contributes only its complete decoded text.
 */
import { readFile } from 'node:fs/promises'
import { zstdDecompressSync } from 'node:zlib'

const ZSTD_MAGIC = 4247762216

function scanFrames(buffer) {
  const frames = []
  let offset = 0
  while (offset < buffer.length) {
    const start = offset
    if (buffer.length - offset < 4) break
    if (buffer.readUInt32LE(offset) !== ZSTD_MAGIC) break
    offset += 4
    if (offset === buffer.length) break
    const descriptor = buffer.readUInt8(offset)
    offset += 1
    if ((descriptor & 24) !== 0) break
    const contentSizeFlag = descriptor >>> 6
    const singleSegment = (descriptor & 32) !== 0
    const checksum = (descriptor & 4) !== 0
    const dictionaryFlag = descriptor & 3
    const dictionaryBytes = dictionaryFlag === 3 ? 4 : dictionaryFlag
    const contentSizeBytes = contentSizeFlag === 0 ? (singleSegment ? 1 : 0) : 1 << contentSizeFlag
    offset += (singleSegment ? 0 : 1) + dictionaryBytes + contentSizeBytes
    let complete = true
    for (;;) {
      if (buffer.length - offset < 3) { complete = false; break }
      const blockHeader = buffer.readUIntLE(offset, 3)
      offset += 3
      const lastBlock = (blockHeader & 1) !== 0
      const blockType = (blockHeader >>> 1) & 3
      const blockSize = blockHeader >>> 3
      if (blockType === 3) { complete = false; break }
      const payloadBytes = blockType === 1 ? 1 : blockSize
      if (buffer.length - offset < payloadBytes) { complete = false; break }
      offset += payloadBytes
      if (lastBlock) break
    }
    if (!complete) break
    if (checksum) {
      if (buffer.length - offset < 4) break
      offset += 4
    }
    frames.push({ start, end: offset })
  }
  return frames
}

function pushLines(text, events) {
  for (const line of text.split('\n')) {
    if (!line.trim()) continue
    try {
      events.push(JSON.parse(line))
    } catch {
      // A torn final line is dropped, exactly like the persistence backend.
    }
  }
}

/**
 * Decode one stored Session log.
 * @param file - absolute path of `session[.vN].jsonl[.zstd]`.
 * @returns parsed events in commit order.
 */
export async function readRawLog(file) {
  const bytes = await readFile(file)
  const events = []
  if (file.endsWith('.zstd')) {
    for (const frame of scanFrames(bytes)) {
      let text
      try {
        text = zstdDecompressSync(bytes.subarray(frame.start, frame.end)).toString('utf8')
      } catch {
        continue
      }
      pushLines(text, events)
    }
  } else {
    pushLines(bytes.toString('utf8'), events)
  }
  return events
}

/**
 * Last inherited-prefix marker in a log, as an inclusive event seq.
 *
 * A seeded log copies its parent's events first; `session/end-seed` closes that
 * prefix. Usage before the marker is already counted in the parent Session.
 * @param events - decoded events of one log.
 * @returns the last `session/end-seed` seq, or -1 when the log has none.
 */
export function inheritedCutOf(events) {
  let cut = -1
  for (const event of events) {
    if (event && event.type === 'session/end-seed') {
      const seq = Number(event.seq)
      if (Number.isFinite(seq) && seq > cut) cut = seq
    }
  }
  return cut
}
