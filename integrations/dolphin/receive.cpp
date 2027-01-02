// SPDX-License-Identifier: GPL-2.0-or-later
// Local experiment. Input only from the authenticated, pinned sender.
#include "VideoCommon/FrameDumper.h"
#include "VideoCommon/FramebufferManager.h"
#include "VideoCommon/Present.h"
#include "VideoCommon/VideoEvents.h"
#include "checkpoint.h"
#include "provider.h"
#include "wire.h"
#include <AudioToolbox/AudioToolbox.h>
#include <atomic>
#include <cerrno>
#include <iostream>
#include <sys/event.h>
#include <unistd.h>
int frontend_main(int, char **);
static Ring<Packet> ready(16);
static atomic<bool> booted = false;
static Clock::time_point epoch;
static u64 wirebytes = 0;
// Buffer the compressed records, not hundreds of decoded FIFO frames.
// One exceptional record can exceed the regular budget when the queue is empty.
static Ring<string> wire(2048);
static size_t buffered = 0;
static void ingest() {
  while (true) {
    const auto n = load<u32>(cin);
    check(n < (64u << 20));
    if (!n)
      break;
    {
      unique_lock l(wire.m);
      wire.changed.wait(l, [&] {
        return wire.done || (wire.q.size() < wire.capacity &&
                             (buffered == 0 || buffered + n <= (16u << 20)));
      });
      if (wire.done)
        return;
      buffered += n;
    }
    if (!wire.put(fetch(cin, n)))
      return;
  }
  wire.close();
}

static string chunk() {
  string data;
  if (!wire.take(data))
    return {};
  {
    lock_guard l(wire.m);
    buffered -= data.size();
    wire.changed.notify_one();
  }
  wirebytes += 4 + data.size();
  return data;
}
// Re-anchor a local recording with the same encoder as the live sender.
// Existing Opus packets pass through unchanged.
static bool repack;
static void emit(S bytes) {
  u32 n = bytes.size();
  check(fwrite(&n, sizeof(n), 1, stdout) == 1 &&
        fwrite(bytes.data(), 1, n, stdout) == n);
}
static void pump() {
  auto d = make_unique<Receive>();
  Stream lanes[CNT];
  setup(lanes);
  d->mat.policy = 4;
  d->h.mode = 8;
  int err;
  auto opus = opus_decoder_create(48000, 2, &err);
  check(!err);
  Stream output[CNT];
  unique_ptr<Encode> enc;
  string init;
  const auto interval = restart_interval();
  if (!checkpoint::resume) {
    auto compressed = chunk();
    init.resize(128 + 1067360);
    check(ZSTD_decompress(init.data(), init.size(), compressed.data(),
                          compressed.size()) == init.size());
    check(at<u32>(init, 68) == 1 && sub(init, 96, 6) == "RMBE01");
    if (repack) {
      emit(compressed);
      enc = encoder(init, output);
    }
  }
  epoch = Clock::now();
  const unsigned begin = checkpoint::resume ? checkpoint::frame : 0;
  unsigned i = begin;
  while (true) {
    const u64 offset = wirebytes;
    auto buffer = chunk();
    if (buffer.empty())
      break;
    S src = buffer;
    check(get(src) == i);
    auto flags = get(src);
    auto expected = get(src);
    if (flags & RESET_STREAM)
      restart(*d, lanes);
    if (i && i == checkpoint::frame) {
      check(flags == RESET_STREAM);
      checkpoint::boundary(opus, buffer, offset);
    }
    if (flags & 1)
      d->h.bank.clear();
    if (flags & 2)
      d->mat.bank.clear();
    d->mat.begin();
    Reader parts;
    for (int k = 0; k < CNT; k++) {
      if (k == TEX && src.empty()) {
        buffer = chunk();
        src = buffer;
      }
      u32 n = get(src);
      check(n < 64u << 20);
      parts[k] = lanes[k].decode(blob(src), n);
    }
    auto f = d->decode(parts);
    check(digest(f) == expected);
    if (repack) {
      string packet;
      encode_fifo(*enc, output, f, i++, interval, packet, emit);
      packet += src;
      emit(packet);
      continue;
    }
    if (i == 0) {
      Rebuild first("start.dff", init);
      first.append(0, f);
    }
    Packet p;
    auto &o = p.frame;
    o.fifoStart = f.lo;
    o.fifoEnd = f.hi;
    o.fifoData.assign(f.fifo.begin(), f.fifo.end());
    for (auto &w : f.w)
      o.memoryUpdates.push_back({w.pos,
                                 w.addr,
                                 {w.data.begin(), w.data.end()},
                                 MemoryUpdate::Type(w.type)});
    while (!src.empty()) {
      auto v = blob(src);
      checkpoint::remember(v);
      auto n = p.pcm.size();
      p.pcm.resize(n + 1920);
      check(opus_decode(opus, (const u8 *)v.data(), int(v.size()), &p.pcm[n],
                        960, 0) == 960);
    }
    fprintf(stderr, "RX %u %.3f %llu %zu\n", i, elapsed(epoch),
            (unsigned long long)wirebytes, p.pcm.size() / 2);
    if (!ready.put(std::move(p)))
      break;
    if (i++ == begin)
      booted = true;
  }
  if (repack)
    emit("");
  else
    check(booted.load());
  opus_decoder_destroy(opus);
  ready.close();
}
static AudioQueueRef audio;
static atomic<int> queued = 0;
static u64 submitted = 0, underruns = 0, nonzero = 0;
static int displayed = 0;
static atomic<bool> drained = false;
static bool audible = false;
static void complete(void *, AudioQueueRef q, AudioQueueBufferRef b) {
  queued--;
  AudioQueueFreeBuffer(q, b);
}
static void open_audio() {
  AudioStreamBasicDescription spec{48000,
                                   kAudioFormatLinearPCM,
                                   kLinearPCMFormatFlagIsSignedInteger |
                                       kLinearPCMFormatFlagIsPacked,
                                   4,
                                   1,
                                   4,
                                   2,
                                   16,
                                   0};
  check(!AudioQueueNewOutput(&spec, complete, nullptr, nullptr, nullptr, 0,
                             &audio));
  check(!AudioQueueSetParameter(audio, kAudioQueueParam_Volume, 0.25f));
}
static Clock::time_point first;
static atomic<u32> probe;
static atomic<bool> visible;
bool provider_visible() { return visible.load(); }
uint32_t provider_probe() { return probe.load(); }

