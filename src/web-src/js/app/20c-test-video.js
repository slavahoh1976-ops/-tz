// ===== 3.0.88: тестовые видео к ТЗ — на фоне каждой маски идёт движение, кодек и разрешение как в ТЗ =====
// Resolume — QuickTime MOV, Resolume DXV3 (DXT1, normal quality); D3 — QuickTime MOV, HAP (DXT1 + Snappy);
// MP4 — H.264 (AVC) в MP4 через WebCodecs (кодировщик браузера). Всё пишется здесь же, без установки.
// Кодировщики написаны с нуля по описанию форматов (DXT1/BC1, Hap, DXV, Snappy, QuickTime/ISO BMFF).

// ---- DXT1 (BC1): блоки 4×4 → 8 байт; ширина и высота текстуры — кратно al (DXV — 16, HAP — 4)
function tvDxt1(px, w, h, al) {
  const W = Math.ceil(w / al) * al, H = Math.ceil(h / al) * al, bw = W >> 2, bh = H >> 2;
  const out = new Uint8Array(bw * bh * 8), r = new Int32Array(16), g = new Int32Array(16), b = new Int32Array(16);
  const pr = new Int32Array(4), pg = new Int32Array(4), pb = new Int32Array(4);
  let o = 0;
  for (let by = 0; by < bh; by++) {
    for (let bx = 0; bx < bw; bx++) {
      let rmin = 255, gmin = 255, bmin = 255, rmax = 0, gmax = 0, bmax = 0;
      for (let i = 0; i < 16; i++) {
        const x = (bx << 2) + (i & 3), y = (by << 2) + (i >> 2);
        let R = 0, G = 0, B = 0;
        if (x < w && y < h) {
          const k = (y * w + x) << 2;
          R = px[k];
          G = px[k + 1];
          B = px[k + 2];
        }
        r[i] = R;
        g[i] = G;
        b[i] = B;
        if (R < rmin) rmin = R;
        if (R > rmax) rmax = R;
        if (G < gmin) gmin = G;
        if (G > gmax) gmax = G;
        if (B < bmin) bmin = B;
        if (B > bmax) bmax = B;
      }
      let c0 = (rmax >> 3) << 11 | (gmax >> 2) << 5 | bmax >> 3, c1 = (rmin >> 3) << 11 | (gmin >> 2) << 5 | bmin >> 3;
      let idx = 0;
      if (c0 !== c1) {
        if (c0 < c1) {
          const t = c0;
          c0 = c1;
          c1 = t;
        }
        const e = (c, k) => {
          const R = c >> 11 & 31, G = c >> 5 & 63, B = c & 31;
          pr[k] = R << 3 | R >> 2;
          pg[k] = G << 2 | G >> 4;
          pb[k] = B << 3 | B >> 2;
        };
        e(c0, 0);
        e(c1, 1);
        pr[2] = (2 * pr[0] + pr[1]) / 3 | 0;
        pg[2] = (2 * pg[0] + pg[1]) / 3 | 0;
        pb[2] = (2 * pb[0] + pb[1]) / 3 | 0;
        pr[3] = (pr[0] + 2 * pr[1]) / 3 | 0;
        pg[3] = (pg[0] + 2 * pg[1]) / 3 | 0;
        pb[3] = (pb[0] + 2 * pb[1]) / 3 | 0;
        for (let i = 15; i >= 0; i--) {
          let best = 0, bd = 1e9;
          for (let k = 0; k < 4; k++) {
            const dr = r[i] - pr[k], dg = g[i] - pg[k], db = b[i] - pb[k], d = dr * dr + dg * dg + db * db;
            if (d < bd) {
              bd = d;
              best = k;
            }
          }
          idx = (idx << 2 | best) >>> 0;
        }
      }
      out[o] = c0 & 255;
      out[o + 1] = c0 >> 8;
      out[o + 2] = c1 & 255;
      out[o + 3] = c1 >> 8;
      out[o + 4] = idx & 255;
      out[o + 5] = idx >>> 8 & 255;
      out[o + 6] = idx >>> 16 & 255;
      out[o + 7] = idx >>> 24;
      o += 8;
    }
  }
  return out;
}
// ---- 3.1.16: DXT5 (BC3) — для HAP Alpha: на блок 4×4 — 8 байт прозрачности (два края + 3-битные индексы) и 8 байт цвета.
// Цвет — тот же DXT1-кодировщик: он всегда пишет 4-цветный режим, как и требует DXT5
function tvDxt5(px, w, h, al, premul) {
  if (premul) {
    // DXV хранит цвет, уже умноженный на прозрачность (премультипликация)
    const q = new Uint8ClampedArray(px.length);
    for (let k = 0; k < px.length; k += 4) {
      const A = px[k + 3];
      q[k] = px[k] * A / 255 + 0.5 | 0;
      q[k + 1] = px[k + 1] * A / 255 + 0.5 | 0;
      q[k + 2] = px[k + 2] * A / 255 + 0.5 | 0;
      q[k + 3] = A;
    }
    px = q;
  }
  const col = tvDxt1(px, w, h, al), W = Math.ceil(w / al) * al, H = Math.ceil(h / al) * al, bw = W >> 2, bh = H >> 2;
  const out = new Uint8Array(bw * bh * 16), a = new Int32Array(16), pal = new Int32Array(8);
  let o = 0, ci = 0;
  for (let by = 0; by < bh; by++) {
    for (let bx = 0; bx < bw; bx++) {
      let amin = 255, amax = 0;
      for (let i = 0; i < 16; i++) {
        const x = (bx << 2) + (i & 3), y = (by << 2) + (i >> 2), A = x < w && y < h ? px[((y * w + x) << 2) + 3] : 0;
        a[i] = A;
        if (A < amin) amin = A;
        if (A > amax) amax = A;
      }
      out[o] = amax;
      out[o + 1] = amin;
      if (amax !== amin) {
        // 8 уровней: 0 — край a0, 1 — край a1, 2…7 — между ними
        pal[0] = amax;
        pal[1] = amin;
        for (let k = 1; k <= 6; k++) pal[k + 1] = ((7 - k) * amax + k * amin) / 7 | 0;
        let lo = 0, hi = 0;
        for (let i = 0; i < 16; i++) {
          let best = 0, bd = 1e9;
          for (let k = 0; k < 8; k++) {
            const d = Math.abs(a[i] - pal[k]);
            if (d < bd) {
              bd = d;
              best = k;
            }
          }
          if (i < 8) lo |= best << i * 3;
          else hi |= best << (i - 8) * 3;
        }
        out[o + 2] = lo & 255;
        out[o + 3] = lo >>> 8 & 255;
        out[o + 4] = lo >>> 16 & 255;
        out[o + 5] = hi & 255;
        out[o + 6] = hi >>> 8 & 255;
        out[o + 7] = hi >>> 16 & 255;
      }
      out.set(col.subarray(ci, ci + 8), o + 8);
      ci += 8;
      o += 16;
    }
  }
  return out;
}
// ---- растущий буфер байт
function TvBuf(n) {
  this.a = new Uint8Array(n || 1 << 16);
  this.n = 0;
}
TvBuf.prototype.need = function(k) {
  if (this.n + k <= this.a.length) return;
  let m = this.a.length * 2;
  while (m < this.n + k) m *= 2;
  const b = new Uint8Array(m);
  b.set(this.a.subarray(0, this.n));
  this.a = b;
};
TvBuf.prototype.u8 = function(v) {
  this.need(1);
  this.a[this.n++] = v & 255;
};
TvBuf.prototype.le16 = function(v) {
  this.need(2);
  this.a[this.n++] = v & 255;
  this.a[this.n++] = v >> 8 & 255;
};
TvBuf.prototype.le32 = function(v) {
  this.need(4);
  this.a[this.n++] = v & 255;
  this.a[this.n++] = v >>> 8 & 255;
  this.a[this.n++] = v >>> 16 & 255;
  this.a[this.n++] = v >>> 24 & 255;
};
TvBuf.prototype.bytes = function(s, i, j) {
  this.need(j - i);
  this.a.set(s.subarray(i, j), this.n);
  this.n += j - i;
};
TvBuf.prototype.out = function() {
  return this.a.slice(0, this.n);
};
// ---- Resolume DXV (DXT1): ссылки назад на блок целиком / на цвет / на таблицу индексов, окно 0x20202 слов
const TV_DXV_WIN = 0x20202;
function tvDxvFrame(tex) {
  const n = tex.length >> 2, wd = new Uint32Array(tex.buffer, tex.byteOffset, n), o = new TvBuf(tex.length + (tex.length >> 3) + 64);
  o.le32(0x44585431); // «DXT1» (big-endian тег, записан little-endian)
  o.u8(4);
  o.u8(0);
  o.u8(0);
  o.u8(0);
  o.le32(0); // размер — в конце
  const combo = new Map(), col = new Map(), lut = new Map();
  let state = 16, vpos = 0;
  const op = (idx) => {
    if (state === 16) {
      vpos = o.n;
      o.le32(0);
      state = 0;
    }
    let c;
    if (idx >= 0x102 * 2) {
      c = 3;
      o.le16(idx / 2 - 0x102);
    } else if (idx >= 4) {
      c = 2;
      o.u8(idx / 2 - 2);
    } else if (idx === 2) c = 1;
    else c = 0;
    const v = (o.a[vpos] | o.a[vpos + 1] << 8 | o.a[vpos + 2] << 16 | o.a[vpos + 3] << 24) | c << state * 2;
    o.a[vpos] = v & 255;
    o.a[vpos + 1] = v >>> 8 & 255;
    o.a[vpos + 2] = v >>> 16 & 255;
    o.a[vpos + 3] = v >>> 24 & 255;
    state++;
  };
  const ck = (p) => (Math.imul(wd[p], 0x9E3779B1) ^ wd[p + 1]) >>> 0;
  const look = (m, key, p, eq) => {
    const q = m.get(key);
    return q !== void 0 && p - q <= TV_DXV_WIN && eq(q) ? p - q : 0;
  };
  let pos = 0;
  combo.set(ck(0), 0);
  o.le32(wd[0]);
  col.set(wd[0], 0);
  pos++;
  o.le32(wd[1]);
  lut.set(wd[1], 1);
  pos++;
  while (pos + 2 <= n) {
    const key = ck(pos), cidx = look(combo, key, pos, (q) => wd[q] === wd[pos] && wd[q + 1] === wd[pos + 1]);
    op(cidx);
    combo.set(key, pos);
    if (!cidx) {
      const i = look(col, wd[pos], pos, () => true);
      op(i);
      if (!i) o.le32(wd[pos]);
    }
    col.set(wd[pos], pos);
    pos++;
    if (!cidx) {
      const i = look(lut, wd[pos], pos, () => true);
      op(i);
      if (!i) o.le32(wd[pos]);
    }
    lut.set(wd[pos], pos);
    pos++;
  }
  const sz = o.n - 12;
  o.a[8] = sz & 255;
  o.a[9] = sz >>> 8 & 255;
  o.a[10] = sz >>> 16 & 255;
  o.a[11] = sz >>> 24 & 255;
  return o.out();
}
// ---- 3.1.16: Resolume DXV с альфой — кадр «DXT5» (тег, 12-байтный заголовок) и сжатие по схеме декодера:
// на блок 16 байт = 4 слова: первая пара (прозрачность) и вторая (цвет). Для каждой пары — 2-битная команда:
// 0 — повторить предыдущий блок N раз; первая пара: 1 — как у прошлого блока, 3 — два слова как есть (2 — не используем, см. ниже);
// вторая пара: 1 — как у прошлого блока, 2 — назад на (байт+2)·4, 3 — назад на (n+0x102)·4, 0 — два слова как есть
function tvDxvFrame5(tex) {
  const n = tex.length >> 2, wd = new Uint32Array(tex.buffer, tex.byteOffset, n), o = new TvBuf(tex.length + (tex.length >> 3) + 64);
  o.le32(0x44585435); // «DXT5»
  o.u8(4);
  o.u8(0);
  o.u8(0); // 0 — сжато
  o.u8(0);
  o.le32(0); // размер — в конце
  let state = 16, vpos = 0;
  const op = (c) => {
    if (state === 16) {
      vpos = o.n;
      o.le32(0);
      state = 0;
    }
    const v = (o.a[vpos] | o.a[vpos + 1] << 8 | o.a[vpos + 2] << 16 | o.a[vpos + 3] << 24) | c << state * 2;
    o.a[vpos] = v & 255;
    o.a[vpos + 1] = v >>> 8 & 255;
    o.a[vpos + 2] = v >>> 16 & 255;
    o.a[vpos + 3] = v >>> 24 & 255;
    state++;
  };
  const key = (p) => (Math.imul(wd[p], 0x9E3779B1) ^ wd[p + 1]) >>> 0;
  const am = new Map(), cm = new Map(), same = (p, q) => wd[p] === wd[q] && wd[p + 1] === wd[q + 1];
  for (let k = 0; k < 4; k++) o.le32(wd[k]); // первый блок — как есть
  am.set(key(0), 0);
  cm.set(key(2), 2);
  let pos = 4;
  const blk = (p) => wd[p] === wd[p - 4] && wd[p + 1] === wd[p - 3] && wd[p + 2] === wd[p - 2] && wd[p + 3] === wd[p - 1];
  while (pos + 4 <= n) {
    // целые блоки подряд, как предыдущий (пустые прозрачные места), — одной командой 0 «повторить N блоков», N ≤ 255
    let r = 0;
    while (r < 255 && pos + 4 * (r + 1) <= n && blk(pos + 4 * r)) r++;
    if (r) {
      op(0);
      o.u8(r - 1);
      for (let k = 0; k < r; k++) {
        am.set(key(pos), pos);
        cm.set(key(pos + 2), pos + 2);
        pos += 4;
      }
      continue;
    }
    // прозрачность (первая пара)
    const ka = key(pos);
    if (same(pos, pos - 4)) {
      op(1);
      o.u8(0); // run = 0
    } else {
      // команду 2 (ссылка назад) для прозрачности не используем: декодеры разных версий понимают её по-разному
      // (8 + n или 8 + 4·n) — «как у прошлого блока» и «как есть» читаются одинаково везде
      op(3);
      o.le32(wd[pos]);
      o.le32(wd[pos + 1]);
    }
    am.set(ka, pos);
    pos += 2;
    // цвет (вторая пара)
    const kc = key(pos), qc = cm.get(kc), d = qc !== void 0 && same(pos, qc) ? pos - qc : 0;
    if (same(pos, pos - 4)) op(1);
    else if (d >= 8 && d <= 1028) {
      op(2);
      o.u8(d / 4 - 2);
    } else if (d >= 1032 && d / 4 - 0x102 <= 0xFFFF) {
      op(3);
      o.le16(d / 4 - 0x102);
    } else {
      op(0);
      op(0);
      o.le32(wd[pos]);
      op(0);
      o.le32(wd[pos + 1]);
    }
    cm.set(kc, pos);
    pos += 2;
  }
  const sz = o.n - 12;
  o.a[8] = sz & 255;
  o.a[9] = sz >>> 8 & 255;
  o.a[10] = sz >>> 16 & 255;
  o.a[11] = sz >>> 24 & 255;
  return o.out();
}
// ---- Snappy (сырой формат): литералы и копии с 2-байтным смещением
function tvSnappy(src) {
  const n = src.length, o = new TvBuf(n + (n / 6 | 0) + 32);
  let v = n;
  while (v >= 128) {
    o.u8(v & 127 | 128);
    v = Math.floor(v / 128);
  }
  o.u8(v);
  const HB = 15, tab = new Int32Array(1 << HB).fill(-1);
  const h4 = (i) => Math.imul(src[i] | src[i + 1] << 8 | src[i + 2] << 16 | src[i + 3] << 24, 0x1E35A7BD) >>> 32 - HB;
  const lit = (a, b) => {
    while (a < b) {
      const len = Math.min(b - a, 65536);
      if (len <= 60) o.u8(len - 1 << 2);
      else if (len <= 256) {
        o.u8(60 << 2);
        o.u8(len - 1);
      } else {
        o.u8(61 << 2);
        o.le16(len - 1);
      }
      o.bytes(src, a, a + len);
      a += len;
    }
  };
  let i = 0, anchor = 0;
  while (i + 4 <= n) {
    const hh = h4(i), c = tab[hh];
    tab[hh] = i;
    if (c >= 0 && i - c < 65536 && src[c] === src[i] && src[c + 1] === src[i + 1] && src[c + 2] === src[i + 2] && src[c + 3] === src[i + 3]) {
      lit(anchor, i);
      let len = 4;
      while (i + len < n && src[c + len] === src[i + len]) len++;
      const off = i - c;
      let rest = len;
      while (rest > 0) {
        const l = rest > 64 ? (rest - 64 < 4 ? 60 : 64) : rest;
        if (l < 4) {
          // хвост короче 4 — длиной 4..64 копия обязательна; добираем литералом
          lit(i + len - rest, i + len);
          rest = 0;
          break;
        }
        o.u8(l - 1 << 2 | 2);
        o.le16(off);
        rest -= l;
      }
      for (let k = i + 1; k < i + len && k + 4 <= n; k += 2) tab[h4(k)] = k;
      i += len;
      anchor = i;
    } else i++;
  }
  lit(anchor, n);
  return o.out();
}
// ---- HAP (DXT1, второй этап — Snappy, если меньше; иначе без сжатия)
function tvHapFrame(tex, alpha) {
  // 3.0.89: плавные градиенты Snappy почти не сжимает — пробуем на куске, и если не выходит, кадр без сжатия (быстрее)
  const smp = tex.length > 262144 ? tvSnappy(tex.subarray(0, 262144)).length / 262144 : 0;
  const sn = smp > 0.85 ? tex : tvSnappy(tex), useSn = sn !== tex && sn.length < tex.length, body = useSn ? sn : tex, type = alpha ? useSn ? 0xBE : 0xAE : useSn ? 0xBB : 0xAB; // 3.1.16: 0x?E — RGBA DXT5 (HAP Alpha)
  const big = body.length > 0xFFFFFF, h = new Uint8Array(big ? 8 : 4);
  if (big) {
    h[3] = type;
    h[4] = body.length & 255;
    h[5] = body.length >>> 8 & 255;
    h[6] = body.length >>> 16 & 255;
    h[7] = body.length >>> 24 & 255;
  } else {
    h[0] = body.length & 255;
    h[1] = body.length >>> 8 & 255;
    h[2] = body.length >>> 16 & 255;
    h[3] = type;
  }
  const f = new Uint8Array(h.length + body.length);
  f.set(h);
  f.set(body, h.length);
  return f;
}
// ---- QuickTime MOV / MP4: mdat с кадрами + moov (один видеотрек)
function tvBox(type, parts) {
  let n = 8;
  for (const p of parts) n += p.length;
  const b = new Uint8Array(n), dv = new DataView(b.buffer);
  dv.setUint32(0, n);
  for (let i = 0; i < 4; i++) b[4 + i] = type.charCodeAt(i);
  let o = 8;
  for (const p of parts) {
    b.set(p, o);
    o += p.length;
  }
  return b;
}
function tvBE(...vals) {
  // [размер в байтах, значение] → big-endian
  let n = 0;
  for (const [s] of vals) n += s;
  const b = new Uint8Array(n), dv = new DataView(b.buffer);
  let o = 0;
  for (const [s, v] of vals) {
    if (s === 1) dv.setUint8(o, v);
    else if (s === 2) dv.setUint16(o, v);
    else if (s === 4) dv.setUint32(o, v >>> 0);
    else if (s === 8) {
      dv.setUint32(o, Math.floor(v / 4294967296));
      dv.setUint32(o + 4, v >>> 0);
    }
    o += s;
  }
  return b;
}
const tvStr = (s) => Uint8Array.from(s, (c) => c.charCodeAt(0) & 255);
// opt: { qt (MOV), fourcc, w, h, fps, frames: [Uint8Array], keys (Set номеров ключевых, MP4), avcC, name }
function tvMuxer(opt) {
  const { w, h, fps, frames } = opt, N = frames.length, qt = !!opt.qt;
  // 3.0.97: opt.span — сколько кадров по времени должен длиться ролик (запись потеряла кадры → каждый чуть длиннее, длительность точная)
  const TS = opt.span && opt.span !== N ? fps * 100 : fps, DL = opt.span && opt.span !== N ? Math.max(1, Math.round(100 * opt.span / N)) : 1, DUR = N * DL;
  const ftyp = qt ? tvBox("ftyp", [tvStr("qt  "), tvBE([4, 0x200]), tvStr("qt  ")]) : tvBox("ftyp", [tvStr("isom"), tvBE([4, 0x200]), tvStr("isomiso2avc1mp41")]);
  let total = 0;
  for (const f of frames) total += f.length;
  const big = total + 16 > 0xFFFFFFFF, mdatHead = big ? tvBE([4, 1], [4, 0x6D646174], [8, total + 16]) : tvBE([4, total + 8], [4, 0x6D646174]);
  const base = ftyp.length + mdatHead.length, offs = [];
  let acc = base;
  for (const f of frames) {
    offs.push(acc);
    acc += f.length;
  }
  const co64 = acc > 0xFFFFFFFF;
  const matrix = tvBE([4, 0x10000], [4, 0], [4, 0], [4, 0], [4, 0x10000], [4, 0], [4, 0], [4, 0], [4, 0x40000000]);
  const mvhd = tvBox("mvhd", [tvBE([4, 0], [4, 0], [4, 0], [4, TS], [4, DUR], [4, 0x10000], [2, 0x100], [2, 0], [4, 0], [4, 0]), matrix, tvBE([4, 0], [4, 0], [4, 0], [4, 0], [4, 0], [4, 0], [4, 2])]);
  const tkhd = tvBox("tkhd", [tvBE([4, 3], [4, 0], [4, 0], [4, 1], [4, 0], [4, DUR], [4, 0], [4, 0], [2, 0], [2, 0], [2, 0], [2, 0]), matrix, tvBE([4, w * 65536], [4, h * 65536])]);
  const mdhd = tvBox("mdhd", [tvBE([4, 0], [4, 0], [4, 0], [4, TS], [4, DUR], [2, qt ? 0 : 0x55C4], [2, 0])]);
  const hdlr = (sub, name) => tvBox("hdlr", [tvBE([4, 0]), tvStr(qt ? "mhlr" : "\0\0\0\0"), tvStr(sub), tvBE([4, 0], [4, 0], [4, 0]), qt ? Uint8Array.from([name.length, ...tvStr(name)]) : Uint8Array.from([...tvStr(name), 0])]);
  const vmhd = tvBox("vmhd", [tvBE([4, 1], [2, 0], [2, 0], [2, 0], [2, 0])]);
  const dinf = tvBox("dinf", [tvBox("dref", [tvBE([4, 0], [4, 1]), tvBox(qt ? "alis" : "url ", [tvBE([4, 1])])])]);
  const cname = (opt.name || "").slice(0, 31), cn = new Uint8Array(32);
  cn[0] = cname.length;
  cn.set(tvStr(cname), 1);
  const entry = tvBox(opt.fourcc, [tvBE([4, 0], [2, 0], [2, 1], [2, 0], [2, 0], [4, 0], [4, 0], [4, qt ? 0x200 : 0], [2, w], [2, h], [4, 0x480000], [4, 0x480000], [4, 0], [2, 1]), cn, tvBE([2, opt.depth || 24], [2, 0xFFFF])].concat(opt.avcC ? [tvBox("avcC", [opt.avcC])] : []));
  const stsd = tvBox("stsd", [tvBE([4, 0], [4, 1]), entry]);
  const stts = tvBox("stts", [tvBE([4, 0], [4, 1], [4, N], [4, DL])]);
  const stsc = tvBox("stsc", [tvBE([4, 0], [4, 1], [4, 1], [4, 1], [4, 1])]);
  const szs = new Uint8Array(N * 4), sdv = new DataView(szs.buffer);
  frames.forEach((f, i) => sdv.setUint32(i * 4, f.length));
  const stsz = tvBox("stsz", [tvBE([4, 0], [4, 0], [4, N]), szs]);
  const ob = new Uint8Array(N * (co64 ? 8 : 4)), odv = new DataView(ob.buffer);
  offs.forEach((v, i) => {
    if (co64) {
      odv.setUint32(i * 8, Math.floor(v / 4294967296));
      odv.setUint32(i * 8 + 4, v >>> 0);
    } else odv.setUint32(i * 4, v);
  });
  const stco = tvBox(co64 ? "co64" : "stco", [tvBE([4, 0], [4, N]), ob]);
  const stblParts = [stsd, stts];
  if (opt.keys && opt.keys.size < N) {
    const k = [...opt.keys].sort((a, b) => a - b), kb = new Uint8Array(k.length * 4), kdv = new DataView(kb.buffer);
    k.forEach((v, i) => kdv.setUint32(i * 4, v + 1));
    stblParts.push(tvBox("stss", [tvBE([4, 0], [4, k.length]), kb]));
  }
  stblParts.push(stsc, stsz, stco);
  const minf = tvBox("minf", qt ? [vmhd, hdlr("alis", "DataHandler"), dinf, tvBox("stbl", stblParts)] : [vmhd, dinf, tvBox("stbl", stblParts)]);
  const mdia = tvBox("mdia", [mdhd, hdlr("vide", "VideoHandler"), minf]);
  const moov = tvBox("moov", [mvhd, tvBox("trak", [tkhd, mdia])]);
  const out = new Uint8Array(acc + moov.length);
  out.set(ftyp, 0);
  out.set(mdatHead, ftyp.length);
  let p = base;
  for (const f of frames) {
    out.set(f, p);
    p += f.length;
  }
  out.set(moov, p);
  return out;
}
// ---- настройки (project.tz.tv): вкл, длительность, кадров/с, генерация, подпись с таймкодом
const TV_DURS = [5, 10, 15, 20, 25, 30, 60]; // 4.6.27: + 60 сек
const TV_GENS = [["logocab", "Значок VIDEO LAND в кабинетах"], ["logocabtz", "Значок «СРОЧНОЕ ТЗ» в кабинетах"], ["cabchase", "Кабинеты: обход змейкой"], ["cabmosaic", "Кабинеты: мозаика"], ["cabwave", "Кабинеты: волна"], ["cabfall", "Кабинет выпал"], ["tetris", "Тетрис из кабинетов"], ["domino", "Домино"], ["snake", "Змейка как в Nokia"], ["snakes", "Змейки (несколько)"], ["pacman", "Pac-Man"], ["ticker", "Бегущая строка"], ["fixer", "Ремонтник чинит кабинеты"], ["tanks", "Танчики"], ["barrels", "Бочки на балках"], ["duck", "Утиная охота"], ["comets", "Кометы (цвета логотипа)"], ["orbs", "Светящиеся шары"], ["rings", "Кольца из центра"], ["radar", "Радар"], ["stripes", "Диагональные полосы"], ["wave", "Цветная волна"], ["sweep", "Бегущие полосы"]];
// пара частот кадров ТЗ: 25 → «25 или 50 FPS», 30 → «30 или 60 FPS»
function tzFpsSet() {
  const t = project.tz || (project.tz = {});
  if (t.fpsSet !== 30) t.fpsSet = 25;
  return t.fpsSet;
}
// текст требований под выбранную пару (в обе стороны — и для текста, правленного вручную)
function tzFpsText(s) {
  if (typeof s !== "string") return s;
  // 4.6.15: и в английском тексте («25 or 50 fps», «50 fps»)
  return tzFpsSet() === 30 ? s.replace(/\b25 или 50 FPS/g, "30 или 60 FPS").replace(/\b50 FPS/g, "60 FPS").replace(/\b25 or 50 fps/g, "30 or 60 fps").replace(/\b50 fps/g, "60 fps") : s.replace(/\b30 или 60 FPS/g, "25 или 50 FPS").replace(/\b60 FPS/g, "50 FPS").replace(/\b30 or 60 fps/g, "25 or 50 fps").replace(/\b60 fps/g, "50 fps");
}
function tvCfg() {
  const t = project.tz || (project.tz = {});
  const v = t.tv && typeof t.tv === "object" ? t.tv : (t.tv = {});
  if (v.on == null) v.on = false;
  if (TV_DURS.indexOf(v.dur) < 0) v.dur = 5;
  // 3.0.98: частота роликов — из пары, выбранной в «Формировании ТЗ» (25 / 50 или 30 / 60)
  const hi = v.fps === 50 || v.fps === 60, set = tzFpsSet();
  v.fps = set === 30 ? hi ? 60 : 30 : hi ? 50 : 25;
  if (!TV_GENS.some((q) => q[0] === v.gen)) v.gen = "pacman"; // 3.1.6: по умолчанию — Pac-Man
  if (typeof v.text !== "string") v.text = TV_TICKER_TEXT; // 3.1.16: текст бегущей строки
  if (v.geo !== "cab") v.geo = "free"; // 3.1.16: геометрические генерации — свободно (по умолчанию) или по кабинетам
  if (!v.opts || typeof v.opts !== "object") v.opts = {}; // 3.1.16: настройки каждой генерации
  v.alpha = v.alpha === true; // 3.1.16: прозрачный фон (HAP Alpha)
  if (v.mask !== false) v.mask = true; // 3.1.16: генерация поверх маски или без неё (на чёрном)
  // 4.6.18: для каждой маски ТЗ — делать ли видео и своя генерация («» — как общая)
  if (!v.per || typeof v.per !== "object" || Array.isArray(v.per)) v.per = {};
  for (const k of Object.keys(v.per)) {
    const q = v.per[k];
    if (!q || typeof q !== "object") delete v.per[k];
    else v.per[k] = { on: q.on !== false, gen: TV_GENS.some((g) => g[0] === q.gen) ? q.gen : "" };
  }
  return v;
}
// настройка конкретной маски: on — делать ли видео, gen — какая генерация (своя или общая)
function tvPer(key) {
  const v = tvCfg(), q = key && v.per[key];
  return { on: !q || q.on !== false, gen: q && q.gen || v.gen, own: !!(q && q.gen) };
}
// 3.1.16: игровая надпись по центру (x, y) шириной tw и высотой th не должна лечь на главную надпись маски
// (разрешение, название) — она всегда поверх. Если ложится — переносим над ней или под неё, где больше места.
function tvClearY(o, x, y, tw, th, H) {
  const b = o && o.capBox, pad = th * 0.35;
  if (!b) return y;
  if (x + tw / 2 < b.x - pad || x - tw / 2 > b.x + b.w + pad || y + th / 2 < b.y - pad || y - th / 2 > b.y + b.h + pad) return y;
  const up = b.y - pad - th / 2, dn = b.y + b.h + pad + th / 2, okUp = up - th / 2 >= 0, okDn = dn + th / 2 <= H;
  if (okUp && okDn) return Math.abs(up - y) <= Math.abs(dn - y) ? up : dn;
  return okUp ? up : okDn ? dn : y;
}
// ---- 3.1.16: настройки генераций. У каждой генерации свои (cfg.opts[gen]); показываем только те, что у неё что-то меняют
const TV_OPT_DEF = { spd: 1, cnt: 1, size: 1, dir: 0, col: "def", color: "#2BD3C0" };
const TV_SPD = [[0.5, "Медленно"], [1, "Обычно"], [2, "Быстро"]];
const TV_CNT = [[0.5, "Мало"], [1, "Средне"], [2, "Много"]];
const TV_SIZE = [[0.6, "Мелко"], [1, "Средне"], [1.6, "Крупно"]];
const TV_COL = [["def", "Обычные"], ["rainbow", "Радуга"], ["one", "Свой"]];
const TV_REP = [[0, "По кругу"], [1, "Один раз"]]; // 4.6.20: бегущая строка — повторять фразу или пустить один раз
const TV_OPTS = {
  comets: { spd: 1, cnt: 1, size: 1, col: 1, dir: ["↖", "↗", "↘", "↙"] },
  orbs: { spd: 1, cnt: 1, size: 1, col: 1 },
  rings: { spd: 1, size: 1, col: 1, dir: ["Из центра", "В центр", "Из угла"] },
  radar: { spd: 1, size: 1, col: 1, dir: ["По часовой", "Против часовой"] },
  stripes: { spd: 1, size: 1, col: 1, dir: ["╱", "╲"] },
  wave: { spd: 1, dir: ["↘", "→", "↓"] },
  sweep: { spd: 1, size: 1, col: 1, dir: ["Обе", "Вертикаль", "Горизонталь"] },
  ticker: { spd: 1, size: 1, col: 1, dir: ["← Влево", "Вправо →"], rep: 1 },
  snakes: { spd: 1, cnt: 1 },
  tanks: { spd: 1, cnt: 1 },
  pacman: { spd: 1 },
  snake: { spd: 1 },
  cabchase: { spd: 1 },
  cabmosaic: { spd: 1 },
  cabwave: { spd: 1 },
  cabfall: { spd: 1 },
  fixer: { spd: 1 },
  tetris: { spd: 1 },
  domino: { spd: 1 },
  barrels: { spd: 1 },
  duck: { spd: 1 }
};
// настройки выбранной генерации (с подстановкой значений по умолчанию)
function tvOpt(cfg, gen) {
  const q = cfg && cfg.opts && cfg.opts[gen] || {}, d = TV_OPT_DEF, has = TV_OPTS[gen] || {}, pick = (v, L, def) => L.some((x) => x[0] === v) ? v : def;
  return {
    spd: has.spd ? pick(q.spd, TV_SPD, d.spd) : 1,
    cnt: has.cnt ? pick(q.cnt, TV_CNT, d.cnt) : 1,
    size: has.size ? pick(q.size, TV_SIZE, d.size) : 1,
    dir: has.dir && q.dir >= 0 && q.dir < has.dir.length ? q.dir | 0 : 0,
    col: has.col ? pick(q.col, TV_COL, d.col) : "def",
    color: typeof q.color === "string" && /^#[0-9a-f]{6}$/i.test(q.color) ? q.color : d.color,
    rep: has.rep ? pick(q.rep, TV_REP, 0) : 0
  };
}
const tvO = (o) => o && o.opt || TV_OPT_DEF;
// частота для симуляций игр: быстрее — меньше кадров на ход
const tvSimFps = (o) => (o.fps || 25) / tvO(o).spd;
// 3.1.16: «Свой цвет» / «Радуга» — перекрашивает слой абстрактной генерации, сохраняя её форму и прозрачность
function tvRecolor(g2, w, h, i, N, o) {
  const O = tvO(o);
  if (O.col === "def") return;
  g2.save();
  g2.globalCompositeOperation = "source-in";
  g2.globalAlpha = 1;
  if (O.col === "one") g2.fillStyle = O.color;
  else {
    const gr = g2.createLinearGradient(0, 0, w, h), sh = tvFr(i / N * tvK(o, N, 8));
    for (let k = 0; k <= 12; k++) gr.addColorStop(k / 12, "hsl(" + Math.round((k / 12 + sh) * 360) % 360 + ",100%,55%)");
    g2.fillStyle = gr;
  }
  g2.fillRect(0, 0, w, h);
  g2.restore();
}
// 3.1.16: бегущая строка — текст по умолчанию (классическая фраза для проверки шрифтов)
const TV_TICKER_TEXT = "Съешь же ещё этих мягких французских булок, да выпей чаю";
// широкий экран (в 3 раза шире высоты и больше) — для него в первую очередь предлагаем бегущую строку
const tvWide = (w, h) => w >= h * 3;
// 4.6.19: скорость строки — в знаках в секунду, как у телевизионной «бегущей строки», удобно читать.
// 4.6.20: вдвое медленнее — «Медленно» 2, «Обычно» 3, «Быстро» 4,5 знака/с; на любом экране одинаково читаемо
const TV_TICK_CPS = (spd) => spd < 1 ? 2 : spd > 1 ? 4.5 : 3;
let tvTickCtx = null;
function tvTickerGeo(w, h, text, opt) {
  const txt = String(text == null ? TV_TICKER_TEXT : text).replace(/\s+/g, " ").trim() || TV_TICKER_TEXT;
  // не крупнее 1/14 ширины: на обычном (не широком) экране видно сразу хотя бы ~25 знаков — читать удобно
  const O = opt || TV_OPT_DEF, fs = Math.max(8, Math.min(h * 0.92, h * 0.56 * O.size, w / 14 * O.size));
  const c = tvTickCtx || (tvTickCtx = document.createElement("canvas").getContext("2d"));
  c.font = "bold " + fs + "px " + FONT;
  const tw = c.measureText(txt).width, gap = Math.max(fs * 1.6, c.measureText("  •  ").width), unit = tw + gap;
  const len = Math.max(1, Array.from(txt).length), v = TV_TICK_CPS(O.spd) * (tw / len); // px в секунду
  return { txt, fs, tw, gap, unit, v };
}
// длина ролика с бегущей строкой: строка идёт с удобной скоростью и за ролик проходит целое число повторов —
// стык без скачка. Длительность — ближайшая к выбранной (длинный текст — ролик длиннее)
function tvTickerPlan(w, h, text, opt, fps, dur) {
  const g = tvTickerGeo(w, h, text, opt);
  // 4.6.20: «Один раз» — фраза входит справа, проходит весь экран и уходит; ролик не короче прохода
  // (выбрана длительность больше — после прохода экран пустой до конца ролика)
  if (opt && opt.rep === 1) {
    const T = Math.max(dur, (w + g.tw) / g.v);
    return { m: 0, once: true, N: Math.max(1, Math.round(T * fps)), T };
  }
  const m = Math.max(1, Math.round(dur * g.v / g.unit)), T = m * g.unit / g.v;
  return { m, N: Math.max(1, Math.round(T * fps)), T };
}
// крупный текст едет справа налево по всей длине экрана; повторяется через « • », закольцован без скачка
function tvTicker(c, w, h, i, N, o) {
  const O = tvO(o), G = tvTickerGeo(w, h, o.text, O), txt = G.txt, fs = G.fs;
  c.save();
  c.font = "bold " + fs + "px " + FONT;
  const key = txt + "|" + fs + "|" + N + "|" + (o.tkM || 0);
  if (!o.tk || o.tk.key !== key) {
    // за весь ролик строка сдвигается на целое число повторов — конец ролика стыкуется с началом
    const m = o.tkM || Math.max(1, Math.round(N / (o.fps || 25) * G.v / G.unit));
    o.tk = { key, tw: G.tw, gap: G.gap, unit: G.unit, m };
  }
  const T = o.tk, off0 = (i / N) * T.m * T.unit, off = O.dir === 1 ? -off0 : off0, y = h / 2, once = O.rep === 1;
  let fill = "#fff";
  if (O.col === "one") fill = O.color;
  else if (O.col === "rainbow") {
    const gr = c.createLinearGradient(0, 0, w, 0), sh = tvFr(i / N * tvK(o, N, 8));
    for (let k = 0; k <= 12; k++) gr.addColorStop(k / 12, "hsl(" + Math.round((k / 12 + sh) * 360) % 360 + ",100%,60%)");
    fill = gr;
  }
  c.textAlign = "left";
  c.textBaseline = "middle";
  c.lineJoin = "round";
  c.lineWidth = Math.max(1, fs * 0.07);
  c.strokeStyle = "rgba(0,0,0,0.85)";
  if (once) {
    // один раз: та же скорость (знаков в секунду), без повторов и без точек-разделителей
    const d = i / (o.fps || 25) * G.v, x = O.dir === 1 ? -G.tw + d : w - d;
    if (x + G.tw > 0 && x < w) {
      c.strokeText(txt, x, y);
      c.fillStyle = fill;
      c.fillText(txt, x, y);
    }
    c.restore();
    return;
  }
  for (let x = -(((off % T.unit) + T.unit) % T.unit + T.unit); x < w + T.unit; x += T.unit) {
    if (x + T.tw < 0 || x > w) continue;
    c.strokeText(txt, x, y);
    c.fillStyle = fill;
    c.fillText(txt, x, y);
    // точка-разделитель между повторами — цвета логотипа
    c.fillStyle = "#2BD3C0";
    c.beginPath();
    c.arc(x + T.tw + T.gap / 2, y, fs * 0.11, 0, Math.PI * 2);
    c.fill();
  }
  c.restore();
}
// кодек по типу ТЗ — как в требованиях шаблона
// 3.1.16: альфа-канал (прозрачный фон) — HAP Alpha в MOV; его играют и Resolume, и D3. H.264 (MP4) прозрачность не умеет
const tvAlpha = (cfg) => !!(cfg && cfg.alpha);
function tvCodecFor(label, cfg) {
  const cd = tvCodec(label);
  // альфа — в кодеке своего ТЗ: Resolume — DXV3 с альфой (DXT5), D3 — HAP Alpha
  if (cd && tvAlpha(cfg) && cd.k === "dxv") return { k: "dxva", ext: "mov", name: "DXV3 с альфой", four: "DXD3", cn: "Resolume DXV", depth: 32 };
  if (cd && tvAlpha(cfg) && cd.k === "hap") return { k: "hapa", ext: "mov", name: "HAP Alpha", four: "Hap5", cn: "Hap Alpha", depth: 32 };
  return cd;
}
function tvCodec(label) {
  if (label === "Resolume") return { k: "dxv", ext: "mov", name: "DXV3", four: "DXD3", cn: "Resolume DXV" };
  if (label === "D3") return { k: "hap", ext: "mov", name: "HAP", four: "Hap1", cn: "Hap" };
  if (label === "MP4") return { k: "h264", ext: "mp4", name: "H.264", four: "avc1" };
  return null;
}
// ---- логотип: картинки SVG (один раз), вариант по пропорциям маски
const tvLogoCache = {};
// значки — готовые PNG внутри приложения: "i" — VIDEO LAND, "tz" — «СРОЧНОЕ ТЗ»
function tvLogoImg(k) {
  if (tvLogoCache[k]) return tvLogoCache[k];
  return tvLogoCache[k] = new Promise((res, rej) => {
    const im = new Image();
    im.onload = () => res(im);
    im.onerror = () => rej(new Error("значок не загрузился"));
    im.src = k === "tz" ? TV_APP_LOGO : TV_LOGO_PNG;
  });
}
const tvAppLogoImg = () => tvLogoImg("tz");
// 3.0.97: картинка маски → то, что можно рисовать. createImageBitmap(Blob) есть не во всех WebKit (Mac) — тогда через <img>
async function tvBitmap(png) {
  const blob = new Blob([png], { type: "image/png" });
  if (typeof createImageBitmap === "function") {
    try {
      return await createImageBitmap(blob);
    } catch (e) {}
  }
  const url = URL.createObjectURL(blob);
  try {
    const im = await new Promise((res, rej) => {
      const x = new Image();
      x.onload = () => res(x);
      x.onerror = () => rej(new Error("картинка маски не открылась"));
      x.src = url;
    });
    const cv = document.createElement("canvas");
    cv.width = im.naturalWidth || im.width;
    cv.height = im.naturalHeight || im.height;
    cv.getContext("2d").drawImage(im, 0, 0);
    return cv;
  } finally {
    URL.revokeObjectURL(url);
  }
}
// ---- кадр: фон — маска, поверх — движение; u = 0…1 по ролику (ролик замкнут: последний кадр переходит в первый)
// 3.0.89: без подписи и таймкода; движение медленнее и плавнее; больше генераций
const TV_RGB = [["#ff2d6f", "#ffb3c8"], ["#14e07a", "#b6ffd8"], ["#2a6cff", "#a9d8ff"]];
const tvEase = (x) => 0.5 - 0.5 * Math.cos(Math.PI * 2 * x); // 0→1→0 плавно за период
// кометы под 45°, как полосы значка: летят вверх-влево, яркая голова, хвост вниз-вправо; один круг за ролик
function tvComets(c, w, h, u, dens, alpha, size) {
  const sz = size || 1, m = Math.min(w, h), nC = Math.max(3, Math.min(80, Math.round((w + h) / m * 4 * dens))), th = Math.max(2, m * 0.016 * sz), tl = m * 0.5 * 0.7071 * sz;
  c.save();
  c.lineCap = "round";
  c.globalCompositeOperation = "lighter";
  c.globalAlpha = alpha;
  for (let k = 0; k < nC; k++) {
    const col = TV_RGB[k % 3], lane = (k * 0.6180339 % 1) * (w + h) - h, s = (k * 0.37 % 1 + u) % 1;
    const tmin = Math.max(0, -lane) - tl - th, tmax = Math.min(h, w - lane) + th, t = tmax - s * (tmax - tmin);
    const X = lane + t, Y = t, gr = c.createLinearGradient(X, Y, X + tl, Y + tl);
    gr.addColorStop(0, col[1]);
    gr.addColorStop(0.15, col[0]);
    gr.addColorStop(1, "rgba(0,0,0,0)");
    c.strokeStyle = gr;
    c.lineWidth = th * (1 + k % 2 * 0.6);
    c.beginPath();
    c.moveTo(X, Y);
    c.lineTo(X + tl, Y + tl);
    c.stroke();
  }
  c.restore();
}
// логотип: центр (cx, cy), ширина lw; блик проходит по нему один раз за ролик
function tvLogoDraw(c, o, cx, cy, lw, u, glow) {
  const im = o.logo;
  if (!im) return;
  const ar = im.width / im.height, lh = lw / ar, m = Math.min(c.canvas.width, c.canvas.height);
  c.save();
  c.shadowColor = "rgba(120,190,255," + (0.35 + 0.25 * glow) + ")";
  c.shadowBlur = m * (0.02 + 0.02 * glow);
  c.drawImage(im, cx - lw / 2, cy - lh / 2, lw, lh);
  c.restore();
  const sh = u * 1.6 - 0.3;
  if (sh > -0.2 && sh < 1.2) {
    const lc = o.logoCan || (o.logoCan = document.createElement("canvas"));
    lc.width = Math.max(1, Math.ceil(lw));
    lc.height = Math.max(1, Math.ceil(lh));
    const g = lc.getContext("2d");
    g.drawImage(im, 0, 0, lc.width, lc.height);
    g.globalCompositeOperation = "source-atop";
    const gx = sh * lc.width, gg = g.createLinearGradient(gx - lc.width * 0.2, 0, gx + lc.width * 0.2, lc.height);
    gg.addColorStop(0, "rgba(255,255,255,0)");
    gg.addColorStop(0.5, "rgba(255,255,255,0.7)");
    gg.addColorStop(1, "rgba(255,255,255,0)");
    g.fillStyle = gg;
    g.fillRect(0, 0, lc.width, lc.height);
    c.save();
    c.globalCompositeOperation = "lighter";
    c.drawImage(lc, cx - lw / 2, cy - lh / 2, lw, lh);
    c.restore();
  }
}
const tvLogoW = (o, w, h, k) => {
  const ar = o.logo ? o.logo.width / o.logo.height : 1;
  return Math.min(w * k, h * k * ar);
};
// плазма: считаем в малом разрешении и растягиваем (быстро на любой маске)
function tvPlasma(c, w, h, u, o) {
  const pw = Math.max(16, Math.min(160, Math.round(w / 24))), ph = Math.max(9, Math.round(pw * h / w));
  const pc = o.plCan || (o.plCan = document.createElement("canvas"));
  pc.width = pw;
  pc.height = ph;
  const g = pc.getContext("2d"), id = g.createImageData(pw, ph), d = id.data, T = Math.PI * 2 * u;
  for (let y = 0; y < ph; y++) for (let x = 0; x < pw; x++) {
    const X = x / pw * 6, Y = y / ph * 6 * ph / pw * 1.8;
    const v = Math.sin(X + T) + Math.sin(Y * 1.3 - T) + Math.sin((X + Y) * 0.7 + T) + Math.sin(Math.hypot(X - 3, Y - 2) * 1.5 - T);
    const k = (y * pw + x) * 4;
    d[k] = 128 + 127 * Math.sin(v * Math.PI * 0.5);
    d[k + 1] = 128 + 127 * Math.sin(v * Math.PI * 0.5 + 2.1);
    d[k + 2] = 128 + 127 * Math.sin(v * Math.PI * 0.5 + 4.2);
    d[k + 3] = 255;
  }
  g.putImageData(id, 0, 0);
  c.save();
  c.imageSmoothingEnabled = true;
  c.imageSmoothingQuality = "high";
  c.globalCompositeOperation = "screen";
  c.globalAlpha = 0.8;
  c.drawImage(pc, 0, 0, w, h);
  c.restore();
}
// ---- 3.0.89: геометрия кабинетов маски: [{cx, cy, w, h, rot (°), c, r}] в пикселях маски, без выключенных
function tvCabs(st) {
  try {
    if (!st) return null;
    if (st.kind === "ring") {
      return ringGeom(st).list.filter((m) => !m.off).map((m) => ({ cx: m.x, cy: m.y, w: m.w, h: m.h, rot: m.rot || 0, c: m.i || 0, r: m.ri || 0 }));
    }
    if (st.kind && st.kind !== "led") return null;
    const g = grid(st), sh = cabShift(st), H = dims0(st)[1], off = new Set([...st.blackCabinets || [], ...shapeOff(st)]), out = [];
    for (let r = 0; r < st.cabRows; r++) for (let c = 0; c < st.cabCols; c++) {
      if (off.has(key(c, r))) continue;
      const w = g.xs[c + 1] - g.xs[c], h = g.ys[r + 1] - g.ys[r], x = g.xs[c] + sh.dx(c, r), y = H - g.ys[r + 1] - sh.dy(c, r);
      out.push({ cx: x + w / 2, cy: y + h / 2, w, h, rot: cabRotOf(st, c, r), c, r });
    }
    return out.length ? out : null;
  } catch (e) {
    return null;
  }
}
// 3.0.94: кабинеты общего поля и выходов мэппинга — точно там, где они нарисованы на PNG
// сетка ходов (c, r) по положению кабинетов: соседние маски на поле — соседи и для змейки
function tvRegrid(list) {
  if (!list || !list.length) return null;
  const med = (a) => a.slice().sort((x, y) => x - y)[a.length >> 1], cw = Math.max(1, med(list.map((q) => q.w))), ch = Math.max(1, med(list.map((q) => q.h)));
  // 3.0.94: ничего не выбрасываем — (c, r) только для порядка; змейка ходит по соседству кабинетов
  return list.map((q) => Object.assign({}, q, { c: Math.floor(q.cx / cw), r: Math.floor(q.cy / ch) }));
}
const tvRot = (x, y, deg) => {
  const a = deg * Math.PI / 180, ca = Math.cos(a), sa = Math.sin(a);
  return [x * ca - y * sa, x * sa + y * ca];
};
function tvFieldCabs(f) {
  try {
    const rs = fieldRects(f), b = fieldBBox(rs), out = [];
    if (!b) return null;
    for (const r of rs) {
      const cs = tvCabs(r.st);
      if (!cs) continue;
      const Cx = r.x - b.x + r.w / 2, Cy = r.y - b.y + r.h / 2;
      for (const q of cs) {
        const [dx, dy] = tvRot(q.cx - r.w0 / 2, q.cy - r.h0 / 2, r.rot);
        out.push({ cx: Cx + dx, cy: Cy + dy, w: q.w, h: q.h, rot: (q.rot || 0) + r.rot });
      }
    }
    return tvRegrid(out);
  } catch (e) {
    return null;
  }
}
function tvSrcCabs(key) {
  if (!key) return null;
  const id = key.slice(2);
  if (key[0] === "m") return tvCabs(project.screens.find((q) => q.uid === id));
  if (key[0] === "f") return tvFieldCabs(project.fields.find((q) => q.id === id));
  return null;
}
// слайс: центр входа → точный угол → масштаб → отражения → поворот → центр на выходе (как paintSlice)
function tvOutCabs(o, scr) {
  try {
    const out = [], cache = new Map();
    for (const sl of o.slices || []) {
      if (sl.scr !== scr.id || sl.on === false) continue;
      const key = sliceSrc(o, sl);
      if (!cache.has(key)) cache.set(key, tvSrcCabs(key));
      const cs = cache.get(key);
      if (!cs) continue;
      const [ow, oh] = sliceOutWH(sl), r90 = sl.rot === 90 || sl.rot === 270, dw = r90 ? oh : ow, dh = r90 ? ow : oh, sx = dw / sl.iw, sy = dh / sl.ih, ra = +sl.ra || 0;
      const icx = sl.ix + sl.iw / 2, icy = sl.iy + sl.ih / 2, ocx = sl.ox + ow / 2, ocy = sl.oy + oh / 2, flip = (sl.fh ? 1 : 0) + (sl.fv ? 1 : 0) === 1;
      for (const q of cs) {
        let [lx, ly] = tvRot(q.cx - icx, q.cy - icy, -ra), w = q.w, h = q.h;
        const qr = (q.rot || 0) - ra;
        if (Math.abs(qr % 90) < 0.01 || Math.abs(Math.abs(qr % 90) - 90) < 0.01) {
          // ровный кабинет: обрезаем по рамке входа (кусок кабинета на краю слайса — тоже кабинет, но только видимая часть)
          const sw = Math.round(qr / 90) % 2 ? h : w, shh = Math.round(qr / 90) % 2 ? w : h;
          const x0 = Math.max(lx - sw / 2, -sl.iw / 2), x1 = Math.min(lx + sw / 2, sl.iw / 2), y0 = Math.max(ly - shh / 2, -sl.ih / 2), y1 = Math.min(ly + shh / 2, sl.ih / 2);
          if (x1 - x0 < 1 || y1 - y0 < 1) continue;
          lx = (x0 + x1) / 2;
          ly = (y0 + y1) / 2;
          w = x1 - x0;
          h = y1 - y0;
          let px = lx * sx, py = ly * sy;
          if (sl.fh) px = -px;
          if (sl.fv) py = -py;
          const [rx, ry] = tvRot(px, py, sl.rot || 0);
          out.push({ cx: ocx + rx, cy: ocy + ry, w: r90 ? h * sy : w * sx, h: r90 ? w * sx : h * sy, rot: 0 });
        } else {
          if (Math.abs(lx) > sl.iw / 2 || Math.abs(ly) > sl.ih / 2) continue;
          let px = lx * sx, py = ly * sy;
          if (sl.fh) px = -px;
          if (sl.fv) py = -py;
          const [rx, ry] = tvRot(px, py, sl.rot || 0);
          out.push({ cx: ocx + rx, cy: ocy + ry, w: w * sx, h: h * sy, rot: (flip ? -qr : qr) + (sl.rot || 0) });
        }
      }
    }
    return tvRegrid(out);
  } catch (e) {
    return null;
  }
}
// геометрия для пункта ТЗ
function tvGeoCabs(g) {
  if (!g) return null;
  if (g.kind === "mask") return tvCabs(g.st);
  if (g.kind === "field") return tvFieldCabs(g.f);
  if (g.kind === "out") return tvOutCabs(g.m, g.scr);
  return null;
}
// нет геометрии (нарезка, проекция) — условные квадраты по экрану
function tvFakeCabs(w, h) {
  const m = Math.min(w, h), cs = Math.max(16, m / 5), nx = Math.max(1, Math.round(w / cs)), ny = Math.max(1, Math.round(h / cs)), cw = w / nx, ch = h / ny, out = [];
  for (let r = 0; r < ny; r++) for (let c = 0; c < nx; c++) out.push({ cx: (c + 0.5) * cw, cy: (r + 0.5) * ch, w: cw, h: ch, rot: 0, c, r });
  return out;
}
const tvHash = (n) => {
  const x = Math.sin(n * 12.9898 + 78.233) * 43758.5453;
  return x - Math.floor(x);
};
// порядок «змейкой»: по рядам сверху вниз, чётные — слева направо, нечётные — справа налево
function tvSnake(cabs) {
  const rows = [...new Set(cabs.map((q) => Math.round(q.cy)))].sort((a, b) => a - b), idx = new Map(rows.map((v, i) => [v, i]));
  return cabs.slice().sort((a, b) => {
    const ra = idx.get(Math.round(a.cy)), rb = idx.get(Math.round(b.cy));
    return ra - rb || (ra % 2 ? b.cx - a.cx : a.cx - b.cx);
  });
}
// путь прямоугольника кабинета (с поворотом) с масштабом и сдвигом
function tvCabPath(c, q, sx, sy, dx, dy, extraRot) {
  c.translate(q.cx + (dx || 0), q.cy + (dy || 0));
  c.rotate(((q.rot || 0) + (extraRot || 0)) * Math.PI / 180);
  c.scale(sx, sy);
  c.beginPath();
  c.rect(-q.w / 2, -q.h / 2, q.w, q.h);
}
// содержимое кабинета (кусок маски) в его локальных координатах
function tvCabImg(c, o, q) {
  if (o.bg) c.drawImage(o.bg, q.cx - q.w / 2, q.cy - q.h / 2, q.w, q.h, -q.w / 2, -q.h / 2, q.w, q.h);
  else {
    c.fillStyle = "#223";
    c.fillRect(-q.w / 2, -q.h / 2, q.w, q.h);
  }
}
// 4.6.7: генерации с техником — нужен значок VIDEO LAND на груди
const tvNeedLogo = (g) => g === "logocab" || g === "logocabtz" || g === "cabfall" || g === "fixer" || g === "barrels";
function tvHole(c, q) {
  c.save();
  tvCabPath(c, q, 1, 1);
  c.fillStyle = "#000";
  c.fill();
  c.restore();
}
const TV_BRAND = ["255,45,111", "20,224,122", "42,108,255"];
// ---- змейка: заранее просчитанные ходы (одинаково при каждом кодировании)
function tvSnakeSim(cabs, N, fps) {
  // 3.0.94: соседи — кабинеты с общей стороной (по реальной геометрии), а не по номеру столбца/ряда:
  // работает на поле, выходах мэппинга, с кабинетами разного размера; погашенных кабинетов просто нет в графе
  const n = cabs.length, at = new Map(), nb = cabs.map(() => []);
  const box = cabs.map((q) => {
    const sw = Math.round((q.rot || 0) / 90) % 2 ? q.h : q.w, sh = Math.round((q.rot || 0) / 90) % 2 ? q.w : q.h;
    return [q.cx - sw / 2, q.cy - sh / 2, q.cx + sw / 2, q.cy + sh / 2];
  });
  cabs.forEach((q, i) => at.set(String(i), q));
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
    const A = box[i], B = box[j];
    const tol = Math.max(2, Math.min(A[2] - A[0], A[3] - A[1], B[2] - B[0], B[3] - B[1]) * 0.08);
    const ovX = Math.min(A[2], B[2]) - Math.max(A[0], B[0]), ovY = Math.min(A[3], B[3]) - Math.max(A[1], B[1]);
    const gX = Math.max(A[0], B[0]) - Math.min(A[2], B[2]), gY = Math.max(A[1], B[1]) - Math.min(A[3], B[3]);
    const side = Math.abs(gX) <= tol && ovY >= 0.3 * Math.min(A[3] - A[1], B[3] - B[1]) || Math.abs(gY) <= tol && ovX >= 0.3 * Math.min(A[2] - A[0], B[2] - B[0]);
    if (side) {
      nb[i].push(j);
      nb[j].push(i);
    }
  }
  const every = Math.max(1, Math.round(fps / 5)), steps = Math.ceil(N / every) + 1, states = [];
  let seed = 1;
  const rnd = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  const mx = cabs.reduce((t, q) => t + q.cx, 0) / n, my = cabs.reduce((t, q) => t + q.cy, 0) / n;
  let mid = 0;
  cabs.forEach((q, i) => {
    if (Math.hypot(q.cx - mx, q.cy - my) < Math.hypot(cabs[mid].cx - mx, cabs[mid].cy - my)) mid = i;
  });
  const start = () => ({ body: [mid], grow: 2, dx: 1, dy: 0, score: 0, over: 0, food: -1 });
  const placeFood = (z) => {
    const free = [];
    for (let i = 0; i < n; i++) if (z.body.indexOf(i) < 0) free.push(i);
    z.food = free.length ? free[Math.floor(rnd() * free.length)] : -1;
  };
  const dir = (a, b) => {
    const dx = cabs[b].cx - cabs[a].cx, dy = cabs[b].cy - cabs[a].cy;
    return Math.abs(dx) >= Math.abs(dy) ? [Math.sign(dx), 0] : [0, Math.sign(dy)];
  };
  let z = start();
  placeFood(z);
  for (let t = 0; t < steps; t++) {
    states.push({ body: z.body.map(String), food: z.food >= 0 ? String(z.food) : null, score: z.score, over: z.over > 0, dx: z.dx, dy: z.dy });
    if (z.over) {
      if (--z.over === 0) {
        z = start();
        placeFood(z);
      }
      continue;
    }
    const head = z.body[0], block = new Set(z.body.slice(0, z.body.length - (z.grow ? 0 : 1)));
    let next = -1;
    if (z.food >= 0) {
      // путь к яблоку — обход в ширину по соседним кабинетам
      const prev = new Map([[head, -1]]), qu = [head];
      for (let qi = 0; qi < qu.length && !prev.has(z.food); qi++) {
        for (const k of nb[qu[qi]]) if (!block.has(k) && !prev.has(k)) {
          prev.set(k, qu[qi]);
          qu.push(k);
        }
      }
      if (prev.has(z.food)) {
        let k = z.food;
        while (prev.get(k) !== head) k = prev.get(k);
        next = k;
      }
    }
    if (next < 0) {
      // пути нет — любой свободный сосед, лучше прямо по ходу
      const free = nb[head].filter((k) => !block.has(k));
      const straight = (k) => {
        const d = dir(head, k);
        return d[0] === z.dx && d[1] === z.dy ? 1 : 0;
      };
      free.sort((a, b) => straight(b) - straight(a));
      next = free.length ? free[0] : -1;
    }
    if (next < 0) {
      z.over = 9; // заперлась — GAME OVER и заново
      continue;
    }
    const d = dir(head, next);
    z.dx = d[0];
    z.dy = d[1];
    z.body.unshift(next);
    if (next === z.food) {
      z.grow += 2;
      z.score += 10;
      placeFood(z);
    }
    if (z.grow > 0) z.grow--;
    else z.body.pop();
  }
  return { at, walls: [], every, states };
}
// 3.0.91: «по маске» — кабинет горит своим куском маски (свои цвета, номер, сетка), поверх ничего не заливаем
// a — яркость 0…1 над приглушённой маской; boost — дополнительное свечение
function tvLit(c, o, q, a, boost) {
  if (a <= 0.01) return;
  c.save();
  tvCabPath(c, q, 1, 1);
  c.clip();
  c.globalAlpha = Math.min(1, a);
  tvCabImg(c, o, q);
  // ярче, но своим цветом: маску поверх себя в режиме «сложение»
  let b2 = 0.6 + (boost || 0);
  c.globalCompositeOperation = "lighter";
  while (b2 > 0.01) {
    c.globalAlpha = Math.min(1, a) * Math.min(1, b2);
    tvCabImg(c, o, q);
    b2 -= 1;
  }
  // 3.1.8: мягкое белое осветление — на тёмной маске кабинет явно светится, цвет маски сохраняется
  c.globalAlpha = 1;
  c.fillStyle = "rgba(255,255,255," + (0.1 * Math.min(1, a) * Math.min(3.5, 0.6 + (boost || 0))).toFixed(3) + ")";
  c.fillRect(-q.w / 2 - 1, -q.h / 2 - 1, q.w + 2, q.h + 2);
  c.restore();
}
const TV_DIM = 0; // 3.1.3: маску не приглушаем
function tvCabPaint(c, w, h, u0, o, N, i) {
  const K = (sec) => tvK(o, N, sec), per = { cabchase: 0, cabmosaic: 8, cabwave: 6, cabfall: 10, fixer: 12, tetris: 14, domino: 7, barrels: 14, duck: 10 }[o.gen];
  const kk = per ? K(per) : tvSpdK(o, 1), rep = per || kk > 1, u = rep ? tvFr(u0 * kk) : u0, cyc = rep ? Math.floor(u0 * kk) : 0;
  const g = o.gen, cabs = o.cabs, n = cabs.length, m = Math.min(w, h), TAU = Math.PI * 2, lwid = Math.max(2, m * 0.006);
  // 3.1.3: маску не затемняем — генерация светлее на фоне маски
  const dimAll = () => {
    if (!TV_DIM) return;
    c.fillStyle = "rgba(0,0,0," + TV_DIM + ")";
    c.fillRect(0, 0, w, h);
  };
  if (g === "logocab" || g === "logocabtz") {
    // 3.0.96: значок VIDEO LAND (без надписи) появляется и гаснет в случайных кабинетах маски.
    // Маска своим цветом; кабинет со значком слегка подсвечен. События разложены по кругу ролика — стык без рывка
    const T = N / (o.fps || 25), M = Math.max(3, Math.round(T * 1.4 / TV_SLOW)), life = Math.min(0.9, 2.4 * TV_SLOW / T); // 4.6.19: втрое реже и дольше
    const ev = o.lcEv || (o.lcEv = (() => {
      let seed = 7;
      const rnd = () => (seed = seed * 16807 % 2147483647) / 2147483647, out = [], recent = [], keep = Math.min(n - 1, 6);
      for (let k = 0; k < M; k++) {
        let q = 0;
        for (let t = 0; t < 30; t++) {
          q = Math.floor(rnd() * n);
          if (recent.indexOf(q) < 0) break;
        }
        recent.push(q);
        if (recent.length > keep) recent.shift();
        out.push([(k + rnd() * 0.35) / M, q]);
      }
      return out;
    })());
    for (const e of ev) {
      const d = tvFr(u - e[0]);
      if (d >= life) continue;
      const p = d / life;
      let a = Math.max(0, Math.min(1, p / 0.3, (1 - p) / 0.3));
      a = a * a * (3 - 2 * a);
      const q = cabs[e[1]];
      if (!q) continue;
      // 3.1.8: значок на чёрной плашке во весь кабинет — не смешивается с номером кабинета
      c.save();
      tvCabPath(c, q, 1, 1);
      c.clip();
      c.globalAlpha = a;
      c.fillStyle = "#000";
      c.fillRect(-q.w / 2 - 1, -q.h / 2 - 1, q.w + 2, q.h + 2);
      if (o.logo) {
        const s2 = Math.min(q.w, q.h) * 0.82 * (0.9 + 0.1 * a);
        c.drawImage(o.logo, -s2 / 2, -s2 / 2, s2, s2);
      }
      c.restore();
    }
  } else if (g === "cabchase") {
    // обход змейкой: кабинеты маски загораются по очереди, хвост гаснет
    dimAll();
    const S = o.snake || (o.snake = tvSnake(cabs)), Tsec = N / (o.fps || 25), passes = Math.max(1, Math.round(Tsec * 5 / n / 2 / TV_SLOW)), trail = Math.max(3, n * 0.08);
    // 3.1.0: туда-обратно по маршруту (без перескока из конца в начало) — петля без рывка при любой длительности
    const ph = tvFr(u * passes), k = (1 - Math.abs(1 - 2 * ph)) * (n - 1);
    // 4.6.13: один кабинет — обходить нечего, поэтому он плавно мигает (раньше картинка стояла)
    if (n === 1) tvLit(c, o, S[0], 0.5 + 0.5 * Math.cos(TAU * tvFr(u * Math.max(2, Math.round(Tsec / TV_SLOW)))), 0);
    else for (let j = 0; j < n; j++) {
      const d = Math.abs(k - j);
      if (d > trail) continue;
      tvLit(c, o, S[j], 1 - d / trail, d < 1 ? 0.5 * (1 - d) : 0);
    }
  } else if (g === "cabmosaic") {
    // каждый кабинет маски мерцает в своём ритме
    dimAll();
    for (let j = 0; j < n; j++) {
      const f = 1 + Math.floor(tvHash(j + 99) * 2);
      tvLit(c, o, cabs[j], 0.5 + 0.5 * Math.sin(TAU * (u * f + tvHash(j + 7))), 0);
    }
  } else if (g === "cabwave") {
    // волна по кабинетам маски по диагонали
    dimAll();
    for (let j = 0; j < n; j++) {
      const q = cabs[j], p = (q.cx / w + q.cy / h) / 2, a2 = 0.5 + 0.5 * Math.cos(TAU * (u - p));
      tvLit(c, o, q, a2 * a2, a2 > 0.9 ? 0.35 : 0);
    }
  } else if (TV_GAMES.indexOf(g) >= 0) {
    tvGamePaint(c, w, h, u, o, cyc); // 4.6.7: игры по кабинетам
  } else if (g === "cabfall") {
    // 3.1.4: кабинеты выпадают, прибегает монтажник и ставит их на место
    // 4.6.6: в длинном ролике (от 10 с) через круг выбегает техник; в коротком кабинет встаёт на место сам
    const tech = N / (o.fps || 25) >= 9.5 && cyc % 2 === 0;
    const P = o.cf && o.cf.cyc === cyc && o.cf.tech === tech ? o.cf : o.cf = tvFallPlan(cabs, w, h, cyc, tech);
    tvFallDraw(c, o, P, u, w, h, m);
  } else if (g === "fixer") {
    const P = o.fx && o.fx.cyc === cyc ? o.fx : o.fx = tvFixPlan(cabs, w, h, cyc);
    tvFixDraw(c, o, P, u, w, h, i);
  } else if (g === "tanks") {
    tvTanksDraw(c, w, h, o, i, N);
  } else if (g === "tetris") {
    // кабинеты падают сверху и собирают экран снизу вверх; потом ряды вспыхивают и сгорают
    const S = o.tet || (o.tet = cabs.slice().sort((a, b) => b.cy - a.cy || a.cx - b.cx)), fillT = 0.75, fallD = Math.max(1, n * 0.06), k = Math.min(1, u / fillT) * (n + fallD); // 3.1.0: +время полёта — последний кабинет успевает сесть
    // 3.1.3: без чёрного фона — маска видна, падающие и уложенные кабинеты светятся ярче неё
    const flash = u > 0.8 && u < 0.9 ? 0.25 * (0.5 - 0.5 * Math.cos((u - 0.8) / 0.1 * TAU * 2)) : 0, gone = u >= 0.9 ? 0.5 - 0.5 * Math.cos(Math.PI * (u - 0.9) / 0.1) : 0;
    for (let j = 0; j < n; j++) {
      const q = S[j], f = k - j;
      if (f <= 0) continue;
      const land = Math.min(1, f / fallD), dy = -(1 - land * land) * (q.cy + q.h);
      c.save();
      tvCabPath(c, q, 1 - gone, 1 - gone, 0, dy, 0);
      c.clip();
      tvCabImg(c, o, q);
      c.globalCompositeOperation = "lighter";
      c.globalAlpha = land < 1 ? 0.9 : 0.45;
      tvCabImg(c, o, q);
      c.globalCompositeOperation = "source-over";
      c.globalAlpha = 1;
      if (flash) {
        c.fillStyle = "rgba(255,255,255," + 0.7 * flash + ")";
        c.fillRect(-q.w / 2, -q.h / 2, q.w, q.h);
      }
      c.restore();
      c.save();
      tvCabPath(c, q, 1 - gone, 1 - gone, 0, dy, 0);
      c.lineWidth = lwid;
      c.strokeStyle = "rgba(" + TV_BRAND[j % 3] + ",0.9)";
      c.stroke();
      c.restore();
    }
  } else if (g === "domino") {
    // волна переворачивает кабинеты: на обороте — цвет и номер; во второй половине — обратно
    for (let j = 0; j < n; j++) {
      // угол непрерывен по всему циклу: первая половина 0→π, вторая π→2π; каждый кабинет успевает довернуться
      const q = cabs[j], p = q.cx / w * 0.6 + q.cy / h * 0.15, uh = u < 0.5 ? u * 2 : (u - 0.5) * 2, ph = Math.min(1, Math.max(0, (uh * 1.8 - p * (0.8 / 0.75)) * 3)), ang = (u < 0.5 ? ph : 1 + ph) * Math.PI;
      const sx = Math.cos(ang), back = sx < 0;
      // 3.1.8: чисто, без полос и линий — узкая волна: кабинет вспыхивает «ребром», оборот мягко подсвечен;
      // номер кабинета на месте (картинка маски не сжимается и не зеркалится)
      const edge = Math.sin(ang % Math.PI), lit = (1 - sx) / 2 * 0.55 + edge * edge * 0.75;
      if (lit < 0.01) continue;
      tvLit(c, o, q, Math.min(1, lit), 0.4 + edge * 1.2);
    }
  } else if (g === "snakes") {
    tvSnakesDraw(c, w, h, o, i, N);
  } else if (g === "pacman") {
    tvPacDraw(c, w, h, o, i, N);
  } else if (g === "snake") {
    // змейка как в Nokia 3310 по сетке кабинетов: ищет путь к яблоку (обход в ширину), растёт; выключенные кабинеты — стены
    const st2 = o.snk || (o.snk = tvSnakeSim(cabs, N, tvSimFps(o)));
    const S2 = st2.states[Math.min(st2.states.length - 1, Math.floor(i / st2.every))];
    // 3.0.93: маска как есть (без затемнения); змейка — те же кабинеты маски, только заметно ярче
    const blinkOn = Math.floor(i / Math.max(1, Math.round(o.fps / 2))) % 2 === 0;
    const over = S2.over && Math.floor(i / Math.max(1, Math.round(o.fps / 5))) % 2 === 0;
    // игра не повторяется кадр в кадр — в начале и конце ролика змейка плавно проявляется и гаснет (стык без рывка)
    const F = Math.max(1, Math.round((o.fps || 25) * 0.8)), env = Math.max(0, Math.min(1, i / F, (N - 1 - i) / F));
    c.globalAlpha = env;
    if (S2.food && st2.at.get(S2.food)) tvLit(c, o, st2.at.get(S2.food), env, blinkOn ? 2.2 : 0.6);
    if (!over) S2.body.forEach((k, j) => {
      const q = st2.at.get(k);
      if (q) tvLit(c, o, q, env, j === 0 ? 3 : 2);
    });
    const hq = st2.at.get(S2.body[0]);
    if (hq && !over) {
      // глаз на голове — смотрит по ходу
      c.save();
      tvCabPath(c, hq, 1, 1);
      const er = Math.min(hq.w, hq.h) * 0.1;
      c.fillStyle = "rgba(255,255,255,0.95)";
      c.beginPath();
      c.arc(hq.w * 0.2 * S2.dx, -hq.h * 0.2 * (S2.dx ? 1 : 0) + hq.h * 0.2 * S2.dy, er, 0, Math.PI * 2);
      c.fill();
      c.restore();
    }
    const fs = Math.max(12, Math.round(m * 0.06)), fnt = typeof FONT !== "undefined" ? FONT : "sans-serif";
    c.save();
    c.shadowColor = "rgba(0,0,0,0.9)";
    c.shadowBlur = fs * 0.25;
    c.fillStyle = "#ffffff";
    c.font = "bold " + fs + "px " + fnt;
    c.textBaseline = "top";
    c.fillText(String(S2.score).padStart(4, "0"), fs * 0.5, fs * 0.4);
    // 3.1.16: надпись GAME OVER убрана — змейка просто начинает заново
    c.restore();
  }
}
// 3.0.92: скорость движения — в секундах, не «один цикл за ролик»: на 30 с так же спокойно, как на 5 с;
// число циклов за ролик целое — петля остаётся бесшовной
// 3.1.16: скорость — целое число кругов за ролик (петля без скачка): «Быстро» — вдвое больше кругов,
// «Медленно» — вдвое меньше, но не меньше одного (в коротком ролике медленнее одного круга нельзя)
// 4.6.19: общий множитель замедления генераций — оставлен 1 (замедлена только бегущая строка, у неё своя скорость)
const TV_SLOW = 1;
const tvSpdK = (o, b0) => {
  const sp = o && o.opt ? o.opt.spd : 1, b = Math.max(1, Math.round(b0 / TV_SLOW));
  return sp > 1 ? b * 2 : sp < 1 ? Math.max(1, Math.round(b / 2)) : b;
};
const tvK = (o, N, sec) => tvSpdK(o, Math.max(1, Math.round(N / (o.fps || 25) / sec)));
const tvFr = (x) => x - Math.floor(x);
// ---- 3.1.0: Pac-Man по кабинетам. Клетка = кабинет; соседи — кабинеты с общей стороной.
// Лабиринт: остов (случайный обход в глубину) + часть стыков открыта обратно — петли, как в игре.
// Закрытые стыки — синие стены. Pac-Man ест точки и энерджайзеры, 4 призрака со своими характерами
function tvCabNb(cabs) {
  const n = cabs.length, nb = cabs.map(() => []);
  const box = cabs.map((q) => {
    const r = Math.round((q.rot || 0) / 90) % 2, sw = r ? q.h : q.w, sh = r ? q.w : q.h;
    return [q.cx - sw / 2, q.cy - sh / 2, q.cx + sw / 2, q.cy + sh / 2];
  });
  const seg = [];
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
    const A = box[i], B = box[j];
    const tol = Math.max(2, Math.min(A[2] - A[0], A[3] - A[1], B[2] - B[0], B[3] - B[1]) * 0.08);
    const ovX = Math.min(A[2], B[2]) - Math.max(A[0], B[0]), ovY = Math.min(A[3], B[3]) - Math.max(A[1], B[1]);
    const gX = Math.max(A[0], B[0]) - Math.min(A[2], B[2]), gY = Math.max(A[1], B[1]) - Math.min(A[3], B[3]);
    let sgm = null;
    if (Math.abs(gX) <= tol && ovY >= 0.3 * Math.min(A[3] - A[1], B[3] - B[1])) {
      const x = A[2] <= B[0] + tol ? (A[2] + B[0]) / 2 : (B[2] + A[0]) / 2;
      sgm = [x, Math.max(A[1], B[1]), x, Math.min(A[3], B[3])];
    } else if (Math.abs(gY) <= tol && ovX >= 0.3 * Math.min(A[2] - A[0], B[2] - B[0])) {
      const y = A[3] <= B[1] + tol ? (A[3] + B[1]) / 2 : (B[3] + A[1]) / 2;
      sgm = [Math.max(A[0], B[0]), y, Math.min(A[2], B[2]), y];
    }
    if (sgm) {
      nb[i].push(j);
      nb[j].push(i);
      seg.push([i, j, sgm]);
    }
  }
  return { nb, box, seg };
}
function tvPacSim(cabs, N, fps) {
  const n = cabs.length, G = tvCabNb(cabs);
  let seed = 3;
  const rnd = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  // лабиринт
  const key = (a, b) => a < b ? a + "_" + b : b + "_" + a, open = new Set(), seen = new Uint8Array(n);
  for (let s0 = 0; s0 < n; s0++) {
    if (seen[s0]) continue;
    const st = [s0];
    seen[s0] = 1;
    while (st.length) {
      const v = st[st.length - 1], fr = G.nb[v].filter((k) => !seen[k]);
      if (!fr.length) {
        st.pop();
        continue;
      }
      const k = fr[Math.floor(rnd() * fr.length)];
      seen[k] = 1;
      open.add(key(v, k));
      st.push(k);
    }
  }
  for (const [a, b] of G.seg) if (!open.has(key(a, b)) && rnd() < 0.45) open.add(key(a, b));
  // тупики раскрываем — у Pac-Man в лабиринте тупиков нет
  for (let v = 0; v < n; v++) {
    const on = G.nb[v].filter((k) => open.has(key(v, k)));
    if (on.length === 1) {
      const cl = G.nb[v].filter((k) => !open.has(key(v, k)));
      if (cl.length) open.add(key(v, cl[Math.floor(rnd() * cl.length)]));
    }
  }
  const nb = G.nb.map((l, v) => l.filter((k) => open.has(key(v, k))));
  const walls = G.seg.filter(([a, b]) => !open.has(key(a, b))).map((x) => x[2]);
  // внешние стены: стороны кабинета без соседа
  const outer = [];
  G.box.forEach((B, v) => {
    const side = (t) => G.nb[v].some((k) => {
      const C = G.box[k];
      return t === 0 ? C[3] <= B[1] + 2 && C[3] >= B[1] - 2 + 0 * 0 || Math.abs(C[3] - B[1]) < (B[3] - B[1]) * 0.1 : t === 1 ? Math.abs(C[1] - B[3]) < (B[3] - B[1]) * 0.1 : t === 2 ? Math.abs(C[2] - B[0]) < (B[2] - B[0]) * 0.1 : Math.abs(C[0] - B[2]) < (B[2] - B[0]) * 0.1;
    });
    if (!side(0)) outer.push([B[0], B[1], B[2], B[1]]);
    if (!side(1)) outer.push([B[0], B[3], B[2], B[3]]);
    if (!side(2)) outer.push([B[0], B[1], B[0], B[3]]);
    if (!side(3)) outer.push([B[2], B[1], B[2], B[3]]);
  });
  const xs = cabs.map((q) => q.cx), ys = cabs.map((q) => q.cy), X0 = Math.min.apply(null, xs), X1 = Math.max.apply(null, xs), Y0 = Math.min.apply(null, ys), Y1 = Math.max.apply(null, ys);
  const near = (x, y, skip) => {
    let b = -1, bd = 1e18;
    for (let v = 0; v < n; v++) {
      if (skip && skip.indexOf(v) >= 0) continue;
      const d = (cabs[v].cx - x) * (cabs[v].cx - x) + (cabs[v].cy - y) * (cabs[v].cy - y);
      if (d < bd) {
        bd = d;
        b = v;
      }
    }
    return b;
  };
  const home = near((X0 + X1) / 2, Y0 + (Y1 - Y0) * 0.4);
  // 4.6.13: один кабинет — Пакману некуда встать отдельно от «домика», стартует там же (раньше генерация падала)
  let pacStart = near((X0 + X1) / 2, Y0 + (Y1 - Y0) * 0.8, [home]);
  if (pacStart < 0) pacStart = home;
  const powerAt = [near(X0, Y0), near(X1, Y0), near(X0, Y1), near(X1, Y1)].filter((v, i2, a) => a.indexOf(v) === i2 && v !== home && v !== pacStart);
  const bfs = (from, ok) => {
    const prev = new Int32Array(n).fill(-2), d = new Int32Array(n).fill(-1), qu = from >= 0 && from < n ? [from] : [];
    if (!qu.length) return { prev, d };
    prev[from] = -1;
    d[from] = 0;
    for (let qi = 0; qi < qu.length; qi++) for (const k of nb[qu[qi]]) if (prev[k] === -2 && (!ok || ok(k))) {
      prev[k] = qu[qi];
      d[k] = d[qu[qi]] + 1;
      qu.push(k);
    }
    return { prev, d };
  };
  const firstStep = (r, from, to) => {
    if (r.prev[to] === -2 || to === from) return -1;
    let k = to;
    while (r.prev[k] !== from) k = r.prev[k];
    return k;
  };
  const dirOf = (a, b) => {
    const dx = cabs[b].cx - cabs[a].cx, dy = cabs[b].cy - cabs[a].cy;
    return Math.abs(dx) >= Math.abs(dy) ? [Math.sign(dx), 0] : [0, Math.sign(dy)];
  };
  const every = Math.max(1, Math.round(fps / 5)), sps = fps / every, steps = Math.ceil(N / every) + 2, states = [];
  const SEC = (s) => Math.max(1, Math.round(s * sps));
  const NAMES = ["blinky", "pinky", "inky", "clyde"];
  const freshDots = () => {
    const d = new Uint8Array(n);
    for (let v = 0; v < n; v++) d[v] = v === home || v === pacStart ? 0 : 1;
    for (const v of powerAt) d[v] = 2;
    return d;
  };
  const S = { score: 0, lives: 3, dots: freshDots(), phase: "ready", pt: SEC(1.6), fright: 0, chain: 0, pops: [], pac: pacStart, pdir: [-1, 0], t: 0 };
  const resetActors = () => {
    S.pac = pacStart;
    S.pdir = [-1, 0];
    S.gh = NAMES.map((nm, gi) => ({ nm, c: home, mode: gi === 0 ? "chase" : "house", out: gi * SEC(2.2), last: -1, dir: [0, -1] }));
    S.fright = 0;
  };
  resetActors();
  for (let t = 0; t < steps; t++) {
    S.t = t;
    states.push({ pac: S.pac, pdir: S.pdir.slice(), gh: S.gh.map((g2) => ({ nm: g2.nm, c: g2.c, mode: g2.mode, dir: g2.dir.slice() })), dots: S.dots.slice(), score: S.score, lives: S.lives, phase: S.phase, pt: S.pt, fright: S.fright, pops: S.pops.map((p) => p.slice()) });
    S.pops = S.pops.filter((p) => --p[2] > 0);
    if (S.phase !== "play") {
      if (--S.pt > 0) continue;
      if (S.phase === "dying") {
        if (--S.lives <= 0) {
          S.phase = "over";
          S.pt = SEC(2);
          continue;
        }
        resetActors();
      } else if (S.phase === "over") {
        S.lives = 3;
        S.score = 0;
        S.dots = freshDots();
        resetActors();
      } else if (S.phase === "clear") {
        S.dots = freshDots();
        resetActors();
      }
      if (S.phase !== "ready") {
        S.phase = "ready";
        S.pt = SEC(1.2);
        continue;
      }
      S.phase = "play";
    }
    // ---- Pac-Man
    const active = S.gh.filter((g2) => g2.mode === "chase"), danger = new Set();
    for (const g2 of active) {
      danger.add(g2.c);
      for (const k of nb[g2.c]) danger.add(k);
    }
    let next = -1;
    if (S.fright > SEC(1)) {
      const r = bfs(S.pac);
      let best = -1;
      for (const g2 of S.gh) if (g2.mode === "fright" && r.d[g2.c] >= 0 && r.d[g2.c] <= 7 && (best < 0 || r.d[g2.c] < r.d[best])) best = g2.c;
      if (best >= 0) next = firstStep(r, S.pac, best);
    }
    if (next < 0) {
      const threat = active.some((g2) => {
        const r0 = bfs(S.pac);
        return r0.d[g2.c] >= 0 && r0.d[g2.c] <= 3;
      });
      for (const safe of [true, false]) {
        const r = bfs(S.pac, safe ? (k) => !danger.has(k) : null);
        let best = -1, bd = 1e9;
        for (let v = 0; v < n; v++) if (S.dots[v] && r.d[v] > 0) {
          const dd = r.d[v] - (threat && S.dots[v] === 2 ? 6 : 0);
          if (dd < bd) {
            bd = dd;
            best = v;
          }
        }
        if (best >= 0) {
          next = firstStep(r, S.pac, best);
          break;
        }
      }
    }
    if (next < 0) {
      // убегать: сосед, дальше всего от призраков
      let bd = -1;
      for (const k of nb[S.pac]) {
        const d2 = Math.min.apply(null, active.map((g2) => Math.hypot(cabs[k].cx - cabs[g2.c].cx, cabs[k].cy - cabs[g2.c].cy)).concat([1e9]));
        if (d2 > bd) {
          bd = d2;
          next = k;
        }
      }
    }
    const pacFrom = S.pac;
    if (next >= 0) {
      S.pdir = dirOf(S.pac, next);
      S.pac = next;
    }
    if (S.dots[S.pac]) {
      if (S.dots[S.pac] === 2) {
        S.score += 50;
        S.fright = SEC(6);
        S.chain = 0;
        for (const g2 of S.gh) if (g2.mode === "chase") {
          g2.mode = "fright";
          g2.last = -1; // разворот, как в игре
        }
      } else S.score += 10;
      S.dots[S.pac] = 0;
    }
    if (S.fright > 0 && --S.fright === 0) for (const g2 of S.gh) if (g2.mode === "fright") g2.mode = "chase";
    // ---- призраки
    const rp = bfs(S.pac);
    S.gh.forEach((g2, gi) => {
      const from = g2.c;
      if (g2.mode === "house") {
        if (t >= g2.out) g2.mode = "chase"; // как в игре: вернувшийся домой призрак выходит уже не синим
        g2.from = from;
        return;
      }
      const moveNow = g2.mode === "eyes" ? true : g2.mode === "fright" ? t % 2 === 0 : t % 6 !== 5;
      if (moveNow) {
        let cand = nb[g2.c].filter((k) => k !== g2.last);
        if (!cand.length) cand = nb[g2.c].slice();
        let to = -1;
        if (g2.mode === "eyes") {
          const r = bfs(g2.c);
          to = firstStep(r, g2.c, home);
          if (to < 0) {
            g2.mode = "house";
            g2.out = t + SEC(1);
          }
        } else if (g2.mode === "fright") to = cand[Math.floor(rnd() * cand.length)];
        else {
          // цель: Blinky — сам Pac-Man; Pinky — на 2 клетки впереди; Inky — то гонится, то бродит; Clyde — близко пугается и уходит в угол
          let tx = cabs[S.pac].cx, ty = cabs[S.pac].cy;
          const cw = Math.max(cabs[S.pac].w, cabs[S.pac].h);
          if (g2.nm === "pinky") {
            tx += S.pdir[0] * cw * 2.5;
            ty += S.pdir[1] * cw * 2.5;
          } else if (g2.nm === "inky" && rnd() < 0.35) {
            tx = X0 + rnd() * (X1 - X0);
            ty = Y0 + rnd() * (Y1 - Y0);
          } else if (g2.nm === "clyde" && rp.d[g2.c] >= 0 && rp.d[g2.c] < 4) {
            tx = X0;
            ty = Y1;
          }
          let bd = 1e18;
          for (const k of cand) {
            const d2 = Math.hypot(cabs[k].cx - tx, cabs[k].cy - ty);
            if (d2 < bd) {
              bd = d2;
              to = k;
            }
          }
        }
        if (to >= 0) {
          g2.dir = dirOf(g2.c, to);
          g2.last = g2.c;
          g2.c = to;
        }
      }
      g2.from = from;
    });
    // ---- встречи (та же клетка или разминулись навстречу)
    for (const g2 of S.gh) {
      if (g2.mode === "house" || g2.mode === "eyes") continue;
      const hit = g2.c === S.pac || g2.c === pacFrom && g2.from === S.pac;
      if (!hit) continue;
      if (g2.mode === "fright") {
        const pts = 200 << Math.min(3, S.chain++);
        S.score += pts;
        S.pops.push([g2.c, pts, SEC(1)]);
        g2.mode = "eyes";
      } else if (S.phase === "play") {
        S.phase = "dying";
        S.pt = SEC(1.8);
      }
    }
    if (S.phase === "play" && !S.dots.some((d) => d)) {
      S.phase = "clear";
      S.pt = SEC(1.8);
    }
  }
  return { every, states, walls, outer, home, nb };
}
function tvGhost(c, x, y, r, col, dir, mode, wob, flashW) {
  // привидение как в игре: купол, юбка с «зубцами», глаза смотрят по ходу
  const body = mode === "fright" ? flashW ? "#ffffff" : "#2121ff" : col;
  if (mode !== "eyes") {
    c.fillStyle = body;
    c.beginPath();
    c.arc(x, y - r * 0.15, r, Math.PI, 0);
    const bot = y + r * 0.85, z = 4, zw = 2 * r / z;
    c.lineTo(x + r, bot);
    for (let k = 0; k < z; k++) {
      const x1 = x + r - k * zw;
      c.lineTo(x1 - zw * (wob ? 0.25 : 0.5), bot - r * 0.28);
      c.lineTo(x1 - zw, bot);
    }
    c.closePath();
    c.fill();
  }
  if (mode === "fright") {
    // испуганное лицо: точки-глаза и волнистый рот
    c.fillStyle = flashW ? "#ff0000" : "#ffb8ae";
    for (const sx of [-1, 1]) {
      c.beginPath();
      c.arc(x + sx * r * 0.32, y - r * 0.25, r * 0.12, 0, Math.PI * 2);
      c.fill();
    }
    c.strokeStyle = c.fillStyle;
    c.lineWidth = r * 0.1;
    c.beginPath();
    for (let k = 0; k <= 6; k++) c.lineTo(x - r * 0.55 + k * r * 0.183, y + r * 0.3 + (k % 2 ? -1 : 1) * r * 0.09);
    c.stroke();
    return;
  }
  for (const sx of [-1, 1]) {
    const ex = x + sx * r * 0.36, ey = y - r * 0.25;
    c.fillStyle = "#ffffff";
    c.beginPath();
    c.ellipse(ex + dir[0] * r * 0.06, ey + dir[1] * r * 0.06, r * 0.26, r * 0.32, 0, 0, Math.PI * 2);
    c.fill();
    c.fillStyle = "#2121ff";
    c.beginPath();
    c.arc(ex + dir[0] * r * 0.15, ey + dir[1] * r * 0.17, r * 0.14, 0, Math.PI * 2);
    c.fill();
  }
}
function tvPacDraw(c, w, h, o, i, N) {
  const cabs = o.cabs, P = o.pac || (o.pac = tvPacSim(cabs, N, tvSimFps(o))), ev = P.every;
  const k = Math.min(P.states.length - 2, Math.floor(i / ev)), f = i % ev / ev, A = P.states[k], B = P.states[k + 1];
  const m = Math.min(w, h), fps = o.fps || 25, sec = i / fps;
  // в начале и в конце ролика игра плавно проявляется/гаснет — стык петли без рывка
  const F = Math.max(1, Math.round(fps * 0.8)), env = Math.max(0, Math.min(1, i / F, (N - 1 - i) / F));
  const adj = (a, b) => a === b || P.nb[a].indexOf(b) >= 0;
  const pos = (a, b) => {
    const qa = cabs[a], qb = cabs[b];
    if (!adj(a, b)) return [qa.cx, qa.cy, Math.min(qa.w, qa.h)];
    return [qa.cx + (qb.cx - qa.cx) * f, qa.cy + (qb.cy - qa.cy) * f, Math.min(qa.w, qa.h) + (Math.min(qb.w, qb.h) - Math.min(qa.w, qa.h)) * f];
  };
  c.save();
  c.globalAlpha = env;
  // как в игре: тёмный лабиринт (маска видна), синие стены
  // 3.1.3: маску не затемняем
  const cell = cabs.reduce((s2, q) => s2 + Math.min(q.w, q.h), 0) / cabs.length;
  const flashMaze = A.phase === "clear" && Math.floor(sec * 4) % 2 === 0;
  c.strokeStyle = flashMaze ? "#ffffff" : "#2121ff";
  c.lineCap = "round";
  c.shadowColor = flashMaze ? "#ffffff" : "#3a3aff";
  c.shadowBlur = cell * 0.08;
  c.lineWidth = Math.max(2, cell * 0.07);
  c.beginPath();
  for (const sg of P.walls) {
    c.moveTo(sg[0], sg[1]);
    c.lineTo(sg[2], sg[3]);
  }
  c.stroke();
  c.lineWidth = Math.max(3, cell * 0.1);
  c.beginPath();
  for (const sg of P.outer) {
    c.moveTo(sg[0], sg[1]);
    c.lineTo(sg[2], sg[3]);
  }
  c.stroke();
  c.shadowBlur = 0;
  // точки и энерджайзеры (мигают)
  const blink = Math.floor(sec * 4) % 2 === 0;
  // 3.1.3: точки крупнее; номер кабинета виден на точке
  for (let v = 0; v < cabs.length; v++) {
    const d = A.dots[v];
    if (!d || d === 2 && !blink && A.phase === "play") continue;
    const q = cabs[v], r = Math.min(q.w, q.h) * (d === 2 ? 0.34 : 0.24);
    // 3.1.5: «светлее из двух» — тёмный фон под точкой становится оранжевым, а всё светлое
    // (номер кабинета, крупные надписи маски, линии) остаётся как есть и не искажается
    c.save();
    c.beginPath();
    c.arc(q.cx, q.cy, r, 0, Math.PI * 2);
    c.globalCompositeOperation = "lighten";
    c.fillStyle = "#e8782a";
    c.fill();
    if (o.bg) {
      // светлые цифры номера внутри точки ярче (тёмный фон добавляет почти ничего, белое остаётся белым)
      c.clip();
      c.globalCompositeOperation = "lighter";
      c.globalAlpha = 0.9 * env; // вместе с плавным появлением/исчезновением игры — петля без рывка
      c.drawImage(o.bg, 0, 0, w, h);
    }
    c.restore();
  }
  // призраки
  const wob = Math.floor(sec * 7) % 2 === 0, COL = { blinky: "#ff0000", pinky: "#ffb8ff", inky: "#00ffff", clyde: "#ffb852" };
  const showGhosts = A.phase === "play" || A.phase === "ready" || A.phase === "dying" && A.pt > Math.round(1.2 * fps / ev);
  if (showGhosts) A.gh.forEach((g2, gi) => {
    const g3 = B.gh[gi], [x, y, sz] = A.phase === "play" ? pos(g2.c, g3.c) : pos(g2.c, g2.c);
    const off = g2.mode === "house" ? (gi - 1.5) * sz * 0.18 : 0;
    const flashW = g2.mode === "fright" && A.fright < Math.round(2 * fps / ev) && Math.floor(sec * 5) % 2 === 0;
    tvGhost(c, x + off, y, sz * 0.36, COL[g2.nm], g3 && A.phase === "play" ? g3.dir : g2.dir, g2.mode, wob, flashW);
  });
  // Pac-Man: рот чавкает по ходу; при смерти раскрывается и исчезает
  const [px, py, psz] = A.phase === "play" ? pos(A.pac, B.pac) : pos(A.pac, A.pac), pr = psz * 0.4;
  const dir = A.phase === "play" ? B.pdir : A.pdir, ang = Math.atan2(dir[1], dir[0]);
  c.fillStyle = "#ffff00";
  if (A.phase === "dying") {
    const tot = Math.round(1.8 * fps / ev), done = 1 - (A.pt - f) / tot;
    const dd = Math.max(0, Math.min(1, (done - 0.3) / 0.6));
    if (dd < 1) {
      c.beginPath();
      c.moveTo(px, py);
      c.arc(px, py, pr, -Math.PI / 2 + dd * Math.PI, -Math.PI / 2 - dd * Math.PI + Math.PI * 2);
      c.closePath();
      c.fill();
    } else if (done < 1) {
      c.strokeStyle = "#ffff00";
      c.lineWidth = pr * 0.12;
      for (let k2 = 0; k2 < 8; k2++) {
        const a2 = k2 * Math.PI / 4;
        c.beginPath();
        c.moveTo(px + Math.cos(a2) * pr * 0.4, py + Math.sin(a2) * pr * 0.4);
        c.lineTo(px + Math.cos(a2) * pr * 0.8, py + Math.sin(a2) * pr * 0.8);
        c.stroke();
      }
    }
  } else if (A.phase !== "over" && A.phase !== "clear" || A.phase === "clear") {
    const mo = A.phase === "play" ? 0.04 + 0.36 * Math.abs(Math.sin(Math.PI * (k + f))) : 0.2;
    c.beginPath();
    c.moveTo(px, py);
    c.arc(px, py, pr, ang + mo * Math.PI / 2 * 1.6, ang - mo * Math.PI / 2 * 1.6 + Math.PI * 2);
    c.closePath();
    c.fill();
  }
  // очки за призрака
  const fs = Math.max(12, Math.round(m * 0.055)), fnt = typeof FONT !== "undefined" ? FONT : "sans-serif";
  c.textAlign = "center";
  c.textBaseline = "middle";
  for (const p of A.pops) {
    const q = cabs[p[0]];
    c.fillStyle = "#00ffff";
    c.font = "bold " + Math.round(Math.min(q.w, q.h) * 0.32) + "px " + fnt;
    c.fillText(String(p[1]), q.cx, q.cy);
  }
  // счёт, жизни, READY! / GAME OVER
  c.shadowColor = "rgba(0,0,0,0.9)";
  c.shadowBlur = fs * 0.25;
  c.textAlign = "left";
  c.textBaseline = "top";
  c.fillStyle = "#ffffff";
  c.font = "bold " + Math.round(fs * 0.7) + "px " + fnt;
  c.fillText("1UP", fs * 0.5, fs * 0.3);
  c.font = "bold " + fs + "px " + fnt;
  c.fillText(String(A.score).padStart(2, "0"), fs * 0.5, fs * 1.05);
  c.fillStyle = "#ffff00";
  for (let l = 0; l < A.lives - 1; l++) {
    const lx = fs * (1 + l * 1.3), ly = h - fs * 0.9;
    c.beginPath();
    c.moveTo(lx, ly);
    c.arc(lx, ly, fs * 0.5, Math.PI + 0.6, Math.PI - 0.6 + Math.PI * 2);
    c.closePath();
    c.fill();
  }
  c.textAlign = "center";
  c.textBaseline = "middle";
  const hc = cabs[P.home];
  if (A.phase === "ready") {
    c.fillStyle = "#ffff00";
    c.font = "bold " + Math.round(fs * 1.2) + "px " + fnt;
    c.fillText("READY!", hc.cx, tvClearY(o, hc.cx, hc.cy + Math.min(hc.w, hc.h) * 0.9, c.measureText("READY!").width, fs * 1.2, h));
  } else if (A.phase === "over") {
    // 3.1.16: надпись GAME OVER убрана
  }
  c.restore();
}
// ---- 3.1.3: несколько змеек сразу. Каждая — к ближайшему яблоку обходом в ширину по соседним кабинетам,
// чужие и своё тело — препятствия; заперлась — растворяется и появляется в свободном месте
function tvSnakesSim(cabs, N, fps, K) {
  const n = cabs.length, nb = tvCabNb(cabs).nb, every = Math.max(1, Math.round(fps / 5)), steps = Math.ceil(N / every) + 1, states = [];
  let seed = 11;
  const rnd = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  const occ = (sn, skipTailOf) => {
    const o2 = new Set();
    sn.forEach((z, zi) => {
      if (z.dead) return;
      const keepTail = zi === skipTailOf ? 1 : 0;
      z.body.slice(0, z.body.length - (z.grow || keepTail === 0 ? 0 : 1)).forEach((v) => o2.add(v));
    });
    return o2;
  };
  const freeCell = (o2) => {
    const fr = [];
    for (let v = 0; v < n; v++) if (!o2.has(v)) fr.push(v);
    return fr.length ? fr[Math.floor(rnd() * fr.length)] : -1;
  };
  const Kn = Math.max(1, Math.min(K, Math.floor(n / 8)));
  const sn = [], foods = [];
  for (let k = 0; k < Kn; k++) {
    const st = freeCell(occ(sn));
    sn.push({ body: [st], grow: 2, dx: 1, dy: 0, dead: 0 });
  }
  const placeFood = () => {
    const o2 = occ(sn);
    foods.forEach((f) => o2.add(f));
    const f = freeCell(o2);
    if (f >= 0) foods.push(f);
  };
  for (let k = 0; k < Kn + 1; k++) placeFood();
  const dir = (a, b) => {
    const dx = cabs[b].cx - cabs[a].cx, dy = cabs[b].cy - cabs[a].cy;
    return Math.abs(dx) >= Math.abs(dy) ? [Math.sign(dx), 0] : [0, Math.sign(dy)];
  };
  for (let t = 0; t < steps; t++) {
    states.push({ sn: sn.map((z) => ({ body: z.body.slice(), dx: z.dx, dy: z.dy, dead: z.dead })), foods: foods.slice() });
    sn.forEach((z, zi) => {
      if (z.dead) {
        if (--z.dead === 0) {
          const st = freeCell(occ(sn));
          if (st >= 0) {
            z.body = [st];
            z.grow = 2;
          } else z.dead = 3;
        }
        return;
      }
      const block = occ(sn, zi), head = z.body[0];
      let next = -1;
      const prev = new Map([[head, -1]]), qu = [head];
      let hit = -1;
      for (let qi = 0; qi < qu.length && hit < 0; qi++) for (const k of nb[qu[qi]]) if (!block.has(k) && !prev.has(k)) {
        prev.set(k, qu[qi]);
        qu.push(k);
        if (foods.indexOf(k) >= 0) {
          hit = k;
          break;
        }
      }
      if (hit >= 0) {
        let k = hit;
        while (prev.get(k) !== head) k = prev.get(k);
        next = k;
      } else {
        const fr = nb[head].filter((k) => !block.has(k));
        fr.sort((a, b) => {
          const da = dir(head, a), db = dir(head, b);
          return (db[0] === z.dx && db[1] === z.dy) - (da[0] === z.dx && da[1] === z.dy);
        });
        next = fr.length ? fr[0] : -1;
      }
      if (next < 0) {
        z.dead = 6; // заперлась — растворяется
        z.body = [];
        return;
      }
      const d = dir(head, next);
      z.dx = d[0];
      z.dy = d[1];
      z.body.unshift(next);
      const fi = foods.indexOf(next);
      if (fi >= 0) {
        foods.splice(fi, 1);
        z.grow += 2;
        placeFood();
      }
      if (z.grow > 0) z.grow--;
      else z.body.pop();
      if (z.body.length > Math.max(6, n / (Kn * 3))) z.body.pop(); // не разрастаться на весь экран
    });
  }
  return { every, states };
}
const TV_SNK_COL = ["rgba(40,255,60,0.6)", "rgba(255,220,0,0.6)", "rgba(255,40,200,0.6)", "rgba(255,110,0,0.6)", "rgba(0,230,255,0.6)", "rgba(170,110,255,0.6)"];
function tvSnakesDraw(c, w, h, o, i, N) {
  const cabs = o.cabs, P = o.snks || (o.snks = tvSnakesSim(cabs, N, tvSimFps(o), tvO(o).cnt < 1 ? 2 : tvO(o).cnt > 1 ? 7 : 4));
  const S2 = P.states[Math.min(P.states.length - 1, Math.floor(i / P.every))];
  const F = Math.max(1, Math.round((o.fps || 25) * 0.8)), env = Math.max(0, Math.min(1, i / F, (N - 1 - i) / F));
  if (env <= 0) return;
  // 4.6.19: один кабинет — змейкам ползти некуда, кабинет плавно мигает (картинка не стоит)
  if (cabs.length === 1) return void tvLit(c, o, cabs[0], env * (0.5 + 0.5 * Math.cos(Math.PI * 2 * tvFr(i / N * Math.max(2, Math.round(N / (o.fps || 25) / TV_SLOW))))), 2);
  const blinkOn = Math.floor(i / Math.max(1, Math.round((o.fps || 25) / 2))) % 2 === 0;
  for (const f of S2.foods) tvLit(c, o, cabs[f], env, blinkOn ? 2.2 : 0.6);
  S2.sn.forEach((z, zi) => {
    z.body.forEach((v, j) => {
      const q = cabs[v];
      tvLit(c, o, q, env, j === 0 ? 3 : 2);
      c.save();
      tvCabPath(c, q, 1, 1);
      c.globalCompositeOperation = "lighter";
      c.globalAlpha = env;
      c.fillStyle = TV_SNK_COL[zi % TV_SNK_COL.length];
      c.fill();
      c.restore();
    });
    const hq = z.body.length ? cabs[z.body[0]] : null;
    if (hq) {
      c.save();
      tvCabPath(c, hq, 1, 1);
      c.globalAlpha = env;
      const er = Math.min(hq.w, hq.h) * 0.1;
      c.fillStyle = "rgba(255,255,255,0.95)";
      c.beginPath();
      c.arc(hq.w * 0.2 * z.dx, -hq.h * 0.2 * (z.dx ? 1 : 0) + hq.h * 0.2 * z.dy, er, 0, Math.PI * 2);
      c.fill();
      c.restore();
    }
  });
}
// ======== 3.1.4: монтажник (свой персонаж), «Кабинет выпал» с ремонтом, «Ремонтник», «Танчики» ========
// монтажник: каска, жилет со светоотражающей полосой, ботинки. x — центр, fy — уровень ног, H — рост, face — ±1
function tvWorker(c, x, fy, H, face, pose, ph, logo) {
  c.save();
  c.translate(x, fy);
  if (pose === "panic") {
    // качает головой и подпрыгивает от ужаса
    c.translate(0, -Math.abs(Math.sin(ph * 0.5)) * H * 0.04);
    c.rotate(Math.sin(ph * 0.5) * 0.07);
  }
  c.scale(face || 1, 1);
  // 3.1.8: мягкий светлый ореол — фигура читается на тёмной маске
  c.shadowColor = "rgba(255,255,255,0.55)";
  c.shadowBlur = Math.max(2, H * 0.025);
  c.lineCap = "round";
  c.lineJoin = "round";
  const lw = H * 0.085, hip = -0.4 * H, sh = -0.68 * H;
  const run = pose === "run" || pose === "carry" || pose === "climb" || pose === "swordrun", sw = run ? Math.sin(ph) * (pose === "climb" ? 0.45 : 1) : 0;
  // ноги
  c.strokeStyle = "#5d6573";
  c.lineWidth = lw;
  const leg = (a, tuck) => {
    const kx = Math.sin(a) * 0.2 * H, ky = hip + 0.2 * H * (tuck ? 0.7 : 1), fx2 = Math.sin(a * 1.2) * 0.26 * H, fy2 = tuck ? hip + 0.3 * H : 0;
    c.beginPath();
    c.moveTo(0, hip);
    c.lineTo(kx + (tuck ? 0.08 * H : 0), ky);
    c.lineTo(fx2 + (tuck ? 0.02 * H : 0), fy2 - lw * 0.4);
    c.stroke();
    c.fillStyle = "#3a2414";
    c.fillRect(fx2 - lw * 0.5 + (tuck ? 0.02 * H : 0), fy2 - lw * 0.75, lw * 1.6, lw * 0.75);
  };
  const tuck = pose === "jump";
  leg(run ? sw * 0.7 : tuck ? 0.5 : 0.08, tuck);
  leg(run ? -sw * 0.7 : tuck ? -0.2 : -0.08, tuck);
  // руки (дальняя — до туловища)
  const arm = (ang, len, wrench) => {
    const ex = Math.sin(ang) * len, ey = sh + 0.04 * H + Math.cos(ang) * len;
    c.strokeStyle = "#2a5db0";
    c.lineWidth = lw * 0.85;
    c.beginPath();
    c.moveTo(0, sh + 0.04 * H);
    c.lineTo(ex, ey);
    c.stroke();
    c.fillStyle = "#f2c29b";
    c.beginPath();
    c.arc(ex, ey, lw * 0.5, 0, Math.PI * 2);
    c.fill();
    if (wrench) {
      c.strokeStyle = "#c9ccd3";
      c.lineWidth = lw * 0.45;
      const wx = ex + Math.sin(ang) * H * 0.18, wy = ey + Math.cos(ang) * H * 0.18;
      c.beginPath();
      c.moveTo(ex, ey);
      c.lineTo(wx, wy);
      c.stroke();
      c.beginPath();
      c.arc(wx, wy, lw * 0.5, 0, Math.PI * 1.5);
      c.stroke();
    }
  };
  let aBack = 0, aFront = 0, wr = false;
  if (pose === "carry") {
    aBack = Math.PI * 0.92;
    aFront = Math.PI * 1.08;
  } else if (pose === "throw") {
    aBack = Math.PI * 0.8;
    aFront = Math.PI * 0.62;
  } else if (pose === "fix") {
    aBack = 0.3;
    aFront = Math.PI * 0.55 + Math.sin(ph) * 0.7;
    wr = true;
  } else if (pose === "swordrun") {
    // 4.6.7: бежит с мечом (ключом) наперевес
    aBack = -sw * 0.9;
    aFront = Math.PI * 0.45;
    wr = true;
  } else if (pose === "slash") {
    // взмах мечом
    aBack = 0.25;
    aFront = Math.PI * 0.35 + Math.sin(ph) * 0.9;
    wr = true;
  } else if (pose === "panic") {
    // 4.6.6: схватился за голову — руки к каске, качается
    aBack = Math.PI - 0.42 + Math.sin(ph) * 0.06;
    aFront = Math.PI + 0.42 - Math.sin(ph) * 0.06;
  } else if (pose === "thumb") {
    aBack = 0.2;
    aFront = Math.PI * 0.5;
  } else if (pose === "jump") {
    aBack = Math.PI * 0.75;
    aFront = Math.PI * 0.85;
  } else if (pose === "climb") {
    // по стремянке: руки вверх на перекладинах, по очереди
    aBack = Math.PI * 0.9 + Math.sin(ph) * 0.25;
    aFront = Math.PI * 1.1 - Math.sin(ph) * 0.25;
  } else {
    aBack = -sw * 0.9;
    aFront = sw * 0.9;
  }
  // 3.1.5: обе руки за туловищем — не закрывают логотип
  arm(aBack, 0.27 * H, false);
  arm(aFront, 0.27 * H, wr);
  if (pose === "thumb") {
    c.fillStyle = "#f2c29b";
    c.fillRect(0.27 * H - lw * 0.2, sh + 0.04 * H - lw * 1.3, lw * 0.4, lw * 0.9);
  }
  // туловище — чёрное; на всю грудь значок VIDEO LAND (не зеркалится, когда бежит влево)
  c.fillStyle = "#0b0b0d";
  c.beginPath();
  c.moveTo(-0.16 * H, sh);
  c.lineTo(0.16 * H, sh);
  c.lineTo(0.15 * H, hip + 0.03 * H);
  c.lineTo(-0.15 * H, hip + 0.03 * H);
  c.closePath();
  c.fill();
  if (logo) {
    const ls = 0.27 * H;
    c.save();
    c.scale(face || 1, 1);
    c.drawImage(logo, -ls / 2, sh + 0.015 * H, ls, ls);
    c.restore();
  }
  // голова, каска
  const hy = -0.8 * H, hr = 0.11 * H;
  c.fillStyle = "#f2c29b";
  c.beginPath();
  c.arc(0, hy, hr, 0, Math.PI * 2);
  c.fill();
  c.fillStyle = "#111";
  c.beginPath();
  c.arc(hr * 0.45, hy - hr * 0.05, hr * 0.13, 0, Math.PI * 2);
  c.fill();
  c.strokeStyle = "#7a3b1d";
  c.lineWidth = hr * 0.14;
  c.beginPath();
  c.arc(hr * 0.35, hy + hr * 0.3, hr * 0.32, 0.2, Math.PI * 0.8);
  c.stroke();
  c.fillStyle = "#f4f6f8"; // 3.1.5: белая каска
  c.beginPath();
  c.arc(0, hy - hr * 0.25, hr * 1.12, Math.PI, 0);
  c.closePath();
  c.fill();
  c.fillRect(-hr * 1.1, hy - hr * 0.35, hr * 2.6, hr * 0.28);
  c.fillStyle = "#cfd5dd";
  c.fillRect(-hr * 0.12, hy - hr * 1.3, hr * 0.24, hr * 1.0);
  c.restore();
}
const tvSm = (x) => {
  const t = Math.max(0, Math.min(1, x));
  return t * t * (3 - 2 * t);
};
// --- «Кабинет выпал»: план одного цикла
function tvFallPlan(cabs, w, h, cyc, tech) {
  const n = cabs.length, cnt = Math.max(1, Math.min(4, Math.round(n / 20))), pick = [];
  for (let j = 0; pick.length < cnt && j < n * 4; j++) {
    const k = Math.floor(tvHash(j * 3.1 + 5 + cyc * 17.7) * n);
    if (pick.indexOf(k) < 0 && pick.every((p) => Math.hypot(cabs[p].cx - cabs[k].cx, cabs[p].cy - cabs[k].cy) > Math.max(cabs[k].w, cabs[k].h) * 1.5)) pick.push(k);
  }
  const avgH = cabs.reduce((s, q) => s + Math.min(q.w, q.h), 0) / n, H = Math.max(Math.min(w, h) * 0.26, Math.min(Math.min(w, h) * 0.45, avgH * 2.6)); // 3.1.4: монтажник крупный
  const items = pick.map((k, j) => {
    const q = cabs[k], side = j % 2 ? -1 : 1, lieH = q.w, fx = Math.max(q.h / 2 + 2, Math.min(w - q.h / 2 - 2, q.cx + side * q.w * 0.7));
    return { k, q, side, fx, fyc: h - lieH / 2, t0: 0.02 + j * 0.035 };
  });
  if (!tech) {
    // 4.6.6: без техника — полежал тёмным и сам запрыгнул на место
    items.forEach((it, j) => { it.self = true; it.tt = 0.6 + j * 0.07; });
    return { cyc, tech, items, seg: [], H, v: 1 };
  }
  // маршрут монтажника: по порядку слева направо
  const order = items.slice().sort((a, b) => a.fx - b.fx), seg = [];
  let x = -H, dist = 0;
  const acts = order.length * 0.06 + 0.05 + 0.08;
  for (const it of order) {
    dist += Math.abs(it.fx - x) + Math.abs(it.q.cx - it.fx);
    x = it.q.cx;
  }
  dist += Math.abs(w + H - x);
  const tStart = 0.3, tEnd = 0.97, v = dist / Math.max(0.1, tEnd - tStart - acts);
  let t = tStart;
  x = -H;
  let first = true;
  for (const it of order) {
    const d1 = Math.abs(it.fx - x) / v;
    if (first) {
      // 4.6.6: выбежал, увидел выпавший кабинет — схватился за голову
      const dir = Math.sign(it.fx - x || 1);
      let xs = it.fx - dir * P_SEE * H;
      xs = dir > 0 ? Math.min(it.fx, Math.max(xs, H * 0.35)) : Math.max(it.fx, Math.min(xs, w - H * 0.35)); // пугается в кадре
      const d0 = Math.abs(xs - x) / v;
      seg.push({ a: t, b: t + d0, type: "run", x0: x, x1: xs });
      t += d0;
      seg.push({ a: t, b: t + 0.08, type: "panic", x0: xs, x1: xs, face: Math.sign(it.fx - x || 1) });
      t += 0.08;
      const d2 = Math.abs(it.fx - xs) / v;
      seg.push({ a: t, b: t + d2, type: "run", x0: xs, x1: it.fx });
      t += d2;
      first = false;
    } else {
      seg.push({ a: t, b: t + d1, type: "run", x0: x, x1: it.fx });
      t += d1;
    }
    seg.push({ a: t, b: t + 0.025, type: "pick", x0: it.fx, x1: it.fx, it });
    it.tp = t;
    t += 0.025;
    const d2 = Math.abs(it.q.cx - it.fx) / v;
    seg.push({ a: t, b: t + d2, type: "carry", x0: it.fx, x1: it.q.cx, it });
    t += d2;
    seg.push({ a: t, b: t + 0.035, type: "throw", x0: it.q.cx, x1: it.q.cx, it });
    it.tt = t + 0.012;
    t += 0.035;
    x = it.q.cx;
  }
  seg.push({ a: t, b: t + 0.05, type: "thumb", x0: x, x1: x });
  t += 0.05;
  seg.push({ a: t, b: Math.max(t + 0.01, tEnd), type: "run", x0: x, x1: w + H });
  return { cyc, tech, items, seg, H, v };
}
const P_SEE = 0.9; // на каком расстоянии (в ростах) техник замечает кабинет
// 4.6.6: выпавший кабинет потух — тёмный корпус с едва видной картинкой и серой рамкой
function tvLooseCab(c, o, q, cx, cy, rot) {
  c.save();
  tvCabPath(c, q, 1, 1, cx - q.cx, cy - q.cy, rot);
  c.save();
  c.clip();
  c.fillStyle = "#111316";
  c.fill();
  c.globalAlpha = 0.16;
  tvCabImg(c, o, q);
  c.restore();
  c.lineWidth = Math.max(2, Math.min(q.w, q.h) * 0.04);
  c.strokeStyle = "#5b6470";
  c.stroke();
  c.restore();
}
function tvFallDraw(c, o, P, u, w, h, m) {
  // монтажник сейчас
  let wx = -P.H * 2, pose = "run", face = 1, cur = null;
  for (const s of P.seg) if (u >= s.a && u < s.b) {
    cur = s;
    const f = (u - s.a) / Math.max(1e-6, s.b - s.a);
    wx = s.x0 + (s.x1 - s.x0) * f;
    face = s.x1 < s.x0 ? -1 : s.x1 > s.x0 ? 1 : face;
    pose = s.type === "carry" ? "carry" : s.type === "throw" ? "throw" : s.type === "thumb" ? "thumb" : s.type === "pick" ? "carry" : s.type === "panic" ? "panic" : "run";
    if (s.type === "panic") face = s.face;
  }
  const ph = pose === "panic" ? (u - cur.a) * 260 : wx / (P.H * 0.22);
  // кабинеты
  for (const it of P.items) {
    const q = it.q, t = (u - it.t0) / 0.2;
    let state = "in", cx = q.cx, cy = q.cy, rot = 0;
    if (u < it.t0) state = "in";
    else if (it.tt != null && u >= it.tt + 0.045) state = "in";
    else if (it.tt != null && u >= it.tt) {
      // летит из рук на место
      const f = tvSm((u - it.tt) / 0.045), sx = it.self ? it.fx : q.cx, sy = it.self ? it.fyc : h - P.H * 1.05 - q.h / 2;
      cx = sx + (q.cx - sx) * f;
      cy = sy + (q.cy - sy) * f - Math.sin(f * Math.PI) * q.h * 1.2;
      rot = (1 - f) * 360;
      state = "fly";
    } else if (it.tp != null && u >= it.tp) {
      // в руках над головой
      cx = wx;
      cy = h - P.H * 1.02 - q.h / 2;
      rot = (1 - tvSm((u - it.tp) / 0.025)) * 90 * it.side;
      state = "carry";
    } else if (t < 0.25) {
      rot = Math.sin(t / 0.25 * Math.PI * 6) * 5 * (t / 0.25);
      state = "wob";
    } else {
      const f = Math.min(1, (t - 0.25) / 0.45), e = f * f;
      cx = q.cx + (it.fx - q.cx) * f;
      cy = q.cy + (it.fyc - q.cy) * Math.min(1, e * 1.1) - (f > 0.9 ? Math.sin((f - 0.9) * 31) * q.h * 0.12 : 0);
      rot = 90 * it.side * Math.min(1, f * 1.1);
      state = "fall";
    }
    const away = state === "fall" || state === "carry" || state === "fly";
    if (away) tvHole(c, q); // на месте кабинета — чёрная дыра
    if (state === "wob") {
      // ещё горит — шатается на месте, потом выпадает и гаснет
      tvHole(c, q);
      c.save();
      tvCabPath(c, q, 1, 1, 0, 0, rot);
      c.clip();
      tvCabImg(c, o, q);
      c.restore();
    } else if (state !== "in" && state !== "carry") tvLooseCab(c, o, q, cx, cy, rot);
    // 4.6.6: встал на место — включился: мигнул и загорелся
    if (it.tt != null && u >= it.tt + 0.045 && u < it.tt + 0.12) {
      const f = (u - it.tt - 0.045) / 0.075, blink = f < 0.35 ? (Math.floor(f * 20) % 2 ? 0.2 : 1) : 1 - (f - 0.35) / 0.65;
      tvLit(c, o, q, blink, 1.5);
    }
    it._cx = cx;
    it._cy = cy;
    it._rot = rot;
    it._st = state;
  }
  if (cur) {
    tvWorker(c, wx, h - 2, P.H, face, pose, ph, o.logo);
    for (const it of P.items) if (it._st === "carry") tvLooseCab(c, o, it.q, it._cx, it._cy, it._rot);
  }
}
// --- «Ремонтник» (3.1.4): кабинеты ломаются; монтажник бегает по полу, у сломанного ставит стремянку,
// залезает, чинит ключом, слезает и бежит дальше; в конце убегает за край
function tvFixPlan(cabs, w, h, cyc) {
  const n = cabs.length, avg = cabs.reduce((s2, q) => s2 + Math.min(q.w, q.h), 0) / n, H = Math.max(Math.min(w, h) * 0.22, Math.min(Math.min(w, h) * 0.4, avg * 2.2));
  const per = 12, RUN = w / 3.2, CLIMB = H * 1.4, FIX = 0.8;
  // где стоят ноги, чтобы руки были у центра кабинета (ниже пола — стоит на полу)
  const feetY = (q) => Math.min(h - 2, q.cy + H * 0.62);
  const cand = [];
  for (let j = 0; j < n * 2 && cand.length < n; j++) {
    const k = Math.floor(tvHash(j * 7.7 + cyc * 3.3 + 1) * n);
    if (cand.indexOf(k) < 0) cand.push(k);
  }
  let pick = [];
  const cost = (list) => {
    const L = list.slice().sort((a, b) => cabs[a].cx - cabs[b].cx);
    let T = (w + 2 * H) / RUN;
    for (const k of L) T += 2 * (h - 2 - feetY(cabs[k])) / CLIMB + FIX + 0.2;
    return T;
  };
  for (const k of cand) {
    if (pick.length >= 5) break;
    if (pick.some((p) => Math.abs(cabs[p].cx - cabs[k].cx) < H * 0.6)) continue;
    if (cost(pick.concat([k])) > per - 1.2) continue;
    pick.push(k);
  }
  if (!pick.length) pick = [cand[0]];
  pick.sort((a, b) => cabs[a].cx - cabs[b].cx);
  const tl = [], doneAt = {};
  let t = 0.05 * per, x = -H;
  const seg = (type, dur, x0, x1, y0, y1, k, face) => {
    tl.push({ type, a: t / per, b: (t + dur) / per, x0, x1, y0, y1, k, face });
    t += dur;
  };
  for (const k of pick) {
    // стремянка сбоку от кабинета (слева; у левого края — справа): кабинет виден, монтажник тянется к нему ключом
    const q = cabs[k], fy = feetY(q), off = q.w / 2 + H * 0.2, side = q.cx - off > H * 0.2 ? -1 : 1, lx = q.cx + side * off, fc = -side;
    seg("run", Math.abs(lx - x) / RUN, x, lx, h - 2, h - 2, k);
    seg("up", Math.max(0.05, (h - 2 - fy) / CLIMB), lx, lx, h - 2, fy, k, fc);
    seg("fix", FIX, lx, lx, fy, fy, k, fc);
    doneAt[k] = t / per;
    seg("down", Math.max(0.05, (h - 2 - fy) / CLIMB), lx, lx, fy, h - 2, k, fc);
    x = lx;
  }
  seg("run", Math.abs(w + H - x) / RUN, x, w + H, h - 2, h - 2, -1);
  // если не уложились в цикл — сжать по времени
  const end = tl[tl.length - 1].b, kk = end > 0.98 ? 0.98 / end : 1;
  if (kk < 1) for (const s2 of tl) {
    s2.a *= kk;
    s2.b *= kk;
  }
  if (kk < 1) for (const k in doneAt) doneAt[k] *= kk;
  return { cyc, broken: pick, tl, doneAt, H };
}
function tvLadder(c, x, y0, y1, H) {
  // стремянка: две стойки и перекладины
  const wd = H * 0.28, top = Math.min(y0, y1), bot = Math.max(y0, y1);
  c.save();
  c.strokeStyle = "#c9ced8";
  c.lineWidth = Math.max(2, H * 0.035);
  c.lineCap = "round";
  c.beginPath();
  c.moveTo(x - wd / 2, bot);
  c.lineTo(x - wd * 0.38, top);
  c.moveTo(x + wd / 2, bot);
  c.lineTo(x + wd * 0.38, top);
  const st = H * 0.14;
  for (let y = bot - st * 0.6; y > top; y -= st) {
    const f = (bot - y) / Math.max(1, bot - top), hw = wd / 2 - (wd * 0.12) * f;
    c.moveTo(x - hw, y);
    c.lineTo(x + hw, y);
  }
  c.stroke();
  c.restore();
}
function tvFixDraw(c, o, P, u, w, h, i) {
  const cabs = o.cabs;
  // сломанные кабинеты (до починки) — красный засвет, «ERR», дёргается
  const appear = tvSm(u / 0.04);
  for (const k of P.broken) {
    const q = cabs[k], dn = P.doneAt[k];
    if (u >= dn) {
      const f = (u - dn) / 0.05;
      if (f < 1) {
        tvLit(c, o, q, 1 - f, 2.5);
      }
      continue;
    }
    const jit = Math.sin(i * 2.3 + k) * q.w * 0.03;
    c.save();
    tvCabPath(c, q, 1, 1, jit, 0, 0);
    c.clip();
    c.globalAlpha = appear;
    tvCabImg(c, o, q);
    c.globalCompositeOperation = "lighter";
    c.fillStyle = "rgba(255,40,40," + (0.35 + 0.25 * Math.abs(Math.sin(i * 0.9 + k))) + ")";
    c.fillRect(-q.w / 2, -q.h / 2, q.w, q.h);
    for (let y = -q.h / 2; y < q.h / 2; y += q.h / 7) if (tvHash(Math.floor(i / 2) + y + k) > 0.6) {
      c.fillStyle = "rgba(255,255,255,0.35)";
      c.fillRect(-q.w / 2, y, q.w, q.h / 18);
    }
    c.globalCompositeOperation = "source-over";
    c.restore();
  }
  let s = null;
  for (const x of P.tl) if (u >= x.a && u < x.b) s = x;
  if (!s) return;
  const f = (u - s.a) / Math.max(1e-6, s.b - s.a), x = s.x0 + (s.x1 - s.x0) * f, y = s.y0 + (s.y1 - s.y0) * f;
  let pose = "run", ph = x / (P.H * 0.2), face = s.face || (s.x1 < s.x0 ? -1 : 1);
  if (s.type === "up" || s.type === "down" || s.type === "fix") {
    const q = cabs[s.k], top = Math.min(s.y0, s.y1);
    if (top < h - 3) tvLadder(c, x, h, top + P.H * 0.02, P.H);
    if (s.type !== "fix") {
      pose = "climb";
      ph = y / (P.H * 0.08);
    } else {
      pose = "fix";
      ph = u * 400;
      // искры от ключа
      c.save();
      c.strokeStyle = "#ffe066";
      c.lineWidth = Math.max(1.5, P.H * 0.02);
      const sx = q.cx - face * q.w * 0.4, sy = q.cy;
      for (let k = 0; k < 7; k++) {
        const a = tvHash(Math.floor(i / 2) * 9 + k) * Math.PI * 2, r1 = P.H * 0.06, r2 = P.H * (0.14 + tvHash(k + i) * 0.12);
        c.beginPath();
        c.moveTo(sx + Math.cos(a) * r1, sy + Math.sin(a) * r1);
        c.lineTo(sx + Math.cos(a) * r2, sy + Math.sin(a) * r2);
        c.stroke();
      }
      c.restore();
    }
  }
  tvWorker(c, x, y, P.H, face, pose, ph, o.logo);
}
// --- «Танчики»: свои танки (вид сверху) по кабинетам; кирпичные кабинеты, выстрелы, взрывы
function tvTankSim(cabs, N, fps, cnt) {
  const n = cabs.length, G = tvCabNb(cabs), nb = G.nb;
  let seed = 5;
  const rnd = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  const step = (v, d) => {
    let best = -1, bd = 1e18;
    for (const k of nb[v]) {
      const dx = cabs[k].cx - cabs[v].cx, dy = cabs[k].cy - cabs[v].cy, dd = Math.abs(dx) >= Math.abs(dy) ? [Math.sign(dx), 0] : [0, Math.sign(dy)];
      if (dd[0] === d[0] && dd[1] === d[1]) {
        const dist = Math.abs(dx) + Math.abs(dy);
        if (dist < bd) {
          bd = dist;
          best = k;
        }
      }
    }
    return best;
  };
  const xs = cabs.map((q) => q.cx), ys = cabs.map((q) => q.cy), X0 = Math.min.apply(null, xs), X1 = Math.max.apply(null, xs), Y0 = Math.min.apply(null, ys), Y1 = Math.max.apply(null, ys);
  const near = (x, y) => {
    let b = 0, bd = 1e18;
    cabs.forEach((q, v) => {
      const d = (q.cx - x) * (q.cx - x) + (q.cy - y) * (q.cy - y);
      if (d < bd) {
        bd = d;
        b = v;
      }
    });
    return b;
  };
  // 3.1.16: количество танков — мало (1 на 2), средне (2 на 3), много (3 на 5); на одном кабинете — один танк
  const nA = cnt < 1 ? 1 : cnt > 1 ? 3 : 2, nE = cnt < 1 ? 2 : cnt > 1 ? 5 : 3, sp0 = [];
  for (let k = 0; k < nA; k++) sp0.push([near(X0 + (X1 - X0) * (k + 1) / (nA + 1), Y1), 0]);
  for (let k = 0; k < nE; k++) sp0.push([near(X0 + (X1 - X0) * (nE > 1 ? k / (nE - 1) : 0.5), Y0), 1]);
  const used = new Set(), spawns = sp0.filter(([v]) => !used.has(v) && used.add(v));
  const safe = new Set();
  spawns.forEach(([v]) => {
    safe.add(v);
    nb[v].forEach((k) => safe.add(k));
  });
  const brick = new Int16Array(n);
  for (let v = 0; v < n; v++) if (!safe.has(v) && rnd() < 0.28) brick[v] = 1;
  const tanks = spawns.map(([v, team], id) => ({ id, team, v, d: team ? [0, 1] : [0, -1], dead: 0, cool: 0 }));
  const bullets = [], fx = [];
  const every = Math.max(1, Math.round(fps / 6)), steps = Math.ceil(N / every) + 2, states = [], RE = Math.round(10 * fps / every);
  const regrow = new Int32Array(n);
  for (let t = 0; t < steps; t++) {
    states.push({ tanks: tanks.map((k) => ({ v: k.v, d: k.d.slice(), dead: k.dead, team: k.team })), bullets: bullets.map((b) => ({ v: b.v, d: b.d.slice(), team: b.team })), brick: brick.slice(), fx: fx.map((f) => f.slice()) });
    for (let i = fx.length - 1; i >= 0; i--) if (--fx[i][2] <= 0) fx.splice(i, 1);
    for (let v = 0; v < n; v++) if (regrow[v] && --regrow[v] === 0 && !tanks.some((k) => !k.dead && k.v === v)) brick[v] = 1;
    // пули
    for (let i = bullets.length - 1; i >= 0; i--) {
      const b = bullets[i], nx = step(b.v, b.d);
      if (nx < 0) {
        bullets.splice(i, 1);
        continue;
      }
      if (brick[nx]) {
        brick[nx] = 0;
        regrow[nx] = RE;
        fx.push([nx, 0, 3]);
        bullets.splice(i, 1);
        continue;
      }
      const hit = tanks.find((k) => !k.dead && k.v === nx && k.team !== b.team);
      if (hit) {
        hit.dead = 9;
        fx.push([nx, 1, 5]);
        bullets.splice(i, 1);
        continue;
      }
      b.v = nx;
    }
    // танки
    for (const k of tanks) {
      if (k.dead) {
        if (--k.dead === 0) {
          k.v = spawns[k.id][0];
          k.d = k.team ? [0, 1] : [0, -1];
        }
        continue;
      }
      if (k.cool > 0) k.cool--;
      // враг на линии без кирпичей — развернуться и стрелять
      let shot = false;
      for (const d of DIRS) {
        let v = k.v, r = 0;
        while ((v = step(v, d)) >= 0 && r < 12) {
          r++;
          if (brick[v]) break;
          if (tanks.some((e) => !e.dead && e.v === v && e.team !== k.team)) {
            k.d = d.slice();
            if (!k.cool && !bullets.some((b) => b.owner === k.id)) {
              bullets.push({ v: k.v, d: d.slice(), team: k.team, owner: k.id });
              k.cool = 4;
            }
            shot = true;
            break;
          }
        }
        if (shot) break;
      }
      if (shot || t % 2) continue;
      let nx = step(k.v, k.d);
      if (nx >= 0 && brick[nx] && rnd() < 0.5 && !k.cool) {
        bullets.push({ v: k.v, d: k.d.slice(), team: k.team, owner: k.id });
        k.cool = 4;
        continue;
      }
      if (nx < 0 || brick[nx] || tanks.some((e) => e !== k && !e.dead && e.v === nx) || rnd() < 0.2) {
        const opts = DIRS.filter((d) => {
          const v = step(k.v, d);
          return v >= 0 && !brick[v] && !tanks.some((e) => e !== k && !e.dead && e.v === v);
        });
        if (opts.length) k.d = opts[Math.floor(rnd() * opts.length)].slice();
        nx = step(k.v, k.d);
        if (nx < 0 || brick[nx] || tanks.some((e) => e !== k && !e.dead && e.v === nx)) continue;
      }
      k.v = nx;
    }
  }
  return { every, states };
}
function tvTank(c, x, y, s, ang, col, tread) {
  c.save();
  c.translate(x, y);
  c.rotate(ang);
  const L = s, W2 = s * 0.9;
  // гусеницы
  c.fillStyle = "#2b2b2b";
  c.fillRect(-L / 2, -W2 / 2, L, W2 * 0.26);
  c.fillRect(-L / 2, W2 / 2 - W2 * 0.26, L, W2 * 0.26);
  c.fillStyle = "#777";
  for (let k = 0; k < 6; k++) {
    const tx = -L / 2 + ((k / 6 + tread) % 1) * L;
    c.fillRect(tx, -W2 / 2, L * 0.06, W2 * 0.26);
    c.fillRect(tx, W2 / 2 - W2 * 0.26, L * 0.06, W2 * 0.26);
  }
  // корпус, башня, ствол
  c.fillStyle = col;
  c.fillRect(-L * 0.38, -W2 * 0.28, L * 0.76, W2 * 0.56);
  c.fillStyle = "rgba(0,0,0,0.25)";
  c.fillRect(-L * 0.38, W2 * 0.12, L * 0.76, W2 * 0.16);
  c.fillStyle = col;
  c.beginPath();
  c.arc(-L * 0.04, 0, W2 * 0.2, 0, Math.PI * 2);
  c.fill();
  c.fillStyle = "#e8e8e8";
  c.fillRect(L * 0.05, -W2 * 0.05, L * 0.5, W2 * 0.1);
  c.restore();
}
function tvTanksDraw(c, w, h, o, i, N) {
  const cabs = o.cabs, P = o.tnk || (o.tnk = tvTankSim(cabs, N, tvSimFps(o), tvO(o).cnt)), ev = P.every;
  const k = Math.min(P.states.length - 2, Math.floor(i / ev)), f = i % ev / ev, A = P.states[k], B = P.states[k + 1];
  const F = Math.max(1, Math.round((o.fps || 25) * 0.8)), env = Math.max(0, Math.min(1, i / F, (N - 1 - i) / F));
  if (env <= 0) return;
  c.save();
  c.globalAlpha = env;
  // кирпичные кабинеты — кирпичная кладка светом поверх маски
  for (let v = 0; v < cabs.length; v++) if (A.brick[v]) {
    const q = cabs[v];
    c.save();
    tvCabPath(c, q, 1, 1);
    c.clip();
    c.globalCompositeOperation = "lighter";
    c.fillStyle = "rgba(200,80,20,0.75)";
    const bh = q.h / 4, bw = q.w / 2;
    for (let r = 0; r < 4; r++) for (let cc = -1; cc < 3; cc++) {
      const bx = -q.w / 2 + cc * bw + (r % 2 ? bw / 2 : 0), by = -q.h / 2 + r * bh;
      c.fillRect(bx + bw * 0.04, by + bh * 0.08, bw * 0.92, bh * 0.84);
    }
    c.restore();
  }
  const adj = (a, b) => a === b || Math.hypot(cabs[a].cx - cabs[b].cx, cabs[a].cy - cabs[b].cy) < Math.max(cabs[a].w, cabs[a].h) * 1.6;
  const lp = (a, b) => adj(a, b) ? [cabs[a].cx + (cabs[b].cx - cabs[a].cx) * f, cabs[a].cy + (cabs[b].cy - cabs[a].cy) * f] : [cabs[a].cx, cabs[a].cy];
  const COL = ["#f2c230", "#5fd35f", "#c8ccd6", "#e05050", "#c8ccd6"];
  A.tanks.forEach((t, ti) => {
    if (t.dead) return;
    const t2 = B.tanks[ti], [x, y] = t2.dead ? [cabs[t.v].cx, cabs[t.v].cy] : lp(t.v, t2.v), d = t2.dead ? t.d : t2.d, q = cabs[t.v];
    const s = Math.min(q.w, q.h) * 0.78, moving = !t2.dead && t2.v !== t.v;
    tvTank(c, x, y, s, Math.atan2(d[1], d[0]), COL[ti], moving ? f : 0);
  });
  // пули
  c.fillStyle = "#ffffff";
  for (const b of A.bullets) {
    const q = cabs[b.v], nx = B.bullets.find((x) => x.team === b.team && (x.v !== b.v || true)), r = Math.min(q.w, q.h) * 0.07;
    const [x, y] = [q.cx + b.d[0] * f * q.w, q.cy + b.d[1] * f * q.h];
    c.beginPath();
    c.arc(x, y, r, 0, Math.PI * 2);
    c.fill();
  }
  // взрывы
  for (const e of A.fx) {
    const q = cabs[e[0]], big = e[1], life = big ? 5 : 3, p = 1 - (e[2] - f) / life, R = Math.min(q.w, q.h) * (big ? 0.7 : 0.45) * (0.4 + p);
    c.save();
    c.globalCompositeOperation = "lighter";
    for (let r = 0; r < 3; r++) {
      c.fillStyle = ["rgba(255,255,255,", "rgba(255,200,40,", "rgba(255,80,20,"][r] + (1 - p) * 0.9 + ")";
      c.beginPath();
      for (let a = 0; a < 16; a++) {
        const rr = R * (1 - r * 0.25) * (a % 2 ? 0.55 : 1);
        c.lineTo(q.cx + Math.cos(a / 16 * Math.PI * 2) * rr, q.cy + Math.sin(a / 16 * Math.PI * 2) * rr);
      }
      c.closePath();
      c.fill();
    }
    c.restore();
  }
  c.restore();
}
// 3.1.0: геометрические генерации — строго по кабинетам. Эффект рисуется в маленький холст,
// каждый кабинет заливается целиком средним цветом эффекта внутри себя (с учётом поворота); между кабинетами — маска
const TV_GEO = ["comets", "orbs", "rings", "radar", "stripes", "wave", "sweep"];
function tvGeoDraw(c, w, h, i, N, o) {
  let u = i / N;
  const m = Math.min(w, h), TAU = Math.PI * 2, g = o.gen, K = (sec) => tvK(o, N, sec);
  const dim = () => {}; // 3.1.3: маску не затемняем
  const O = tvO(o);
  if (g === "comets") {
    dim(0.15);
    // направление: 0 ↖ (как задумано), 1 ↗, 2 ↘, 3 ↙ — зеркалим рисунок
    const fx = O.dir === 1 || O.dir === 2 ? -1 : 1, fy = O.dir === 2 || O.dir === 3 ? -1 : 1;
    c.save();
    c.translate(fx < 0 ? w : 0, fy < 0 ? h : 0);
    c.scale(fx, fy);
    tvComets(c, w, h, tvFr(u * K(9)), 2.2 * O.cnt, 1, O.size);
    c.restore();
  } else if (g === "sweep") {
    // первая половина — вертикальная полоса слева направо, вторая — горизонтальная сверху вниз
    const bwid = Math.max(4, m * 0.08 * O.size), u0 = u;
    u = tvFr(u0 * K(8));
    // направление: 0 — обе по очереди, 1 — только вертикальная, 2 — только горизонтальная
    const vert = O.dir === 1 ? true : O.dir === 2 ? false : u < 0.5, uu = O.dir ? u : u < 0.5 ? u * 2 : (u - 0.5) * 2;
    c.globalCompositeOperation = "lighter";
    c.fillStyle = "rgba(255,255,255,0.8)";
    if (vert) {
      const x = uu * (w + bwid) - bwid;
      c.fillRect(x, 0, bwid, h);
      c.fillStyle = "#ff2020";
      c.fillRect(x + bwid / 2 - 1, 0, 2, h);
    } else {
      const y = uu * (h + bwid) - bwid;
      c.fillRect(0, y, w, bwid);
      c.fillStyle = "#ff2020";
      c.fillRect(0, y + bwid / 2 - 1, w, 2);
    }
  } else if (g === "colors") {
    // R → G → B → W → маска; переходы — плавные (по 0,7 с), не мигают
    const k = K(10), x = tvFr(u * k) * 5, seg = Math.floor(x), f = x - seg, cols = ["#ff0000", "#00ff00", "#0000ff", "#ffffff", null];
    const fade = Math.min(0.5, 0.7 * k * 5 / (N / (o.fps || 25))), t2 = f > 1 - fade ? (f - (1 - fade)) / fade : 0;
    const put = (col, a) => {
      if (!col || a <= 0) return;
      c.globalAlpha = 0.78 * a;
      c.fillStyle = col;
      c.fillRect(0, 0, w, h);
    };
    put(cols[seg], 1 - t2);
    put(cols[(seg + 1) % 5], t2);
  } else if (g === "wave") {
    // направление: ↘ по диагонали, → по ширине, ↓ по высоте
    const gr = O.dir === 1 ? c.createLinearGradient(0, 0, w, 0) : O.dir === 2 ? c.createLinearGradient(0, 0, 0, h) : c.createLinearGradient(0, 0, w, h);
    const uw = tvFr(u * K(10));
    for (let k = 0; k <= 12; k++) gr.addColorStop(k / 12, "hsl(" + Math.round((k / 12 + uw) * 360) % 360 + ",100%,50%)");
    c.globalCompositeOperation = "screen";
    c.globalAlpha = 0.75;
    c.fillStyle = gr;
    c.fillRect(0, 0, w, h);
  } else if (g === "rings") {
    // цветные кольца расходятся из центра
    dim(0.12);
    // направление: 0 — из центра, 1 — в центр, 2 — из угла (левый нижний)
    const cx = O.dir === 2 ? 0 : w / 2, cy = O.dir === 2 ? h : h / 2, R = O.dir === 2 ? Math.hypot(w, h) : Math.hypot(w, h) / 2;
    const step = m * 0.18 * O.size, n = Math.ceil(R / step) + 2;
    c.globalCompositeOperation = "lighter";
    c.lineWidth = step * 0.35;
    const kr = K(2.5), xr = (O.dir === 1 ? -u : u) * kr, base = Math.floor(xr), hs = 360 * Math.max(1, Math.round(40 * kr / 360)) / kr; // шаг оттенка: за ролик — целое число кругов

    for (let k = 0; k < n; k++) {
      // цвет держится за само кольцо (номер считается с начала ролика) — при смене цикла не перескакивает
      const r = (k + tvFr(xr)) * step, id = k - base;
      c.strokeStyle = "hsla(" + Math.round(((id * hs + tvFr(u * K(12)) * 360) % 360 + 360) % 360) + ",100%,55%," + (0.7 * Math.min(1, r / step)) + ")";
      c.beginPath();
      c.arc(cx, cy, r, 0, TAU);
      c.stroke();
    }
  } else if (g === "radar") {
    // луч радара обходит экран из центра (один оборот за ролик), за ним — светящийся след
    dim(0.15);
    // направление: по часовой или против; размер — длина светящегося следа
    const sg = O.dir === 1 ? -1 : 1, R = Math.hypot(w, h), a0 = sg * TAU * tvFr(u * K(6)) - Math.PI / 2, nt = Math.max(6, Math.round(24 * O.size));
    c.globalCompositeOperation = "lighter";
    for (let k = 0; k < nt; k++) {
      const a = a0 - sg * k * 0.025;
      c.fillStyle = "rgba(20,224,122," + (0.5 * (1 - k / nt)) + ")";
      c.beginPath();
      c.moveTo(w / 2, h / 2);
      c.arc(w / 2, h / 2, R, a - 0.025, a);
      c.closePath();
      c.fill();
    }
    c.strokeStyle = "rgba(182,255,216,0.95)";
    c.lineWidth = Math.max(2, m * 0.006);
    c.beginPath();
    c.moveTo(w / 2, h / 2);
    c.lineTo(w / 2 + Math.cos(a0) * R, h / 2 + Math.sin(a0) * R);
    c.stroke();
  } else if (g === "stripes") {
    // диагональные цветные полосы едут (как «барбер»), за ролик — сдвиг на целое число периодов
    const per = m * 0.25 * O.size, n = Math.ceil((w + h) / per) + 2, off = tvFr(u * K(3)) * per * 3;
    // наклон ╱ (как задумано) или ╲ — зеркалим
    if (O.dir === 1) {
      c.translate(w, 0);
      c.scale(-1, 1);
    }
    c.globalCompositeOperation = "screen";
    c.globalAlpha = 0.6;
    for (let k = -2; k < n; k++) {
      const x0 = k * per + off - h;
      c.fillStyle = ["#ff2d6f", "#14e07a", "#2a6cff"][(k % 3 + 3) % 3];
      c.beginPath();
      c.moveTo(x0, h);
      c.lineTo(x0 + per * 0.5, h);
      c.lineTo(x0 + per * 0.5 + h, 0);
      c.lineTo(x0 + h, 0);
      c.closePath();
      c.fill();
    }
  } else if (g === "orbs") {
    // светящиеся шары плывут по замкнутым траекториям
    dim(0.18);
    c.globalCompositeOperation = "lighter";
    const nO = O.cnt < 1 ? 5 : O.cnt > 1 ? 16 : 9;
    for (let k = 0; k < nO; k++) {
      const fx = 1 + k % 2, fy = 1 + (k >> 1) % 2, ph = k * 1.7;
      const uo = tvFr(u * K(12)), x = w / 2 + w * 0.38 * Math.sin(TAU * uo * fx + ph), y = h / 2 + h * 0.36 * Math.sin(TAU * uo * fy + ph * 1.3), r = m * (0.08 + 0.04 * (k % 3)) * O.size;
      const col = ["255,45,111", "20,224,122", "42,108,255"][k % 3], gr = c.createRadialGradient(x, y, 0, x, y, r);
      gr.addColorStop(0, "rgba(" + col + ",0.95)");
      gr.addColorStop(1, "rgba(" + col + ",0)");
      c.fillStyle = gr;
      c.beginPath();
      c.arc(x, y, r, 0, TAU);
      c.fill();
    }
  } else if (g === "plasma") {
    tvPlasma(c, w, h, tvFr(u * K(10)), o);
  }
}
// 3.1.16: «Свободно» — геометрическая генерация плавно, с точностью до пикселя (не по кабинетам);
// рисунок только добавляет свет к маске (lighter) — маска под ним видна и не темнеет
function tvGeoFree(c, w, h, i, N, o) {
  const W = Math.max(1, Math.round(w)), H = Math.max(1, Math.round(h));
  let q = o.freeCv;
  if (!q || q.width !== W || q.height !== H) {
    q = o.freeCv = document.createElement("canvas");
    q.width = W;
    q.height = H;
  }
  const g2 = q.getContext("2d");
  g2.setTransform(1, 0, 0, 1, 0, 0);
  g2.globalCompositeOperation = "source-over";
  g2.globalAlpha = 1;
  g2.clearRect(0, 0, W, H);
  g2.save();
  tvGeoDraw(g2, w, h, i, N, o);
  g2.restore();
  tvRecolor(g2, w, h, i, N, o);
  c.save();
  c.globalCompositeOperation = "lighter";
  c.drawImage(q, 0, 0, w, h);
  c.restore();
}
function tvGeoCab(c, w, h, i, N, o) {
  if (!o.cabs || !o.cabs.length) o.cabs = tvFakeCabs(w, h);
  const s = Math.min(1, 320 / Math.max(w, h)), sw = Math.max(8, Math.round(w * s)), sh = Math.max(8, Math.round(h * s));
  let q = o.geoCv;
  if (!q) {
    q = o.geoCv = document.createElement("canvas");
    q.width = sw;
    q.height = sh;
  }
  const g2 = q.getContext("2d", { willReadFrequently: true }), kx = sw / w, ky = sh / h;
  g2.setTransform(1, 0, 0, 1, 0, 0);
  g2.globalCompositeOperation = "source-over";
  g2.globalAlpha = 1;
  g2.clearRect(0, 0, sw, sh);
  g2.setTransform(kx, 0, 0, ky, 0, 0);
  g2.save();
  tvGeoDraw(g2, w, h, i, N, o);
  g2.restore();
  tvRecolor(g2, w, h, i, N, o);
  const px = g2.getImageData(0, 0, sw, sh).data;
  for (const cb of o.cabs) {
    const rt = Math.round((cb.rot || 0) / 90) % 2, bw = (rt ? cb.h : cb.w) * 0.8, bh = (rt ? cb.w : cb.h) * 0.8;
    const x0 = Math.max(0, Math.floor((cb.cx - bw / 2) * kx)), x1 = Math.min(sw, Math.max(x0 + 1, Math.ceil((cb.cx + bw / 2) * kx)));
    const y0 = Math.max(0, Math.floor((cb.cy - bh / 2) * ky)), y1 = Math.min(sh, Math.max(y0 + 1, Math.ceil((cb.cy + bh / 2) * ky)));
    let r = 0, gg = 0, b = 0, a = 0, cnt = 0;
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
      const p = (y * sw + x) * 4, al = px[p + 3] / 255;
      r += px[p] * al;
      gg += px[p + 1] * al;
      b += px[p + 2] * al;
      a += al;
      cnt++;
    }
    if (!cnt || a / cnt < 0.01) continue;
    // 3.1.3: цвет эффекта добавляется к маске (светлее), маска под ним видна
    c.save();
    tvCabPath(c, cb, 1, 1);
    c.globalCompositeOperation = "lighter";
    c.fillStyle = "rgba(" + Math.round(r / a) + "," + Math.round(gg / a) + "," + Math.round(b / a) + "," + Math.min(1, a / cnt * 2.2).toFixed(3) + ")";
    c.fill();
    c.restore();
  }
}
function tvPaint(c, w, h, i, N, o) {
  let u = i / N;
  const m = Math.min(w, h), TAU = Math.PI * 2, g = o.gen, K = (sec) => tvK(o, N, sec);
  c.save();
  c.globalCompositeOperation = "source-over";
  c.globalAlpha = 1;
  // 3.1.16: альфа-канал — фон прозрачный, в кадре только генерация
  if (o.alpha) c.clearRect(0, 0, w, h);
  else {
    c.fillStyle = "#000";
    c.fillRect(0, 0, w, h);
  }
  if (o.bg) c.drawImage(o.bg, 0, 0, w, h);
  const dim = (a) => {
    c.fillStyle = "rgba(0,0,0," + a + ")";
    c.fillRect(0, 0, w, h);
  };
  if (g === "ticker") tvTicker(c, w, h, i, N, o);
  else if (typeof TV_NEW !== "undefined" && TV_NEW[g]) TV_NEW[g](c, w, h, i, N, o); // 4.6.8: из «Генератора масок»
  else if (TV_GEO.indexOf(g) >= 0) o.geoFree ? tvGeoFree(c, w, h, i, N, o) : tvGeoCab(c, w, h, i, N, o);
  else if (/^cab|^logocab(tz)?$|^tetris$|^domino$|^snakes?$|^pacman$|^fixer$|^tanks$|^barrels$|^duck$/.test(g)) {
    if (!o.cabs || !o.cabs.length) o.cabs = tvFakeCabs(w, h);
    tvCabPaint(c, w, h, u, o, N, i);
  }
  c.restore();
}
// ---- H.264 через WebCodecs → MP4
// 3.0.92: зависание на 5-м кадре (WebView2 / аппаратный кодировщик Windows) — сторож вместо вечного ожидания,
// перебор настроек кодировщика, запасной путь — MediaRecorder (MP4 H.264 в реальном времени)
const TV_WAIT_MS = 10000;
async function tvH264Try(cfg, w, h, W, H, fps, N, paint, prog) {
  const frames = [], keys = new Set();
  let avcC = null, err = null, lastOut = Date.now();
  const enc = new VideoEncoder({ output: (ch, meta) => {
    const b = new Uint8Array(ch.byteLength);
    ch.copyTo(b);
    if (ch.type === "key") keys.add(frames.length);
    frames.push(b);
    lastOut = Date.now();
    const d = meta && meta.decoderConfig && meta.decoderConfig.description;
    if (d && !avcC) avcC = d instanceof ArrayBuffer ? new Uint8Array(d.slice(0)) : new Uint8Array(d.buffer.slice(d.byteOffset, d.byteOffset + d.byteLength));
  }, error: (e) => {
    err = e || new Error("ошибка кодировщика");
  } });
  const fail = (msg) => {
    try {
      enc.close();
    } catch (e) {}
    throw err || new Error(msg);
  };
  try {
    enc.configure(cfg);
  } catch (e) {
    err = e;
    fail("кодировщик не настроился");
  }
  const cv = document.createElement("canvas");
  cv.width = W;
  cv.height = H;
  const c = cv.getContext("2d");
  for (let i = 0; i < N; i++) {
    if (err) fail("ошибка кодировщика");
    c.fillStyle = "#000";
    c.fillRect(0, 0, W, H);
    paint(c, i);
    const vf = new VideoFrame(cv, { timestamp: Math.round(i * 1e6 / fps), duration: Math.round(1e6 / fps) });
    try {
      enc.encode(vf, { keyFrame: i % fps === 0 });
    } catch (e) {
      err = e;
    }
    vf.close();
    // ждём, пока кодировщик разберёт очередь — но не вечно
    const t0 = Date.now();
    while (enc.encodeQueueSize > 3 && !err) {
      if (Date.now() - Math.max(t0, lastOut) > TV_WAIT_MS) fail("кодировщик завис (нет кадров больше 10 с)");
      await new Promise((r) => setTimeout(r, 5));
    }
    if (prog) await prog(i);
  }
  if (err) fail("ошибка кодировщика");
  let done = false;
  const fl = enc.flush().then(() => done = true, (e) => {
    err = e;
    done = true;
  });
  const t1 = Date.now();
  while (!done) {
    if (Date.now() - Math.max(t1, lastOut) > TV_WAIT_MS) fail("кодировщик не отдал последние кадры");
    await new Promise((r) => setTimeout(r, 10));
  }
  await fl;
  try {
    enc.close();
  } catch (e) {}
  if (err) throw err;
  if (frames.length < N) throw new Error("кодировщик отдал " + frames.length + " кадров из " + N);
  if (!avcC) throw new Error("кодировщик не отдал параметры H.264");
  return tvMuxer({ fourcc: "avc1", w: W, h: H, fps, frames, keys, avcC, name: "AVC Coding" });
}
// перепаковка записи MediaRecorder (MP4, обычно фрагментированный) в ровные fps: берём сжатые кадры H.264 как есть
function tvRemuxMp4(buf, W, H, fps, N) {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength), str = (o) => String.fromCharCode(buf[o + 4], buf[o + 5], buf[o + 6], buf[o + 7]);
  const kids = (a, b) => {
    const out = [];
    for (let o = a; o + 8 <= b;) {
      let sz = dv.getUint32(o), hd = 8;
      if (sz === 1) {
        sz = dv.getUint32(o + 8) * 4294967296 + dv.getUint32(o + 12);
        hd = 16;
      } else if (sz === 0) sz = b - o;
      if (sz < 8 || o + sz > b) break;
      out.push({ t: str(o), o, e: o + sz, d: o + hd });
      o += sz;
    }
    return out;
  };
  const find = (list, path) => {
    let cur = list;
    let box = null;
    for (const t of path) {
      box = cur.find((x) => x.t === t);
      if (!box) return null;
      cur = kids(box.d + ({ stsd: 8, dref: 8 }[t] || 0), box.e);
    }
    return box;
  };
  const top = kids(0, buf.length), moov = top.find((x) => x.t === "moov");
  if (!moov) return null;
  const trak = kids(moov.d, moov.e).find((x) => x.t === "trak");
  if (!trak) return null;
  const stsd = find(kids(trak.d, trak.e), ["mdia", "minf", "stbl", "stsd"]);
  if (!stsd) return null;
  const ent = kids(stsd.d + 8, stsd.e)[0];
  if (!ent || !/^avc[13]$/.test(ent.t)) return null;
  const avcBox = kids(ent.d + 78, ent.e).find((x) => x.t === "avcC");
  if (!avcBox) return null;
  const avcC = buf.slice(avcBox.d, avcBox.e), frames = [];
  // фрагменты: moof → traf → trun (размеры кадров), данные — в следующем mdat
  for (let k = 0; k < top.length; k++) {
    if (top[k].t !== "moof") continue;
    const moof = top[k], traf = kids(moof.d, moof.e).find((x) => x.t === "traf");
    if (!traf) continue;
    const tk = kids(traf.d, traf.e), tfhd = tk.find((x) => x.t === "tfhd");
    let defSize = 0;
    if (tfhd) {
      const fl = dv.getUint32(tfhd.d) & 0xFFFFFF;
      let q = tfhd.d + 8;
      if (fl & 1) q += 8;
      if (fl & 2) q += 4;
      if (fl & 8) q += 4;
      if (fl & 0x10) defSize = dv.getUint32(q);
    }
    for (const trun of tk.filter((x) => x.t === "trun")) {
      const fl = dv.getUint32(trun.d) & 0xFFFFFF, n = dv.getUint32(trun.d + 4);
      let q = trun.d + 8, pos = moof.o;
      if (fl & 1) {
        pos = moof.o + dv.getInt32(q);
        q += 4;
      } else {
        const md = top.slice(k + 1).find((x) => x.t === "mdat");
        pos = md ? md.d : 0;
      }
      if (fl & 4) q += 4;
      for (let j = 0; j < n; j++) {
        if (fl & 0x100) q += 4;
        let sz = defSize;
        if (fl & 0x200) {
          sz = dv.getUint32(q);
          q += 4;
        }
        if (fl & 0x400) q += 4;
        if (fl & 0x800) q += 4;
        if (sz > 0 && pos + sz <= buf.length) frames.push(buf.slice(pos, pos + sz));
        pos += sz;
      }
    }
  }
  if (!frames.length) {
    // не фрагментированный (Safari): stsz + stco/co64 (один кадр на кусок не гарантирован — идём по stsc)
    const stbl = find(kids(trak.d, trak.e), ["mdia", "minf", "stbl"]);
    if (!stbl) return null;
    const sb = kids(stbl.d, stbl.e), stsz = sb.find((x) => x.t === "stsz"), stco = sb.find((x) => x.t === "stco" || x.t === "co64"), stsc = sb.find((x) => x.t === "stsc");
    if (!stsz || !stco || !stsc) return null;
    const one = dv.getUint32(stsz.d + 4), cnt = dv.getUint32(stsz.d + 8), sizes = [];
    for (let j = 0; j < cnt; j++) sizes.push(one || dv.getUint32(stsz.d + 12 + j * 4));
    const nc = dv.getUint32(stco.d + 4), offs = [];
    for (let j = 0; j < nc; j++) offs.push(stco.t === "co64" ? dv.getUint32(stco.d + 8 + j * 8) * 4294967296 + dv.getUint32(stco.d + 12 + j * 8) : dv.getUint32(stco.d + 8 + j * 4));
    const ne = dv.getUint32(stsc.d + 4), runs = [];
    for (let j = 0; j < ne; j++) runs.push([dv.getUint32(stsc.d + 8 + j * 12), dv.getUint32(stsc.d + 12 + j * 12)]);
    let si = 0;
    for (let ch = 0; ch < nc && si < cnt; ch++) {
      let per = runs[0][1];
      for (const [f, sp] of runs) if (ch + 1 >= f) per = sp;
      let pos = offs[ch];
      for (let j = 0; j < per && si < cnt; j++, si++) {
        frames.push(buf.slice(pos, pos + sizes[si]));
        pos += sizes[si];
      }
    }
  }
  if (!frames.length) return null;
  if (N && frames.length > N) frames.length = N; // ровно столько кадров, сколько нарисовали
  // ключевые кадры — по NAL IDR (тип 5) внутри кадра
  const keys = new Set();
  frames.forEach((f, j) => {
    for (let o = 0; o + 5 <= f.length;) {
      const len = (f[o] << 24 | f[o + 1] << 16 | f[o + 2] << 8 | f[o + 3]) >>> 0;
      if ((f[o + 4] & 31) === 5) {
        keys.add(j);
        break;
      }
      if (!len) break;
      o += 4 + len;
    }
  });
  if (!keys.has(0)) return null;
  return tvMuxer({ fourcc: "avc1", w: W, h: H, fps, frames, keys, avcC, name: "AVC Coding", span: N });
}
// запасной путь: MediaRecorder пишет canvas в реальном времени (Edge / Chrome / Safari умеют MP4 H.264)
async function tvH264Rec(w, h, W, H, fps, N, paint, prog) {
  if (typeof MediaRecorder === "undefined") throw new Error("нет MediaRecorder");
  const mt = ["video/mp4;codecs=avc1.640028", "video/mp4;codecs=avc1.4d0028", "video/mp4;codecs=avc1", "video/mp4"].find((t) => MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported(t));
  if (!mt) throw new Error("запись MP4 в этом браузере недоступна");
  const cv = document.createElement("canvas");
  cv.width = W;
  cv.height = H;
  // requestFrame есть не везде (старый WebKit) — тогда поток с обычной частотой кадров
  const c = cv.getContext("2d"), stream0 = cv.captureStream(0), t0k = stream0.getVideoTracks()[0], manual = !!(t0k && t0k.requestFrame);
  if (!manual) stream0.getTracks().forEach((t) => t.stop());
  const stream = manual ? stream0 : cv.captureStream(fps), track = manual ? t0k : null, chunks = [];
  const rec = new MediaRecorder(stream, { mimeType: mt, videoBitsPerSecond: Math.round(Math.min(80e6, Math.max(4e6, W * H * fps * 0.12))) });
  rec.ondataavailable = (e) => {
    if (e.data && e.data.size) chunks.push(e.data);
  };
  const stopped = new Promise((r) => rec.onstop = r);
  const draw = (i) => {
    c.fillStyle = "#000";
    c.fillRect(0, 0, W, H);
    paint(c, i);
  };
  draw(0);
  rec.start(1000);
  const t0 = performance.now();
  for (let i = 0; i < N; i++) {
    draw(i);
    if (track && track.requestFrame) track.requestFrame(); // ровно один кадр записи на каждый нарисованный
    const due = t0 + (i + 1) * 1000 / fps;
    await new Promise((r) => setTimeout(r, Math.max(0, due - performance.now())));
    if (prog) await prog(i);
  }
  // запас: ещё два кадра последней картинки — MediaRecorder иногда теряет хвост; лишнее обрежем
  for (let x = 0; x < 2; x++) {
    if (track && track.requestFrame) track.requestFrame();
    await new Promise((r) => setTimeout(r, 1000 / fps));
  }
  await new Promise((r) => setTimeout(r, 300));
  rec.stop();
  await stopped;
  stream.getTracks().forEach((t) => t.stop());
  const raw = new Uint8Array(await new Blob(chunks, { type: "video/mp4" }).arrayBuffer());
  // ровные fps для медиасервера; не разобрали — отдаём запись как есть (она тоже играется)
  let fixed = null;
  try {
    fixed = tvRemuxMp4(raw, W, H, fps, N);
  } catch (e) {
    fixed = null;
  }
  return fixed || raw;
}
async function tvH264(w, h, fps, N, paint, prog) {
  const W = w + (w & 1), H = h + (h & 1), mbs = Math.ceil(W / 16) * Math.ceil(H / 16);
  const lv = mbs <= 8192 ? "28" : mbs <= 22080 ? "32" : mbs <= 36864 ? "33" : "3C";
  const br = Math.round(Math.min(80e6, Math.max(4e6, W * H * fps * 0.12)));
  const errs = [];
  if (typeof VideoEncoder !== "undefined") {
    const tried = new Set();
    outer: for (const hw of ["prefer-software", "no-preference", "prefer-hardware"]) for (const lat of ["quality", "realtime"]) for (const pr of ["6400", "4D00", "4200"]) for (const l of [lv, "33", "34", "3C"]) {
      const cfg = { codec: "avc1." + pr + l, width: W, height: H, bitrate: br, framerate: fps, avc: { format: "avc" }, hardwareAcceleration: hw, latencyMode: lat };
      let ok = false;
      try {
        ok = (await VideoEncoder.isConfigSupported(cfg)).supported;
      } catch (e) {}
      if (!ok) continue;
      const sig = hw + lat + pr;
      if (tried.has(sig)) continue; // уровень другой — тот же кодировщик; один раз на профиль
      tried.add(sig);
      try {
        return await tvH264Try(cfg, w, h, W, H, fps, N, paint, prog);
      } catch (e) {
        errs.push(hw + "/" + lat + "/" + pr + ": " + (e && e.message || e));
        if (errs.length >= 3) break outer; // три неудачи — дальше запись MediaRecorder
      }
      break;
    }
  } else errs.push("нет WebCodecs");
  try {
    return await tvH264Rec(w, h, W, H, fps, N, paint, prog);
  } catch (e) {
    errs.push("запись: " + (e && e.message || e));
  }
  throw new Error("H.264 не получилось: " + errs.join("; "));
}
// ---- DXV / HAP: кадр → DXT1 → упаковка → MOV
async function tvDxtVideo(cd, w, h, fps, N, paint, prog) {
  const cv = document.createElement("canvas");
  cv.width = w;
  cv.height = h;
  const c = cv.getContext("2d", { willReadFrequently: true }), frames = [];
  for (let i = 0; i < N; i++) {
    paint(c, i);
    const px = c.getImageData(0, 0, w, h).data;
    frames.push(cd.k === "dxv" ? tvDxvFrame(tvDxt1(px, w, h, 16)) : cd.k === "hapa" ? tvHapFrame(tvDxt5(px, w, h, 4), true) : cd.k === "dxva" ? tvDxvFrame5(tvDxt5(px, w, h, 16, true)) : tvHapFrame(tvDxt1(px, w, h, 4)));
    if (prog) await prog(i);
  }
  return tvMuxer({ qt: true, fourcc: cd.four, w, h, fps, frames, name: cd.cn, depth: cd.depth });
}
// ---- одно видео: фон (PNG маски), генерация, кодек ТЗ
// 3.1.5: главная надпись маски — поверх генерации. Рисуем ту же картинку без надписи (у всех экранов),
// отличия — это надпись; из них прозрачный слой, который кладётся поверх каждого кадра
async function tvNoTitle(fn) {
  const saved = project.screens.map((st) => [st.line1Enabled, st.line2Enabled, st.line3Enabled]);
  project.screens.forEach((st) => {
    st.line1Enabled = false;
    st.line2Enabled = false;
    st.line3Enabled = false;
  });
  try {
    return await fn();
  } finally {
    project.screens.forEach((st, k) => {
      [st.line1Enabled, st.line2Enabled, st.line3Enabled] = saved[k];
    });
  }
}
async function tvCapLayer(png, geo, png2) {
  try {
    if (!png || !geo) return null;
    // 4.6.20: png2 — та же маска без надписи уже готова (превью): проект не трогаем
    const r2 = png2 ? { png: png2 } : await tvNoTitle(() => geo.kind === "out" ? renderOutPNG(geo.m, geo.scr) : geo.kind === "field" ? renderFieldPNG(geo.f) : renderPNG(geo.st));
    if (!r2 || !r2.png) return null;
    const a = await tvBitmap(png), b = await tvBitmap(r2.png), W = a.width, H = a.height;
    if (b.width !== W || b.height !== H) return null;
    const cv = document.createElement("canvas");
    cv.width = W;
    cv.height = H;
    const c = cv.getContext("2d", { willReadFrequently: true });
    c.drawImage(b, 0, 0);
    const B = c.getImageData(0, 0, W, H).data;
    c.clearRect(0, 0, W, H);
    c.drawImage(a, 0, 0);
    const im = c.getImageData(0, 0, W, H), A = im.data;
    let any = 0, x0 = W, y0 = H, x1 = -1, y1 = -1;
    for (let p = 0; p < A.length; p += 4) {
      const d = Math.max(Math.abs(A[p] - B[p]), Math.abs(A[p + 1] - B[p + 1]), Math.abs(A[p + 2] - B[p + 2]));
      const al = d < 4 ? 0 : Math.min(255, d * 4);
      A[p + 3] = al;
      if (al > 40) {
        // 3.1.16: где стоит главная надпись — игровые надписи (GAME OVER, READY!) обходят её
        any = 1;
        const q = p >> 2, x = q % W, y = (q - x) / W;
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      } else if (al) any = any || 2;
    }
    if (!any) return null;
    c.putImageData(im, 0, 0);
    return { cap: cv, clean: b, box: x1 >= 0 ? { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 } : null };
  } catch (e) {
    return null;
  }
}
// 3.1.16: нарезка — генерация идёт по ЦЕЛОЙ исходной маске (как экран видят зрители), потом каждый кадр
// режется на части и укладывается так же, как PNG нарезки (те же места, разделители и подписи).
// После сборки частей на экране картинка цельная: Pac-Man, змейки, бегущая строка идут без разрывов на стыках.
async function tvMakeCut(c, w, h, name, label, onFrame, gen) {
  const cfg = gen ? { ...tvCfg(), gen } : tvCfg(), cd = tvCodecFor(label, cfg), alpha = !!cd && (cd.k === "hapa" || cd.k === "dxva");
  if (!cd) throw new Error("для этого типа ТЗ тестовые видео не делаются");
  const G = cutGeom(c);
  if (!G) throw new Error("у нарезки нет исходной маски");
  if (G.W !== w || G.H !== h) throw new Error("размер нарезки изменился — пересохраните ТЗ");
  const W0 = G.W0, H0 = G.H0, TP = cfg.gen === "ticker" ? tvTickerPlan(W0, H0, cfg.text, tvOpt(cfg, cfg.gen), cfg.fps, cfg.dur) : null, N = TP ? TP.N : cfg.dur * cfg.fps;
  // исходная маска — как в частях нарезки: без главной надписи
  const st2 = { ...G.st, line1Enabled: false, line2Enabled: false, line3Enabled: false };
  const r = await renderBands(W0, H0, (x) => drawMask(x, st2, 1, guidesOf(st2)));
  const bg = await tvBitmap(r.png);
  let logo = null;
  if (tvNeedLogo(cfg.gen)) {
    try {
      logo = cfg.gen === "logocabtz" ? await tvAppLogoImg() : await tvLogoImg("i");
    } catch (e) {
      logo = null;
    }
  }
  const o = { bg: cfg.mask === false || alpha ? null : bg, alpha, gen: cfg.gen, fps: cfg.fps, name, codec: cd.name, text: cfg.text, geoFree: cfg.geo === "free", opt: tvOpt(cfg, cfg.gen), logo, cabs: tvCabs(G.st), tkM: TP ? TP.m : 0 };
  const mk = (cw, ch) => {
    const cv = document.createElement("canvas");
    cv.width = cw;
    cv.height = ch;
    return cv;
  };
  const full = mk(W0, H0), fx = full.getContext("2d");
  // крупные метки нарезки (если включены) — на маске, поверх генерации, режутся вместе с ней
  let big = null;
  if (c.big.on && cfg.mask !== false && !alpha) {
    big = mk(W0, H0);
    paintCutBig(big.getContext("2d"), c, G, 1);
  }
  // разметка нарезки (подписи частей, разделители, линии разреза) — поверх уложенных частей
  const over = mk(w, h);
  if (cfg.mask !== false && !alpha) paintCut(over.getContext("2d"), c, 1, true); // без маски — без разметки нарезки, только генерация
  const paint = (x, i) => {
    tvPaint(fx, W0, H0, i, N, o);
    if (big) fx.drawImage(big, 0, 0);
    if (alpha) x.clearRect(0, 0, w, h);
    else {
      x.fillStyle = "#000";
      x.fillRect(0, 0, w, h);
    }
    for (const p of G.parts) x.drawImage(full, p.sx, p.sy, p.w, p.h, p.dx, p.dy, p.w, p.h);
    x.drawImage(over, 0, 0);
  };
  let last = 0;
  const prog = async (i) => {
    if (i - last >= 4 || i === N - 1) {
      last = i;
      if (onFrame) onFrame(i + 1, N);
      await tick();
    }
  };
  const data = cd.k === "h264" ? await tvH264(w, h, cfg.fps, N, paint, prog) : await tvDxtVideo(cd, w, h, cfg.fps, N, paint, prog);
  if (bg && bg.close) bg.close();
  return { data, ext: cd.ext };
}
async function tvMakeOne(png, w, h, name, label, onFrame, cabs, geo, gen) {
  if (geo && geo.kind === "cut") return tvMakeCut(geo.c, w, h, name, label, onFrame, gen);
  const cfg = gen ? { ...tvCfg(), gen } : tvCfg(), cd = tvCodecFor(label, cfg), alpha = !!cd && (cd.k === "hapa" || cd.k === "dxva");
  if (!cd) throw new Error("для этого типа ТЗ тестовые видео не делаются");
  // 4.6.19: бегущая строка — длина ролика под удобную скорость чтения (стык без скачка)
  const TP = cfg.gen === "ticker" ? tvTickerPlan(w, h, cfg.text, tvOpt(cfg, cfg.gen), cfg.fps, cfg.dur) : null, N = TP ? TP.N : cfg.dur * cfg.fps, bg = png ? await tvBitmap(png) : null;
  let logo = null;
  if (tvNeedLogo(cfg.gen)) {
    try {
      logo = cfg.gen === "logocabtz" ? await tvAppLogoImg() : await tvLogoImg("i"); // только значок, без надписи
    } catch (e) {
      logo = null;
    }
  }
  const o = { bg, gen: cfg.gen, fps: cfg.fps, name, codec: cd.name, text: cfg.text, geoFree: cfg.geo === "free", opt: tvOpt(cfg, cfg.gen), logo, cabs: cabs || null, tkM: TP ? TP.m : 0 };
  // генерации — по маске без главной надписи; надпись одна, поверх (нигде не дублируется обрывками)
  const L = await tvCapLayer(png, geo), cap = L ? L.cap : null;
  if (L && L.clean) o.bg = L.clean;
  if (L && L.box) o.capBox = L.box;
  // 3.1.16: «Без маски» — только генерация на чёрном: без маски и главной надписи
  const noMask = cfg.mask === false || alpha;
  if (noMask) o.bg = null;
  o.alpha = alpha;
  const paint = (c, i) => {
    tvPaint(c, w, h, i, N, o);
    if (cap && !noMask) c.drawImage(cap, 0, 0, w, h); // главная надпись — поверх генерации
  };
  let last = 0;
  const prog = async (i) => {
    if (i - last >= 4 || i === N - 1) {
      last = i;
      if (onFrame) onFrame(i + 1, N);
      await tick();
    }
  };
  const data = cd.k === "h264" ? await tvH264(w, h, cfg.fps, N, paint, prog) : await tvDxtVideo(cd, w, h, cfg.fps, N, paint, prog);
  if (bg && bg.close) bg.close();
  return { data, ext: cd.ext };
}
// ---- все видео для архива ТЗ: [{name, data}] в папке test-video
// 4.6.11: пока считаются видео — превью генерации и холст не перерисовываются (всё время процессора — кодированию)
let tvRenderBusy = 0;
async function tvForTZ(pngs, folder, label) {
  tvRenderBusy++;
  try {
    return await tvForTZRun(pngs, folder, label);
  } finally {
    tvRenderBusy = Math.max(0, tvRenderBusy - 1);
    if (!tvRenderBusy) {
      if (typeof tvPrevKick === "function") tvPrevKick();
      if (typeof drawHeld !== "undefined" && drawHeld) {
        drawHeld = false;
        requestDraw();
      }
    }
  }
}
async function tvForTZRun(pngs, folder, label) {
  // 3.0.97: каждая маска отдельно — ошибка одной не отменяет остальные; причины — в test-video/ERRORS.txt
  // 4.6.18: только отмеченные маски, у каждой — своя генерация
  const out = [], errs = [], list = pngs.filter((p) => !p.noFile && p.png && tvPer(p.key).on);
  let total = 0;
  for (let n = 0; n < list.length; n++) {
    const p = list[n], base = p.file.slice(folder.length).replace(/\.png$/i, "");
    try {
      const r = await tvMakeOne(p.png, p.w, p.h, base, label, (k, N) => busy("Тестовое видео ".concat(n + 1, " из ").concat(list.length, " (").concat(p.w, "×").concat(p.h, "): кадр ").concat(k, " из ").concat(N, "…")), tvGeoCabs(p.geo), p.geo, tvPer(p.key).gen);
      if (!r.data || !r.data.length) throw new Error("кодировщик вернул пустой файл");
      total += r.data.length;
      if (total > 3.6e9) throw new Error("тестовые видео выходят больше 3,6 ГБ — архив не соберётся; уменьшите длительность или кадры/с");
      out.push({ name: "".concat(folder, "test-video/").concat(base, "_test.").concat(r.ext), data: r.data });
    } catch (e) {
      errs.push(base + ": " + (e && e.message || e));
      if (/3,6 ГБ/.test(String(e && e.message))) break;
    }
  }
  if (errs.length) {
    const env = ["VideoEncoder", "MediaRecorder", "createImageBitmap", "OffscreenCanvas"].map((k) => k + ": " + (typeof window[k] !== "undefined" ? "есть" : "нет")).join(", ");
    const txt = "Test video errors / Ошибки тестовых видео (" + (typeof APP_VERSION !== "undefined" ? APP_VERSION : "") + ")\n\n" + errs.join("\n") + "\n\n" + env + "\n" + navigator.userAgent + "\n";
    out.push({ name: folder + "test-video/ERRORS.txt", data: new TextEncoder().encode(txt) });
    tvForTZ.lastErr = "тестовые видео сделаны не все (" + (list.length - errs.length) + " из " + list.length + "). Причина — " + errs[0] + ".";
  } else tvForTZ.lastErr = "";
  return out;
}
if (typeof module !== "undefined" && module.exports) module.exports = { tvDxt1, tvDxvFrame, tvSnappy, tvHapFrame, tvMuxer, tvPaint };
