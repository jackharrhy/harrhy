// SPDX-License-Identifier: GPL-2.0-or-later
#include "trace.h"
#include <lzma.h>
#include <thread>
#include <cstdlib>
static bool paced = std::getenv("GX_PACED") != nullptr;
#include <array>
#include <deque>
#include <fstream>
#include <functional>
using bytevec = vector<u8>;
void put(string &b, u32 n) {
  while (n >= 128) {
    b.push_back((n & 127) | 128);
    n >>= 7;
  }
  b.push_back(n);
}
u32 get(S &b) {
  u32 x = 0;
  for (int i = 0; i <= 28; i += 7) {
    u8 c = at<u8>(b, 0);
    b.remove_prefix(1);
    x |= (c & 127) << i;
    if (c < 128)
      return x;
  }
  abort();
}
void add(string &b, S v) {
  put(b, v.size());
  b += v;
}
S pop(S &b, u32 n) {
  auto v = sub(b, 0, n);
  b.remove_prefix(n);
  return v;
}
S blob(S &b) {
  auto n = get(b);
  return pop(b, n);
}
enum Lane { OPS, DRAWS, XF, WRITES, TEX, LOW, HIGH, REFS, CNT };
constexpr static const char *names[] = {"ops",     "draw", "xf",   "writes",
                                        "texture", "low",  "high", "refs"};
