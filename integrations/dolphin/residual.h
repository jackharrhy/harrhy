// SPDX-License-Identifier: GPL-2.0-or-later
#pragma once
// Binary arithmetic code with a causal model. Probabilities persist until
// reset. All predictions affect compression only. Every word has a full-width
// escape.
struct Bits {
  vector<u16> p = vector<u16>(2048 * 64, 2048);
  u32 low = 0, high = ~0u, code = 0;
  string out;
  S in;
  void clear() { fill(p.begin(), p.end(), 2048); }
  void begin() {
    low = 0;
    high = ~0u;
    out.clear();
  }
  void start(S input) {
    begin();
    in = input;
    code = 0;
    for (int i = 0; i < 4; i++)
      advance();
  }
  void advance() { code = (code << 8) | u8(pop(in, 1)[0]); }
  template <bool read> int bit(int idx, int b) {
    int prob = p[idx];
    u32 mid = low + u32((u64(high - low) * prob) >> 12);
    if constexpr (read)
      b = code > mid;
    if (b) {
      low = mid + 1;
      p[idx] = prob - (prob >> 5);
    } else {
      high = mid;
      p[idx] = prob + ((4096 - prob) >> 5);
    }
    while ((low ^ high) < 0x1000000) {
      if constexpr (read)
        advance();
      else
        out += char(low >> 24);
      low <<= 8;
      high = (high << 8) | 255;
    }
    return b;
  }
  template <bool read> int number(int ctx, int z) {
    int len = 0, n = z + 1, base = ctx * 64;
    while (len < 16 && bit<read>(base + len, n >= (2 << len)))
      len++;
    int v = 1;
    for (int k = len - 1; k >= 0; --k)
      v = v * 2 +
          bit<read>(base + 16 + min(len, 6) * 6 + min(k, 5), (n >> k) & 1);
    return v - 1;
  }
  void finish() {
    for (int j = 3; j >= 0; j--)
      out += char(low >> (j * 8));
  }
};
struct Predictor {
  Bits bits;
  struct Pair {
    u64 key;
    int index;
  };
  array<Pair, 4096> cache{};
  unordered_map<u32, string> penult;
  void clear() {
    penult.clear();
    bits.clear();
    cache.fill({});
  }
  static int word(S s, int i) {
    return (int16_t)Common::swap16((const u8 *)s.data() + i);
  }
  static int mag(int v) { return min(7, int(bit_width(unsigned(abs(v))))); }
  template <bool read>
  void process(int mode, u32 address, string &old, string &cur) {
    int n = old.size();
    auto &before = penult[address];
    bool prior = before.size() == old.size();
    before.resize(n);
    int step = n % 12 ? 2 : 12;
    if (mode >= 6 && prior && step == 12)
      cache.fill({});
    int copy = -1;
    int ma[6]{}, last[6]{}, e[6]{}, scale = 0;
    for (int i = 0; i + 1 < n; i += 2) {
      int j = (i % step) / 2;
      int pos = word(old, i), vel = int16_t(pos - word(before, i));
      if (mode >= 6 && prior && step == 12 && !(i % 6)) {
        u64 key = 0;
        memcpy(&key, old.data() + i, 6);
        auto &slot = cache[(key * 0x9e3779b97f4a7c15ULL) >> 52];
        copy = (slot.key == key && slot.index < i &&
                !memcmp(old.data() + slot.index, old.data() + i, 6))
                   ? slot.index
                   : -1;
        slot = {key, i};
      }
      int prediction = 0;
      if (prior)
        switch (mode) {
        default:
          break;
        case 6:
        case 7:
        case 8:
        case 9:
        case 10:
        case 11:
          prediction = vel;
          break;
        case 1:
          prediction = vel;
          break;
        case 2:
          prediction = last[j];
          break;
        case 3:
          prediction = vel + ma[j] / 4;
          break;
        case 4:
          prediction = (2 * vel + last[j]) / 3;
          break;
        case 5:
          prediction = (vel + last[j]) / 2;
          break;
        }
      int ctx = ((prior ? int(j >= 3) + 1 : 0) * 8 + mag(vel)) * 64 +
                mag(e[j]) * 8 + mag(scale / 4);
      if (mode >= 7) {
        int a = mag(abs(last[j] - vel)), b = mag(scale / 4);
        if (mode == 7)
          ctx = ((prior ? int(j >= 3) + 1 : 0) * 8 + mag(vel)) * 64 + a * 8 + b;
        if (mode == 8)
          ctx = ((prior ? int(j >= 3) + 1 : 0) * 8 + min(mag(vel), 3) +
                 4 * (vel < 0)) *
                    64 +
                mag(e[j]) * 8 + b;
        if (mode == 9 || mode == 10 || mode == 11)
          ctx = ((prior ? int(j >= 3) + 1 : 0) * 8 + min(mag(vel), 3) +
                 4 * (vel < 0)) *
                    64 +
                min(7, (a + mag(e[j])) / 2) * 8 + b;
      }
      if (copy >= 0 && mode != 11) {
        prediction = int16_t(word(cur, copy + i % 6) - pos);
        ctx = 1536 + ((j >= 3) * 64) + mag(vel) * 8 + mag(scale / 4);
      }
      int diff = read ? 0 : int16_t(word(cur, i) - pos - prediction);
      if (mode >= 8 && mode != 10 && vel < 0)
        diff = int16_t(-diff);
      int v = bits.number<read>(ctx, (diff * 2) ^ (diff >> 31));
      int delta = prediction + (mode >= 8 && mode != 10 && vel < 0 ? -1 : 1) *
                                   ((v >> 1) ^ -(v & 1));
      int value = pos + delta;
      if constexpr (read) {
        cur[i] = char(value >> 8);
        cur[i + 1] = char(value);
      }
      ma[j] = ma[j] * 3 / 4 + int16_t(delta - vel);
      last[j] = delta;
      e[j] = v;
      scale = scale * 3 / 4 + v;
    }
  }
};
