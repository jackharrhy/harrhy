// SPDX-License-Identifier: GPL-2.0-or-later
#pragma once
#include "trace.h"
struct Region {
  u32 addr;
  string data;
  vector<int> ids;
};
vector<Region> group(const Frame &f, bool &clash, bool fallback = false) {
  vector<int> ids;
  for (int j = 0; j < (int)f.w.size(); j++)
    if (f.w[j].type == 4)
      ids.push_back(j);
  vector<Region> res;
  if (!fallback)
    stable_sort(ids.begin(), ids.end(),
                [&](int a, int b) { return f.w[a].addr < f.w[b].addr; });
  for (int j : ids) {
    auto &w = f.w[j];
    if (fallback || res.empty() ||
        w.addr >= res.back().addr + res.back().data.size())
      res.push_back({w.addr, {}, {}});
    auto &r = res.back();
    auto n = min(w.data.size(), r.data.size() + r.addr - w.addr);
    if (n && S(r.data).substr(w.addr - r.addr, n) != w.data.substr(0, n)) {
      clash = true;
      return group(f, clash, true);
    }
    r.data += w.data.substr(n);
    r.ids.push_back(j);
  }
  return res;
}
