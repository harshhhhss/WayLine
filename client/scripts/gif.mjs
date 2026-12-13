/**
 * A minimal animated GIF89a encoder, in plain Node.
 *
 * WHY THIS EXISTS
 * The README wants a short animation of a trip being planned. Every
 * usual route to one - ffmpeg, ImageMagick, gifski, a published gif
 * library - is either absent from this machine or a new dependency.
 * GIF is a small, completely specified format, and a screen recording
 * of a user interface is the easiest thing in the world to quantize:
 * flat fills, few colours, large identical regions. So it is written
 * here rather than installed.
 *
 * WHAT IT DOES AND DOES NOT DO
 * Does: a shared global palette built by popularity across all frames,
 * nearest-colour mapping, LZW compression with correct code-width
 * growth and clear codes, the Netscape looping extension.
 * Does not: per-frame local palettes, dithering, interframe diffing or
 * transparency. Those buy quality on photographs; this is chrome and
 * text, where they buy very little for a lot of subtlety.
 *
 * Everything here follows the GIF89a specification directly:
 * https://www.w3.org/Graphics/GIF/spec-gif89a.txt
 */

/* ------------------------------------------------------------------ *
 * Byte buffer
 * ------------------------------------------------------------------ */

class Bytes {
  constructor() {
    this.parts = [];
  }
  byte(n) {
    this.parts.push(Buffer.from([n & 0xff]));
    return this;
  }
  short(n) {
    // GIF is little-endian throughout.
    this.parts.push(Buffer.from([n & 0xff, (n >> 8) & 0xff]));
    return this;
  }
  raw(buf) {
    this.parts.push(Buffer.isBuffer(buf) ? buf : Buffer.from(buf));
    return this;
  }
  ascii(text) {
    this.parts.push(Buffer.from(text, 'ascii'));
    return this;
  }
  done() {
    return Buffer.concat(this.parts);
  }
}

/* ------------------------------------------------------------------ *
 * Palette
 * ------------------------------------------------------------------ */

/**
 * Build one palette for every frame.
 *
 * Colours are first snapped to a 5-bit-per-channel grid, which collapses
 * the near-identical shades that antialiasing produces, then the 256
 * most common survivors become the palette. A shared palette matters:
 * a per-frame one makes the background shimmer between frames, which on
 * a screen recording is far more distracting than a slightly wrong
 * shade.
 *
 * @param {Array<{data: Buffer}>} frames RGBA pixel buffers
 */
export function buildPalette(frames) {
  const counts = new Map();

  for (const frame of frames) {
    const { data } = frame;
    // Every 4th pixel: a 640x400 frame is 256,000 pixels and the
    // ranking does not change, but the pass is four times faster.
    for (let i = 0; i < data.length; i += 16) {
      const key =
        ((data[i] >> 3) << 10) | ((data[i + 1] >> 3) << 5) | (data[i + 2] >> 3);
      counts.set(key, (counts.get(key) || 0) + 1);
    }
  }

  const ranked = [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 256)
    .map(([key]) => [
      ((key >> 10) & 31) << 3,
      ((key >> 5) & 31) << 3,
      (key & 31) << 3,
    ]);

  // A GIF colour table must be a power of two in length.
  while (ranked.length < 2) ranked.push([0, 0, 0]);
  return ranked;
}

/** Index every pixel of a frame to its nearest palette entry. */
function indexFrame(data, palette, cache) {
  const out = Buffer.allocUnsafe(data.length / 4);

  for (let p = 0, i = 0; i < data.length; i += 4, p += 1) {
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    const key = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);

    let best = cache.get(key);
    if (best === undefined) {
      let bestDistance = Infinity;
      for (let c = 0; c < palette.length; c += 1) {
        const dr = r - palette[c][0];
        const dg = g - palette[c][1];
        const db = b - palette[c][2];
        // Squared distance; the square root would not change the order.
        const distance = dr * dr + dg * dg + db * db;
        if (distance < bestDistance) {
          bestDistance = distance;
          best = c;
        }
      }
      cache.set(key, best);
    }

    out[p] = best;
  }

  return out;
}

/* ------------------------------------------------------------------ *
 * LZW
 * ------------------------------------------------------------------ */