using Buffers = array<string, CNT>;
using Reader = array<S, CNT>;
#include "filters.h"
#include "motion.h"
#include "xf.h"
struct Encode : Decode {
  Buffers b;
  unordered_map<string, u32> dict;
  Pose h;
  Mat mat;
  size_t retained = 0;
  void OnCommand(const u8 *d, u32 n) override {
    S v((char *)d, n);
    string &ctl = b[OPS];
    if (kind == DRAW) {
      ctl += 'D';
      auto [it, ins] = dict.try_emplace(string(v), dict.size() + 1);
      if (ins) {
        put(b[DRAWS], 0);
        drawpack(b[DRAWS], v, stride);
        retained += n;
      } else
        put(b[DRAWS], it->second);
    } else if (kind >= XFM && kind <= XFL) {
      ctl += 'M';
      ctl += v.substr(0, 5);
      mat.encode(v.substr(5), b[REFS], b[XF]);
    } else {
      ctl += 'L';
      add(ctl, v);
    }
  }
  void frame(const Frame &f) {
    for (auto &x : b)
      x.clear();
    parse(f.fifo);
    string &m = b[WRITES];
    put(m, f.lo);
    put(m, f.hi);
    put(m, f.w.size());
    for (auto &w : f.w) {
      put(m, w.pos);
      put(m, w.addr);
      put(m, w.type);
      put(m, w.data.size());
      if (w.type != 4) {
        tpack(b[TEX], w.data);
        continue;
      }
    }
    h.encode(f, b);
  }
};
struct Receive {
  vector<string> dict;
  Pose h;
  Mat mat;
  string fifo;
  deque<string> tex;
  Frame decode(Reader r) {
    tex.clear();
    fifo.clear();
    S &ctl = r[OPS];
    while (ctl.size()) {
      char tag = pop(ctl, 1)[0];
      if (tag == 'D') {
        auto id = get(r[DRAWS]);
        if (!id) {
          dict.push_back(drawread(r[DRAWS]));
          id = dict.size();
        }
        check(id <= dict.size());
        fifo += dict[id - 1];
      } else if (tag == 'M') {
        S head = pop(ctl, 5);
        fifo += head;
        mat.decode((u8(head[2]) + 1) * 4, r[REFS], r[XF], fifo);
      } else {
        check(tag == 'L');
        fifo += blob(ctl);
      }
    }
    auto &m = r[WRITES];
    Frame f;
    f.fifo = fifo;
    f.lo = get(m);
    f.hi = get(m);
    u32 num = get(m);
    auto &w = f.w;
    string tmp;
    vector<u32> sizes;
    for (u32 j = 0; j < num; j++) {
      auto pos = get(m), a = get(m), type = get(m), n = get(m);
      if (n > tmp.size())
        tmp.resize(n);
      sizes.push_back(n);
      w.push_back({pos, a, u8(type), type == 4 ? S() : tread(r[TEX], n, tex)});
    }
    for (size_t j = 0; j < w.size(); j++)
      if (w[j].type == 4)
        w[j].data = S(tmp.data(), sizes[j]);
    h.decode(w, r);
    for (auto s : r)
      check(s.empty());
    return f;
  }
};
void valid(size_t x) {
  if (ZSTD_isError(x)) {
    fprintf(stderr, "%s\n", ZSTD_getErrorName(x));
    abort();
  }
}
struct Stream {
  ZSTD_CCtx *c = ZSTD_createCCtx();
  ZSTD_DCtx *d = ZSTD_createDCtx();
  string z, dec;
  size_t cost = 0;
  void reset(int level) {
    valid(ZSTD_CCtx_reset(c, ZSTD_reset_session_and_parameters));
    valid(ZSTD_DCtx_reset(d, ZSTD_reset_session_only));
    valid(ZSTD_CCtx_setParameter(c, ZSTD_c_compressionLevel, level));
  }
  bool pack = false;
  bool copy = false;
  void encode(S x, size_t headroom = 0) {
    if (pack) {
      z.clear();
      if (x.empty())
        return;
      z.resize(1 + ZSTD_compressBound(x.size()));
      auto n = ZSTD_compress(z.data() + 1, z.size() - 1, x.data(), x.size(), 6);
      valid(n);
      z[0] = 0;
      z.resize(n + 1);
      // Expensive search is reserved for large startup packets.
      if (x.size() >= 262144 && n * 10 < x.size() * 9) {
        string alt(1 + lzma_stream_buffer_bound(x.size()), 0);
        size_t op = 1;
        check(lzma_easy_buffer_encode(
                  (headroom >= 220000 ? texture - 20 : 1), LZMA_CHECK_CRC32,
                  nullptr, (const uint8_t *)x.data(), x.size(),
                  (uint8_t *)alt.data(), &op, alt.size()) == LZMA_OK);
        if (op < z.size()) {
          alt[0] = 1;
          alt.resize(op);
          z.swap(alt);
        }
      }
      if (z.size() > x.size()) {
        z.assign(1, 2);
        z += x;
      }
      cost += z.size();
      return;
    }
    if (copy) {
      z = x;
      cost += z.size();
      return;
    }
    z.clear();
    if (x.empty())
      return;
    z.resize(ZSTD_compressBound(x.size()) + 262144);
    ZSTD_inBuffer in{x.data(), x.size(), 0};
    ZSTD_outBuffer out{z.data(), z.size(), 0};
    size_t left = ZSTD_compressStream2(c, &out, &in, ZSTD_e_flush);
    valid(left);
    check(!left && in.pos == in.size);
    z.resize(out.pos);
    cost += z.size();
  }
  S decode(S v, size_t size) {
    if (pack && size) {
      auto fmt = u8(pop(v, 1)[0]);
      if (fmt == 2) {
        check(v.size() == size);
        return v;
      }
      dec.resize(size);
      if (fmt == 0)
        check(ZSTD_decompress(dec.data(), size, v.data(), v.size()) == size);
      else {
        u64 mem = 64 << 20;
        size_t ip = 0, op = 0;
        check(fmt == 1 &&
              lzma_stream_buffer_decode(&mem, 0, nullptr, (const u8 *)v.data(),
                                        &ip, v.size(), (u8 *)dec.data(), &op,
                                        size) == LZMA_OK &&
              ip == v.size() && op == size);
      }
      return dec;
    }
    if (copy) {
      check(v.size() == size);
      return v;
    }
    if (!size) {
      check(v.empty());
      return {};
    }
    dec.resize(size + 1);
    ZSTD_inBuffer in{v.data(), v.size(), 0};
    ZSTD_outBuffer out{dec.data(), dec.size(), 0};
    while (in.pos < in.size)
      valid(ZSTD_decompressStream(d, &out, &in));
    check(out.pos == size);
    dec.resize(size);
    return dec;
  }
  ~Stream() {
    ZSTD_freeCCtx(c);
    ZSTD_freeDCtx(d);
  }
};
using Clock = chrono::steady_clock;
double elapsed(Clock::time_point t) {
  return chrono::duration<double, milli>(Clock::now() - t).count();
}
// Offline trace harness only. Inputs are trusted files from this experiment.
// The receiver gets the header and wire packets only, never the original trace.
struct ConfigGX {
  u32 level, xf, pred, draw, tex, period;
};
struct Record {
  u32 length, reset;
};
template <class T> void save(ostream &o, T x) {
  o.write((char *)&x, sizeof(x));
  check(o.good());
}
template <class T> T load(istream &input) {
  T x;
  input.read((char *)&x, sizeof(x));
  check(input.good());
  return x;
}
string fetch(istream &input, u32 n) {
  string b(n, 0);
  input.read(b.data(), n);
  check(input.good());
  return b;
}
struct Rebuild {
  ofstream out;
  u32 count;
  Rebuild(const char *path, S initial) : out(path, ios::binary) {
    count = at<u32>(initial, 68);
    check(at<u64>(initial, 60) == 128 &&
          at<u64>(initial, 12) == 128 + count * 64);
    out.write(initial.data(), 128);
    out.seekp(128 + count * 64);
    out.write(initial.data() + 128, initial.size() - 128);
  }
  void append(int i, const Frame &f) {
    u64 data = out.tellp(), table = data + f.fifo.size(),
        offset = table + f.w.size() * 24;
    out.seekp(128 + 64 * i);
    save(out, data);
    save(out, u32(f.fifo.size()));
    save(out, f.lo);
    save(out, f.hi);
    save(out, table);
    save(out, u32(f.w.size()));
    out.seekp(data);
    out.write(f.fifo.data(), f.fifo.size());
    for (auto &w : f.w) {
      save(out, w.pos);
      save(out, w.addr);
      save(out, offset);
      save(out, u32(w.data.size()));
      save(out, u32(w.type));
      offset += w.data.size();
    }
    for (auto &w : f.w)
      out.write(w.data.data(), w.data.size());
    check(out.good());
  }
};
