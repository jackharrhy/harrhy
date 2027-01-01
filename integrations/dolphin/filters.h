// SPDX-License-Identifier: GPL-2.0-or-later
#pragma once
// Keep one exact byte identity per draw. Only new literals need packing.
static int literal = 0, texture = 0;
void drawpack(string &dst, S v, u32 stride) {
  if (!literal) {
    add(dst, v);
    return;
  }
  int n = int(v.size()) - 3;
  put(dst, n);
  put(dst, stride);
  dst += v.substr(0, 3);
  v.remove_prefix(3);
  for (u32 k = 0; k < stride; k++) {
    u8 old = 0;
    for (int p = k; p < n; p += stride) {
      u8 x = v[p];
      dst += char(literal == 1 ? x : x - old);
      old = x;
    }
  }
}
string drawread(S &src) {
  if (!literal)
    return string(blob(src));
  int n = get(src), stride = get(src);
  string v(pop(src, 3));
  v.resize(n + 3);
  for (int k = 0; k < stride; k++) {
    u8 old = 0;
    for (int p = k; p < n; p += stride) {
      u8 x = pop(src, 1)[0];
      if (literal != 1)
        x += old;
      v[3 + p] = char(x);
      old = x;
    }
  }
  return v;
}
void tpack(string &b, S x) {
  if (!texture || texture >= 20) {
    b += x;
    return;
  }
  string z;
  z.resize(ZSTD_compressBound(x.size()));
  auto n = ZSTD_compress(z.data(), z.size(), x.data(), x.size(), texture);
  check(!ZSTD_isError(n));
  z.resize(n);
  if (n >= x.size()) {
    put(b, 0);
    b += x;
  } else
    add(b, z);
}
S tread(S &b, u32 n, deque<string> &store) {
  if (!texture || texture >= 20)
    return pop(b, n);
  auto tx = blob(b);
  if (!tx.size())
    return pop(b, n);
  string &x = store.emplace_back(n, 0);
  check(ZSTD_decompress(x.data(), n, tx.data(), tx.size()) == n);
  return x;
}
