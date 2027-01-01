// SPDX-License-Identifier: GPL-2.0-or-later
#include "wire.h"
#include "Core/HW/Memmap.h"
static Ring<Packet> pending(120);
static thread sender;
static FILE *wire;
static bool live;
static string initial;
static vector<s16> pcm;
static u64 phase;
static int last_l, last_r;
void gx_audio(const short *p, unsigned frames, unsigned divisor) {
  if (!live || !divisor)
    return;
  // AID carries big-endian right/left pairs. Preserve the console clock when
  // converting to Opus' 48 kHz, including non-integral samples per video frame.
  for (unsigned i = 0; i < frames; i++) {
    int l = s16(Common::swap16(u16(p[2 * i + 1]))),
        r = s16(Common::swap16(u16(p[2 * i])));
    phase += divisor;
    while (phase >= 2250) {
      phase -= 2250;
      pcm.push_back(l + (last_l - l) * int(phase) / int(divisor));
      pcm.push_back(r + (last_r - r) * int(phase) / int(divisor));
    }
    last_l = l;
    last_r = r;
  }
}
void send_chunk(S block) {
  u32 len = block.size();
  check(fwrite(&len, 4, 1, wire) == 1);
  check(fwrite(block.data(), 1, len, wire) == len);
  check(fflush(wire) == 0);
}
static void pump() {
  auto enc = make_unique<Encode>();
  auto &e = *enc;
  u32 mem[256];
  memcpy(mem, initial.data() + 128 + 1024, 1024);
  new (&e.cp) CPState(mem);
  Stream lanes[CNT];
  setup(lanes);
  e.mat.policy = 4;
  e.h.mode = 8;
  int err;
  auto opus = opus_encoder_create(48000, 2, OPUS_APPLICATION_AUDIO, &err);
  check(!err);
  opus_encoder_ctl(opus, OPUS_SET_BITRATE(64000));
  opus_encoder_ctl(opus, OPUS_SET_COMPLEXITY(5));
  string init(ZSTD_compressBound(initial.size()), 0);
  auto size = ZSTD_compress(init.data(), init.size(), initial.data(),
                            initial.size(), 3);
  valid(size);
  init.resize(size);
  send_chunk(init);
  vector<s16> audio;
  Packet p;
  u32 i = 0;
  u64 samples = 0;
  auto start = Clock::now();
  fprintf(stderr, "GX header %zu\n", init.size() + 4);
  while (pending.take(p)) {
    auto ts = Clock::now();
    Frame f = borrow(p.frame);
    samples += p.pcm.size() / 2;
    audio.insert(audio.end(), p.pcm.begin(), p.pcm.end());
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
    e.mat.begin();
    e.frame(f);
    string pkt;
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
    size_t g = n + 4 + pkt.size(), au = pkt.size();
    while (audio.size() >= 1920) {
      unsigned char data[1275];
      int bytes = opus_encode(opus, audio.data(), 960, data, sizeof(data));
      check(bytes > 0);
      add(pkt, S((char *)data, bytes));
      audio.erase(audio.begin(), audio.begin() + 1920);
    }
    send_chunk(pkt);
    fprintf(stderr, "GX %u %.3f %zu %zu %zu %llu %.3f %zu %zu %zu %zu\n", i++,
            elapsed(start), g, pkt.size() - au, f.fifo.size(),
            (unsigned long long)samples, elapsed(ts), lanes[HIGH].z.size(),
            lanes[TEX].z.size(), e.h.size, e.mat.bytes);
  }
  send_chunk({});
  opus_encoder_destroy(opus);
}
void gx_frame(FifoDataFile &file, FifoFrameInfo &frame) {
  if (!live) {
    file.AddFrame(frame);
    check(file.Save("first.dff"));
    ifstream input("first.dff", ios::binary);
    initial = fetch(input, 128);
    fetch(input, 64);
    initial += fetch(input, 1067360);
    sender = thread(pump);
    live = true;
  }
  pending.put(Packet{std::move(frame), std::move(pcm)});
  frame = {};
  pcm.clear();
}
void gx_init() {
#ifdef _WIN32
  _setmode(1, _O_BINARY);
  wire = _fdopen(_dup(1), "wb");
  _dup2(2, 1);
#else
  wire = fdopen(dup(1), "wb");
  dup2(2, 1);
#endif
  check(wire);
}
void gx_finish() {
  pending.close();
  if (sender.joinable())
    sender.join();
  fclose(wire);
}
