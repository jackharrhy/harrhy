// SPDX-License-Identifier: GPL-2.0-or-later
#pragma once
#include "codec.h"
#include "Core/FifoPlayer/FifoDataFile.h"
#include <mutex>
#include <condition_variable>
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
