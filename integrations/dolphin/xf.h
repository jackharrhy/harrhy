// SPDX-License-Identifier: GPL-2.0-or-later
#pragma once
struct Mat {
  unordered_map<string, u32> ids;
  deque<string> bank;
  vector<string> old;
  size_t cursor = 0, bytes = 0;
  int policy = 0;
  void begin() { cursor = 0; }
  void reset() {
    old.clear();
    ids.clear();
    bank.clear();
    bytes = 0;
  }
  void encode(S x, string &refs, string &data) {
    if (!policy) {
      data += x;
      return;
    }
    if (cursor == old.size())
      old.emplace_back();
    auto &last = old[cursor++];
    auto [it, ins] = ids.try_emplace(string(x), ids.size() + 1);
    if (ins)
      bytes += x.size();
    if (!ins)
      put(refs, it->second);
    else {
      put(refs, 0);
      last.resize(x.size());
      int n = x.size();
      if (policy == 1)
        data += x;
      if (policy == 2 || policy == 3)
        for (int j = 0; j < 4; j++)
          for (int i = j; i < n; i += 4)
            data += char(x[i] ^ (policy == 3 ? last[i] : 0));
      if (policy == 4)
        for (int i = 0; i < n; i += 4) {
          u32 a = Common::swap32((const u8 *)x.data() + i),
              b = Common::swap32((const u8 *)last.data() + i);
          u32 delta = a - b;
          put(data, (delta << 1) ^ -(delta >> 31));
        }
    }
    last = x;
  }
  void decode(int n, S &refs, S &data, string &fifo) {
    if (!policy) {
      fifo += pop(data, n);
      return;
    }
    if (cursor == old.size())
      old.emplace_back();
    auto &last = old[cursor++];
    u32 index = get(refs);
    if (index) {
      check(index <= bank.size() && bank[index - 1].size() == size_t(n));
      last = bank[index - 1];
    } else {
      last.resize(n);
      if (policy == 1)
        last = pop(data, n);
      if (policy == 2 || policy == 3)
        for (int j = 0; j < 4; j++)
          for (int i = j; i < n; i += 4)
            last[i] = pop(data, 1)[0] ^ (policy == 3 ? last[i] : 0);
      if (policy == 4)
        for (int i = 0; i < n; i += 4) {
          auto z = get(data);
          u32 a = Common::swap32((const u8 *)last.data() + i) +
                  ((z >> 1) ^ -(z & 1));
          a = Common::swap32(a);
          memcpy(last.data() + i, &a, 4);
        }
      bank.push_back(last);
    }
    fifo += last;
  }
};
