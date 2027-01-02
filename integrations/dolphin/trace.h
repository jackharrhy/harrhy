// SPDX-License-Identifier: GPL-2.0-or-later
#pragma once
#ifdef _WIN32
#include <io.h>
#else
#include <unistd.h>
#include <sys/mman.h>
#endif
#include <sys/stat.h>
#include <fcntl.h>
#include <cstdio>
#include <string>
#include <vector>
#include <map>
#include <algorithm>
#include <unordered_map>
#include <chrono>
#include <zstd.h>
#include "VideoCommon/OpcodeDecoding.h"
#include "VideoCommon/CPMemory.h"
#include "Core/System.h"
#include "VideoCommon/VertexLoader_Position.h"
using namespace std;
using S = string_view;
void check(bool ok) {
  if (!ok) {
    perror("bad trace or mismatch");
    abort();
  }
}
template <class T> T at(S v, size_t p) {
  T x;
  check(p <= v.size() && sizeof(x) <= v.size() - p);
  memcpy(&x, v.data() + p, sizeof(x));
  return x;
}
S sub(S v, size_t off, size_t n) {
  check(off <= v.size() && n <= v.size() - off);
  return v.substr(off, n);
}
struct Write {
  u32 pos, addr;
  u8 type;
  S data;
};
struct Frame {
  S fifo;
  vector<Write> w;
  u32 lo, hi;
};
enum Kind { PAD, BP, CP, XFM, XFN, XFT, XFL, XFR, INDEX, DRAW, OTHER, NUM };
static const char *labels[] = {
    "pad",      "BP",     "CP",    "XF pos", "XF normal", "XF tex",
    "XF light", "XF reg", "index", "draw",   "other",     "tex",
    "xf",       "vertex", "tmem",  "meta",   "refs"};
struct Decode : OpcodeDecoder::Callback {
  CPState cp;
  Kind kind = OTHER;
  u16 xf = 0;
  u32 stride = 0;
  u8 vat = 0;
  CPState &GetCPState() override { return cp; }
  void OnXF(u16 addr, u8, const u8 *) override {
    xf = addr;
    kind = addr < 0x400   ? XFM
           : addr < 0x500 ? XFN
           : addr < 0x600 ? XFT
           : addr < 0x680 ? XFL
                          : XFR;
  }
  void OnCP(u8 cmd, u32 value) override {
    cp.LoadCPReg(cmd, value);
    kind = CP;
  }
  void OnBP(u8, u32) override { kind = BP; }
  void OnIndexedLoad(CPArray, u32, u16, u8) override { kind = INDEX; }
  void OnPrimitiveCommand(OpcodeDecoder::Primitive, u8 v, u32 s, u16,
                          const u8 *) override {
    kind = DRAW;
    vat = v;
    stride = s;
  }
  void OnDisplayList(u32, u32) override { check(false); }
  void OnNop(u32) override { kind = PAD; }
  void OnUnknown(u8 opcode, const u8 *) override { kind = OTHER; }
  void parse(S f) {
    check(OpcodeDecoder::Run((const u8 *)f.data(), f.size(), *this) ==
          f.size());
  }
};
