// SPDX-License-Identifier: GPL-2.0-or-later
#pragma once
#include "wire.h"

#include "Common/ChunkFile.h"
#include "Core/HW/Memmap.h"
#include "VideoCommon/VideoState.h"
#include <mach-o/dyld.h>

// A trusted, private cache for one Dolphin binary. No room operation accepts
// native savestates. FifoPlayer::WriteFrame has already waited for GPU idle.
namespace checkpoint {
struct Header {
  char tag[8] = {'G', 'X', 'L', 'O', 'C', 'A', 'L', '3'};
  u8 build[16]{};
  u32 frame, audio_size;
  u64 offset;
  u32 record, audio_crc, size, crc;
};
static_assert(sizeof(Header) == 56);
constexpr size_t limit = 512u << 20;
static Header header{};
static FILE *input;
static string file;
static bool resume, saved;
static unsigned frame, warm;
// Store packets, never OpusDecoder internals. In-process copies of the
// decoder can contain library pointers that move across process launches.
static constexpr size_t preroll = 100;
static deque<string> packets;
static string sound;
static u32 audio_checksum() {
  return crc32_z(0, reinterpret_cast<const u8 *>(sound.data()), sound.size());
}
static void remember(S packet) {
  if (frame && !resume && header.offset == 0) {
    if (packets.size() == preroll)
      packets.pop_front();
    packets.emplace_back(packet);
  }
}

static void configure() {
  const char *point = getenv("GX_CHECKPOINT");
  if (!point) {
    check(!getenv("GX_RESUME"));
    return;
  }
  char *end = nullptr;
  auto n = strtoul(point, &end, 10);
  check(n && n <= INT32_MAX && !*end);
  header.frame = frame = unsigned(n);
  file = "local-" + to_string(frame) + ".gxs";
  auto exe = _dyld_get_image_header(0);
  check(exe->magic == MH_MAGIC_64);
  auto cmd = reinterpret_cast<const u8 *>(exe) + sizeof(mach_header_64);
  for (u32 i = 0;; i++) {
    check(i < exe->ncmds);
    auto info = reinterpret_cast<const load_command *>(cmd);
    if (info->cmd == LC_UUID) {
      memcpy(header.build, reinterpret_cast<const uuid_command *>(cmd)->uuid,
             16);
      break;
    }
    cmd += info->cmdsize;
  }
  resume = getenv("GX_RESUME") != nullptr;
  if (!resume)
    return;
  warm = 8;
  int fd = open(file.c_str(), O_RDONLY | O_NOFOLLOW | O_CLOEXEC);
  struct stat st{};
  check(fd >= 0 && !fstat(fd, &st) && S_ISREG(st.st_mode) &&
        st.st_uid == getuid() && !(st.st_mode & 0077) &&
        st.st_size > off_t(sizeof(Header) + sound.size()) &&
        st.st_size <= off_t(limit));
  input = fdopen(fd, "rb");
  Header actual;
  check(input && fread(&actual, sizeof(Header), 1, input) == 1);
  check(!memcmp(&header, &actual, offsetof(Header, audio_size)) &&
        actual.size && actual.size <= limit &&
        actual.audio_size <= preroll * 1280);
  sound.resize(actual.audio_size);
  header = actual;
  check(fread(sound.data(), 1, sound.size(), input) == sound.size() &&
        audio_checksum() == header.audio_crc);
}

// The producer runs ahead. Save decoder state BEFORE decoding the first
// independent packet, not when the display thread eventually consumes it.
static void boundary(OpusDecoder *opus, S record, u64 offset) {
  const auto crc =
      crc32_z(0, reinterpret_cast<const u8 *>(record.data()), record.size());
  if (resume) {
    check(header.record == crc);
    S cursor = sound;
    s16 skip[1920];
    while (!cursor.empty()) {
      auto packet = blob(cursor);
      check(opus_decode(opus, reinterpret_cast<const u8 *>(packet.data()),
                        int(packet.size()), skip, 960, 0) == 960);
    }
  } else {
    header.offset = offset;
    header.record = crc;
    for (const auto &packet : packets)
      add(sound, packet);
    packets.clear();
    header.audio_size = u32(sound.size());
    header.audio_crc = audio_checksum();
  }
}

static void visit(PointerWrap &p) {
  Core::System::GetInstance().GetMemory().DoState(p);
  VideoCommon_DoState(p);
}

// Only taking the snapshot needs the GPU thread. Stream compression in a
// worker so a 4K snapshot does not also require a second full-size buffer.
static thread writer;
static void persist(Header h, vector<u8> state, Clock::time_point start) {
  h.crc = crc32_z(0, state.data(), h.size);
  string tmp = file + ".part";
  int fd = open(tmp.c_str(),
                O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW | O_CLOEXEC, 0600);
  check(fd >= 0);
  FILE *output = fdopen(fd, "wb");
  check(output && fwrite(&h, sizeof(h), 1, output) == 1 &&
        fwrite(sound.data(), 1, sound.size(), output) == sound.size());
  ZSTD_CCtx *c = ZSTD_createCCtx();
  check(c);
  valid(ZSTD_CCtx_setParameter(c, ZSTD_c_compressionLevel, 1));
  valid(ZSTD_CCtx_setPledgedSrcSize(c, h.size));
  vector<u8> data(ZSTD_CStreamOutSize());
  ZSTD_inBuffer src{state.data(), h.size, 0};
  size_t bytes = sizeof(h) + sound.size();
  for (;;) {
    ZSTD_outBuffer dst{data.data(), data.size(), 0};
    auto left = ZSTD_compressStream2(c, &dst, &src, ZSTD_e_end);
    valid(left);
    bytes += dst.pos;
    check(bytes <= limit && fwrite(data.data(), 1, dst.pos, output) == dst.pos);
    if (!left)
      break;
  }
  ZSTD_freeCCtx(c);
  check(!fclose(output) && !link(tmp.c_str(), file.c_str()) &&
        !unlink(tmp.c_str()));
  fprintf(stderr,
          "CHECKPOINT save frame=%u offset=%llu raw=%u bytes=%zu ms=%.2f\n",
          h.frame, (unsigned long long)h.offset, h.size, bytes, elapsed(start));
}

static void transfer() {
  auto start = Clock::now();
  auto &h = header;
  size_t bytes;
  if (resume) {
    struct stat st{};
    check(!fstat(fileno(input), &st) &&
          st.st_size > off_t(sizeof(h) + sound.size()) &&
          st.st_size <= off_t(limit));
    bytes = st.st_size - sizeof(h) - sound.size();
    vector<u8> data(bytes);
    check(fread(data.data(), 1, bytes, input) == bytes);
    fclose(input);
    vector<u8> state(h.size);
    check(ZSTD_decompress(state.data(), state.size(), data.data(), bytes) ==
              h.size &&
          crc32_z(0, state.data(), state.size()) == h.crc);
    PointerWrap p(state, PointerWrap::Mode::Read);
    visit(p);
    check(p.IsReadMode() && p.GetCurrentOffset() == state.size());
  } else {
    PointerWrap measure({}, PointerWrap::Mode::Measure);
    visit(measure);
    h.size = measure.GetCurrentOffset();
    check(h.size && h.size <= limit);
    vector<u8> state(h.size);
    PointerWrap p(state, PointerWrap::Mode::Write);
    visit(p);
    check(p.IsWriteMode() && p.GetCurrentOffset() <= state.size());
    h.size = p.GetCurrentOffset();
    writer = thread(persist, h, std::move(state), start);
    fprintf(stderr, "CHECKPOINT pause ms=%.2f\n", elapsed(start));
    saved = true;
    return;
  }
  saved = true;
  fprintf(stderr,
          "CHECKPOINT restore frame=%u offset=%llu raw=%u bytes=%zu ms=%.2f\n",
          frame, (unsigned long long)h.offset, h.size,
          bytes + sizeof(h) + sound.size(), elapsed(start));
}
} // namespace checkpoint