// Background nanosleep can coalesce several frame periods. Request precise
// delivery for the next presentation only, without polling or changing the
// process priority. Only the FIFO playback thread owns this timer.
static void wait_for_picture(Clock::time_point deadline) {
  struct Timer {
    int fd = kqueue();
    ~Timer() {
      if (fd >= 0)
        close(fd);
    }
  };
  static Timer timer;
  while (timer.fd >= 0) {
    const auto delay =
        chrono::duration_cast<chrono::nanoseconds>(deadline - Clock::now());
    if (delay.count() <= 0)
      return;
    struct kevent event;
    EV_SET(&event, 1, EVFILT_TIMER, EV_ADD | EV_ONESHOT,
           NOTE_NSECONDS | NOTE_CRITICAL, delay.count(), nullptr);
    const int n = kevent(timer.fd, &event, 1, &event, 1, nullptr);
    if (n == 1 && !(event.flags & EV_ERROR))
      return;
    if (n != -1 || errno != EINTR)
      break;
  }
  this_thread::sleep_until(deadline);
}

bool gx_next(FifoFrameInfo &frame) {
  Packet p;
  if (!ready.take(p)) {
    drained = true;
    return false;
  }
  static unsigned next = checkpoint::resume ? checkpoint::frame : 0;
  const unsigned number = next++;
  if (checkpoint::frame && number == checkpoint::frame)
    checkpoint::transfer();
  if (checkpoint::warm) {
    --checkpoint::warm;
    frame = std::move(p.frame);
    return true;
  }
  visible.store(true);
  static const char *from = getenv("GX_PROOF_FROM");
  static const unsigned threshold =
      from ? unsigned(strtoul(from, nullptr, 10)) : checkpoint::frame;
  if (getenv("GX_PROOF") && number >= threshold) {
    probe.store(number);
    fprintf(stderr, "PCM %u %zu %08lx\n", number, p.pcm.size(),
            crc32_z(0, reinterpret_cast<const u8 *>(p.pcm.data()),
                    p.pcm.size() * 2));
  }
  if (!displayed) {
    double wait = getenv("LEAD") ? atof(getenv("LEAD")) : 12;
    this_thread::sleep_until(epoch + chrono::milliseconds(int(wait * 1000)));
    first = Clock::now();
  }
  if (!getenv("FAST")) {
    auto deadline = first + chrono::nanoseconds(1001000000LL * displayed / 60);
    // A cold shader can stall replay for a second. Releasing every overdue
    // frame at once floods the live PCM grant. Recover at most 10% of a
    // frame period per frame, keeping the original clock as the target.
    static Clock::time_point earliest;
    if (getenv("GX_PROVIDER")) {
      deadline = std::max(deadline, earliest);
      // Carry the scheduled edge so timer jitter cannot accumulate drift.
      earliest = std::max(Clock::now(), deadline + chrono::microseconds(15015));
    }
    wait_for_picture(deadline);
  }
  frame = std::move(p.frame);
  if (!p.pcm.empty()) {
    for (auto v : p.pcm)
      nonzero += v != 0;
    submitted += p.pcm.size() / 2;
    provider_sound(p.pcm.data(), p.pcm.size());
    if (audio) {
      if (audible && !queued)
        underruns++;
      AudioQueueBufferRef b;
      auto bytes = p.pcm.size() * 2;
      check(!AudioQueueAllocateBuffer(audio, bytes, &b));
      memcpy(b->mAudioData, p.pcm.data(), bytes);
      b->mAudioDataByteSize = bytes;
      queued++;
      check(!AudioQueueEnqueueBuffer(audio, b, 0, nullptr));
      if (!audible && queued >= 8) {
        check(!AudioQueueStart(audio, nullptr));
        audible = true;
      }
    }
  }
  fprintf(stderr, "PLAY %d %.3f %llu %d %llu\n", displayed, elapsed(first),
          (unsigned long long)submitted, queued.load(),
          (unsigned long long)underruns);
  ++displayed;
  return true;
}
int main(int argc, char **argv) {
  if (argc == 2 && string_view(argv[1]) == "--repack") {
    repack = true;
    thread reader(ingest);
    pump();
    reader.join();
    return fflush(stdout) != 0;
  }
  checkpoint::configure();
  visible.store(!checkpoint::resume);
  provider_start();
  if (getenv("GX_PROVIDER")) provider_activity(true);
  ios::sync_with_stdio(false);
  cin.tie(nullptr);
  setenv("GX_RECEIVE", "1", 1);
  thread reader(ingest);
  thread producer(pump);
  while (!booted)
    this_thread::sleep_for(chrono::milliseconds(5));
  if (!getenv("FAST") && !getenv("GX_PROVIDER"))
    open_audio();
  int presents = 0;
  auto hook = Core::System::GetInstance()
                  .GetVideoEvents()
                  .before_present_event.Register([&](PresentInfo &info) {
                    if (info.reason != PresentInfo::PresentReason::Immediate)
                      return;
                    if (!(presents % 300))
                      fprintf(stderr, "METAL %d EFB %ux%u target %dx%d\n",
                              presents, g_framebuffer_manager->GetEFBWidth(),
                              g_framebuffer_manager->GetEFBHeight(),
                              g_presenter->GetBackbufferWidth(),
                              g_presenter->GetBackbufferHeight());
                    if (presents == 1220 && getenv("CHECK_IMAGE"))
                      g_frame_dumper->SaveScreenshot("check.png");
                    ++presents;
                  });
  int code = frontend_main(argc, argv);
  ready.close();
  if (audio) {
    AudioQueueStop(audio, false);
    AudioQueueDispose(audio, false);
  }
  fprintf(stderr,
          "END frames=%d presents=%d samples=%llu nonzero=%llu dry=%llu\n",
          displayed, presents, (unsigned long long)submitted,
          (unsigned long long)nonzero, (unsigned long long)underruns);
  wire.close();
  producer.join();
  reader.join();
  const bool delivered = provider_stop();
  if (getenv("GX_PROVIDER")) provider_activity(false);
  if (checkpoint::writer.joinable())
    checkpoint::writer.join();
  // The frontend can return success after a termination signal.
  if (!delivered || (getenv("GX_PROVIDER") && !drained))
    return 3;
  return checkpoint::frame && !checkpoint::saved ? 2 : code;
}