/**
 * GIF's variable-code-width LZW.
 *
 * The three things that are easy to get wrong, all of which produce a
 * file that opens and then shows garbage:
 *   - the code width grows AFTER the dictionary reaches 2^width, not
 *     when the next code is emitted;
 *   - a clear code must be sent when the dictionary fills at 4096, and
 *     the width resets with it;
 *   - codes are packed least-significant-bit first.
 */
function lzw(indices, minCodeSize) {
  const clearCode = 1 << minCodeSize;
  const endCode = clearCode + 1;

  let codeSize = minCodeSize + 1;
  let nextCode = endCode + 1;
  let dictionary = new Map();

  const out = [];
  let bitBuffer = 0;
  let bitCount = 0;

  const emit = (code) => {
    bitBuffer |= code << bitCount;
    bitCount += codeSize;
    while (bitCount >= 8) {
      out.push(bitBuffer & 0xff);
      bitBuffer >>= 8;
      bitCount -= 8;
    }
  };

  const reset = () => {
    dictionary = new Map();
    codeSize = minCodeSize + 1;
    nextCode = endCode + 1;
  };

  emit(clearCode);

  let current = indices[0];

  for (let i = 1; i < indices.length; i += 1) {
    const next = indices[i];
    const key = current * 4096 + next;
    const found = dictionary.get(key);

    if (found !== undefined) {
      current = found;
      continue;
    }

    emit(current);
    dictionary.set(key, nextCode);

    if (nextCode === 4096) {
      emit(clearCode);
      reset();
    } else {
      nextCode += 1;
      if (nextCode > 1 << codeSize && codeSize < 12) codeSize += 1;
    }

    current = next;
  }

  emit(current);
  emit(endCode);

  if (bitCount > 0) out.push(bitBuffer & 0xff);

  return Buffer.from(out);
}

/** Image data is written as sub-blocks of at most 255 bytes. */
function subBlocks(buffer) {
  const bytes = new Bytes();
  for (let i = 0; i < buffer.length; i += 255) {
    const chunk = buffer.subarray(i, i + 255);
    bytes.byte(chunk.length).raw(chunk);
  }
  return bytes.byte(0).done();
}

/* ------------------------------------------------------------------ *
 * The file
 * ------------------------------------------------------------------ */

/**
 * Encode frames into an animated GIF.
 *
 * @param {Array<{data: Buffer, delayMs: number}>} frames RGBA buffers
 * @param {number} width
 * @param {number} height
 * @returns {Buffer}
 */
export function encodeGif(frames, width, height) {
  const palette = buildPalette(frames);

  // The colour table length must be a power of two, at least 2.
  let tableBits = 1;
  while (1 << tableBits < palette.length) tableBits += 1;
  const tableSize = 1 << tableBits;

  const file = new Bytes();

  file.ascii('GIF89a').short(width).short(height);
  // Global colour table present, 8-bit colour resolution, table size.
  file.byte(0x80 | 0x70 | (tableBits - 1));
  file.byte(0); // background colour index
  file.byte(0); // pixel aspect ratio: none

  for (let i = 0; i < tableSize; i += 1) {
    const [r, g, b] = palette[i] || [0, 0, 0];
    file.byte(r).byte(g).byte(b);
  }

  // Netscape 2.0 application extension: loop forever.
  file
    .byte(0x21)
    .byte(0xff)
    .byte(11)
    .ascii('NETSCAPE2.0')
    .byte(3)
    .byte(1)
    .short(0)
    .byte(0);

  // One cache of colour -> index, shared across frames: the palette is
  // global, so a colour resolves the same way in every frame and the
  // nearest-colour search runs once per distinct colour in the whole
  // animation rather than once per frame.
  const cache = new Map();
  const minCodeSize = Math.max(2, tableBits);

  for (const frame of frames) {
    const delayCentiseconds = Math.max(2, Math.round(frame.delayMs / 10));

    // Graphic control extension: delay, and leave the frame in place.
    file
      .byte(0x21)
      .byte(0xf9)
      .byte(4)
      .byte(0x04) // disposal: do not dispose
      .short(delayCentiseconds)
      .byte(0) // transparent colour index: unused
      .byte(0);

    // Image descriptor: full frame, no local colour table.
    file
      .byte(0x2c)
      .short(0)
      .short(0)
      .short(width)
      .short(height)
      .byte(0);

    const indices = indexFrame(frame.data, palette, cache);
    file.byte(minCodeSize).raw(subBlocks(lzw(indices, minCodeSize)));
  }

  file.byte(0x3b); // trailer
  return file.done();
}

export default encodeGif;
