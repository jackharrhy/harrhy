// SPDX-License-Identifier: GPL-2.0-or-later
#pragma once
#include "groups.h"
// Both peers reconstruct the same set of contiguous spans from the address and
// length fields. Conflicting writes take the original order, even if rare.
struct Shape {
  u32 addr;
  size_t len;
  vector<unsigned> ids;
};
vector<Shape> shapes(const vector<Write> &w, bool sequential) {
  vector<unsigned> order;
  for (unsigned j = 0; j < w.size(); j++)
    if (w[j].type == 4)
      order.push_back(j);
  if (!sequential)
    stable_sort(order.begin(), order.end(),
                [&](auto a, auto b) { return w[a].addr < w[b].addr; });
  vector<Shape> out;
  for (auto j : order) {
    if (sequential || out.empty() ||
        w[j].addr >= out.back().addr + out.back().len)
      out.push_back({w[j].addr, 0, {}});
    auto &r = out.back();
    r.len = max(r.len, w[j].addr - r.addr + w[j].data.size());
    r.ids.push_back(j);
  }
  return out;
}
#include "residual.h"
struct Pose {
  int mode = 0;
  Predictor pred;
  unordered_map<string, u32> ids;
  deque<string> bank;
  unordered_map<u32, string> prev;
  size_t size = 0;
  void clear() {
    pred.clear();
    ids.clear();
    bank.clear();
    prev.clear();
    size = 0;
  }
  void encode(const Frame &f, Buffers &b) {
    pred.bits.begin();
    bool clash = false;
    auto regions = group(f, clash);
    string &meta = b[WRITES];
    meta += char(clash);
    for (auto &r : regions) {
      string &old = prev[r.addr];
      string &cur = r.data;
      size_t n = cur.size();
      old.resize(n);
      auto [it, ins] = ids.try_emplace(cur, ids.size() + 1);
      if (!ins) {
        put(meta, it->second);
        pred.penult[r.addr] = old;
        old = cur;
        continue;
      }
      size += n;
      put(meta, 0);
      pred.process<false>(mode, r.addr, old, cur);
      pred.penult[r.addr] = old;
      if (n & 1)
        b[LOW] += cur.back();
      old = std::move(cur);
    }
    pred.bits.finish();
    b[HIGH] = pred.bits.out;
  }
  void decode(vector<Write> &w, Reader &r) {
    pred.bits.start(r[HIGH]);
    r[HIGH] = {};
    bool clash = pop(r[WRITES], 1)[0];
    for (auto &shape : shapes(w, clash)) {
      auto id = get(r[WRITES]);
      auto n = shape.len;
      auto &old = prev[shape.addr];
      if (!id) {
        old.resize(n);
        string cur(n, 0);
        pred.process<true>(mode, shape.addr, old, cur);
        pred.penult[shape.addr] = old;
        if (n & 1)
          cur.back() = pop(r[LOW], 1)[0];
        old = std::move(cur);
        bank.push_back(old);
        id = bank.size();
      } else {
        check(id <= bank.size() && bank[id - 1].size() == n);
        old.resize(n);
        pred.penult[shape.addr] = old;
        old = bank[id - 1];
      }
      for (auto j : shape.ids)
        w[j].data = sub(bank[id - 1], w[j].addr - shape.addr, w[j].data.size());
    }
    check(pred.bits.in.empty());
  }
};
