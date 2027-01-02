// SPDX-License-Identifier: GPL-2.0-or-later
#include <condition_variable>
#include <cstdio>
#include <fcntl.h>
#include <cstdlib>
#include <deque>
#include <mutex>
#include <thread>
#include <unistd.h>
#include <vector>
#include "provider.h"

namespace {
struct Record {
  uint32_t header[6];
  std::vector<uint8_t> bytes;
};
struct Output {
  std::mutex lock;
  std::condition_variable changed;
  std::deque<Record> queue;
  FILE* pipe = nullptr;
  std::thread writer;
  bool done = false;
  bool failed = false;
  unsigned drops[2]{};

  void push(unsigned kind, const void* data, size_t bytes) {
    std::lock_guard guard(lock);
    if (done || !pipe)
      return;
    // A stalled monitor cannot stall the Metal completion queue.
    if (queue.size() >= 32) {
      ++drops[kind];
      return;
    }
    auto p = static_cast<const uint8_t*>(data);
    queue.push_back({{0x31504a43,kind,kind ? 48000u : 640u,kind ? 2u : 360u,
                      kind ? 50u : 30u,uint32_t(bytes)}, {p,p+bytes}});
    changed.notify_one();
  }

  void run() {
    std::unique_lock guard(lock);
    while (true) {
      changed.wait(guard,[&]{return !queue.empty() || done;});
      if (queue.empty())
        return;
      auto r = std::move(queue.front());
      queue.pop_front();
      guard.unlock();
      if (fwrite(r.header,sizeof(r.header),1,pipe)!=1 ||
          fwrite(r.bytes.data(),1,r.bytes.size(),pipe)!=r.bytes.size() ||
          fflush(pipe)) {
        guard.lock();
        failed = true;
        done = true;
        return;
      }
      guard.lock();
    }
  }
};
Output out;
}

void provider_start() {
  if (!getenv("GX_PROVIDER"))
    return;
  out.pipe = fdopen(dup(STDOUT_FILENO),"wb");
  if (!out.pipe || fcntl(fileno(out.pipe), F_SETNOSIGPIPE, 1) < 0 ||
      dup2(STDERR_FILENO,STDOUT_FILENO)<0)
    std::abort();
  out.writer = std::thread([]{out.run();});
}

void provider_sound(const int16_t* pcm, size_t samples) {
  for (size_t i=0;i+1920<=samples;i+=1920)
    out.push(1,pcm+i,3840);
}

void provider_image(const uint8_t* rgba) {
  out.push(0,rgba,640*360*4);
}

bool provider_stop() {
  if (!out.writer.joinable())
    return true;
  {
    std::lock_guard guard(out.lock);
    out.done=true;
    out.changed.notify_one();
  }
  out.writer.join();
  const bool closed = fclose(out.pipe) == 0;
  fprintf(stderr,"Provider drops image=%u audio=%u\n",out.drops[0],out.drops[1]);
  return closed && !out.failed && !out.drops[0] && !out.drops[1];
}
