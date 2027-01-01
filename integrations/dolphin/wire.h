// SPDX-License-Identifier: GPL-2.0-or-later
#pragma once
#include "Core/FifoPlayer/FifoDataFile.h"
#include "codec.h"
#include <condition_variable>
#include <mutex>
#include <zlib.h>
#ifdef _WIN32
#include <opus.h>
#else
#include <opus/opus.h>
#endif
struct Packet {
  FifoFrameInfo frame;
  vector<s16> pcm;
};
template <class T> struct Ring {
  mutex m;
  condition_variable changed;
  deque<T> q;
  bool done = false;
  size_t capacity;
  explicit Ring(size_t n) : capacity(n) {}
  void close() {
    lock_guard l(m);
    done = true;
    changed.notify_all();
  }
  bool put(T item) {
    unique_lock l(m);
    changed.wait(l, [&] { return done || q.size() < capacity; });
    if (done)
      return false;
    q.push_back(std::move(item));
    changed.notify_all();
    return true;
  }
  bool take(T &item) {
    unique_lock l(m);
    changed.wait(l, [&] { return done || !q.empty(); });
    if (q.empty())
      return false;
    item = std::move(q.front());
    q.pop_front();
    changed.notify_all();
    return true;
  }
};
Frame borrow(const FifoFrameInfo &o) {
  Frame f;
  f.fifo = S((char *)o.fifoData.data(), o.fifoData.size());
  f.lo = o.fifoStart;
  f.hi = o.fifoEnd;
  for (auto &w : o.memoryUpdates)
    f.w.push_back({w.fifoPosition, w.address, u8(w.type),
                   S((char *)w.data.data(), w.data.size())});
  return f;
}
void setup(Stream *lanes) {
  literal = 2;
  texture = 26;
  lanes[TEX].pack = true;
  lanes[TEX].copy = true;
  for (int i = 0; i < CNT; i++)
    lanes[i].reset(6);
}
u32 digest(const Frame &f) {
  u32 hash = 0;
  auto mix = [&](S v) {
    uLong c = crc32_z(hash, (const Bytef *)v.data(), v.size());
    hash = u32(c);
  };
  auto word = [&](u32 x) { mix(S((char *)&x, 4)); };
  word(f.lo);
  word(f.hi);
  word(f.fifo.size());
  mix(f.fifo);
  for (auto &w : f.w) {
    word(w.pos);
    word(w.addr);
    word(w.type);
    word(w.data.size());
    mix(w.data);
  }
  return hash;
}

// The first frame in an interval has no references to previous compressed
// records. GPU registers and emulated memory are checkpointed separately.
constexpr u32 RESET_STREAM = 4;
static u32 restart_interval() {
  const char *value = getenv("GX_RESTART");
  if (!value)
    return 0;
  char *end = nullptr;
  auto n = strtoul(value, &end, 10);
  check(n && n <= INT32_MAX && !*end);
  return u32(n);
}

static unique_ptr<Encode> encoder(S initial, Stream *lanes) {
  auto enc = make_unique<Encode>();
  auto &e = *enc;
  u32 mem[256];
  memcpy(mem, initial.data() + 128 + 1024, 1024);
  new (&e.cp) CPState(mem);
  setup(lanes);
  e.mat.policy = 4;
  e.h.mode = 8;
  return enc;
}

template <class Context> static void restart(Context &state, Stream *lanes) {
  state.dict.clear();
  state.mat.reset();
  state.h.clear();
  for (int k = 0; k < CNT; ++k)
    lanes[k].reset(6);
}

template <class Send>
static size_t encode_fifo(Encode &e, Stream *lanes, const Frame &f, u32 i,
                          u32 interval, string &pkt, Send send_chunk) {
  u32 flags =
      (e.h.size > (192u << 20) ? 1 : 0) | (e.mat.bytes > (64u << 20) ? 2 : 0);
  if (flags & 1) {
    e.h.ids.clear();
    e.h.size = 0;
  }
  if (flags & 2) {
    e.mat.ids.clear();
    e.mat.bytes = 0;
  }
  if (interval && i && i % interval == 0) {
    restart(e, lanes);
    flags = RESET_STREAM;
  }
  e.mat.begin();
  e.frame(f);
  put(pkt, i);
  put(pkt, flags);
  put(pkt, digest(f));
  size_t n = 0;
  for (int k = 0; k < CNT; k++) {
    if (k == TEX && e.b[k].size() >= 262144) {
      n = pkt.size() + 4;
      send_chunk(pkt);
      pkt.clear();
    }
    lanes[k].encode(e.b[k], n);
    put(pkt, e.b[k].size());
    add(pkt, lanes[k].z);
  }
  return n;
}
