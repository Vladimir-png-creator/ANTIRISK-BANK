"use strict";

// Минимальный PNG-энкодер (RGBA -> PNG) на чистом node:zlib.
// Никаких внешних зависимостей. Нужен только чтобы передать
// растровую страницу PDF в Windows OCR как PNG-файл.

const zlib = require("node:zlib");

function crc32(buf) {
  let c, crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = (crc ^ buf[i]) & 0xff;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crc = crc >>> 8 ^ c;
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const typeBuf = Buffer.from(type, "ascii");
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])));
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

/**
 * Кодирует RGBA-пиксели (байты в порядке BGRA от PDFium) в PNG.
 * @param {number} width
 * @param {number} height
 * @param {Uint8Array|Buffer} bgra - размер width*height*4, каналы BGRA
 * @returns {Buffer}
 */
function encodePng(width, height, bgra) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;  // bit depth
  ihdr[9] = 6;  // color type: RGBA
  ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;

  const stride = width * 4;
  const raw = Buffer.alloc((height) * (1 + stride));
  for (let y = 0; y < height; y++) {
    const rowStart = y * (1 + stride);
    raw[rowStart] = 0; // filter: none
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      const o = rowStart + 1 + x * 4;
      raw[o] = bgra[i + 2];       // R
      raw[o + 1] = bgra[i + 1];   // G
      raw[o + 2] = bgra[i];       // B
      raw[o + 3] = bgra[i + 3];   // A
    }
  }
  const idat = zlib.deflateSync(raw, { level: 6 });
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", idat),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

module.exports = { encodePng, crc32 };