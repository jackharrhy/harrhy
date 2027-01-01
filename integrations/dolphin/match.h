// SPDX-License-Identifier: GPL-2.0-or-later
// Adapted from Starworks' setup_observation, task_graph, session and
// game_observation. Only the emulated address space for USA revision zero is
// touched.
struct Team {
  int captain, id[9], pos[9];
};
struct Match {
  Team teams[2]{};
  int innings = 1;
  bool ordered = false, activated = false, verified = false, ended = false;
  int began = 0;
  Match() {
    if (auto v = getenv("INNINGS"))
      innings = atoi(v);
    if (innings < 1 || innings > 9)
      abort();
    std::ifstream in("lineups");
    for (auto &q : teams) {
      in >> q.captain;
      int mask = 0;
      for (int i = 0; i < 9; i++) {
        in >> q.id[i] >> q.pos[i];
        if (!in || unsigned(q.id[i]) >= 71 || unsigned(q.pos[i]) > 8)
          abort();
        mask |= 1 << q.pos[i];
      }
      if (mask != 511 || unsigned(q.captain) > 11)
        abort();
    }
  }
  static bool valid(u32 a) {
    return !(a % 4) && ((a >= 0x80000000 && a < 0x817fff00) ||
                        (a >= 0x90000000 && a < 0x93fffe00));
  }
  void tick(int t, Memory::MemoryManager &m) {
    auto rd = [&](u32 a) { return m.Read_U8(a & 0x3fffffff); };
    auto ptr = [&](u32 a) { return m.Read_U32(a & 0x3fffffff); };
    auto set = [&](u32 a, u8 v) {
      m.Write_U8(v, a & 0x3fffffff);
      if (rd(a) != v)
        abort();
    };
    constexpr u32 s = 0x811f7698, r = 0x80794328, b = 0x900d5aa7;
    if (!activated && t > 3300 && t < 5200) {
      u32 root = ptr(0x80795a94);
      if (!valid(root))
        return;
      u32 n = ptr(root + 16), base = n ? ptr(root + 12) : root;
      if (n > 16 || !valid(base))
        return;
      for (u32 i = 0; i < std::max(1u, n); i++) {
        u32 c = base + 12 * i, w = ptr(c + 8);
        for (int j = 0; w != c + 4 && valid(w) && j < 64; j++, w = ptr(w + 4)) {
          u32 node = ptr(w + 8);
          if (!valid(node))
            continue;
          u32 a = ptr(node + 20);
          if (!valid(a) || rd(a))
            continue;
          u32 desc = ptr(a + 4);
          if (desc == 0x8063c208) {
            if (!(t % 20))
              fprintf(stderr, "order t=%d state=%d\n", t, rd(a + 0xb8));
            if (rd(a + 0xb8) != 5)
              continue;
            u32 away = ptr(a + 0xc0), home = ptr(a + 0xc4);
            if (!valid(away) || away < 0x90000000 || home != away + 144 ||
                !valid(home))
              abort();
            for (int k = 0; k < 2; k++) {
              auto &q = teams[k];
              set(s + 20 + k, q.captain);
              for (int p = 0; p < 9; p++) {
                auto slot = away + k * 144 + p * 16;
                set(slot + 1, q.id[p]);
                set(slot + 12, q.pos[p]);
              }
            }
            if (!ordered)
              fprintf(stderr, "Installed both orders at %d\n", t);
            ordered = true;
            set(r, innings);
          }
          if (desc == 0x8063cab0) {
            if (!(t % 10))
              fprintf(stderr, "settings t=%d state=%d\n", t, rd(a + 0x25));
            if (ordered) {
              set(r, innings);
              if (t >= 4801 && t < 4830 && rd(a + 0x25) != 2 &&
                  rd(s + 5) == 0) {
                set(s + 8, 0);
                for (int k = 0; k < 4; k++)
                  set(s + 24 + k, 255);
                fprintf(stderr, "CPU handoff t=%d\n", t);
                activated = true;
              }
            }
          }
        }
      }
    }
    int state = rd(b + 0x181);
    if (t > 4900 && !began && state == 1 && rd(b + 0x2f0) == 1) {
      began = t;
      bool ok = activated && rd(r) == innings && rd(s + 5) == 0;
      for (int k = 0; k < 2; k++) {
        u32 p = k ? 0x8131b9b7 : 0x8131b4b9;
        int side = rd(0x900d5c22 + k);
        fprintf(stderr, "side %d:", side);
        if (side > 1)
          abort();
        for (int i = 0; i < 9; i++) {
          int id = rd(p + 0x8e * i);
          fprintf(stderr, " %d", id);
          ok &= teams[side].id[i] == id;
        }
        fprintf(stderr, "\n");
      }
      for (int j = 0; j < 9; j++) {
        int id = rd(0x900d9b47 + teams[1].pos[j] * 0x2ec);
        fprintf(stderr, "defense %d expected %d saw %d\n", teams[1].pos[j],
                teams[1].id[j], id);
        ok &= id == teams[1].id[j];
      }
      verified = ok;
      fprintf(stderr, "GAME t=%d verified=%d\n", t, ok);
    }
    if (began && !ended && (state == 9 || state == 14 || state == 27)) {
      fprintf(stderr, "FINAL t=%d state=%02x inning=%d away=%u home=%u\n", t,
              state, rd(b + 0x2f0), m.Read_U16(0x100d5d98),
              m.Read_U16(0x100d5db2));
      ended = true;
    }
  }
};
