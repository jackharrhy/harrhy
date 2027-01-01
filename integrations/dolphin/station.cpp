// SPDX-License-Identifier: GPL-2.0-or-later
#include <cstdio>
#include <cstdlib>
#include <string>
#include <fstream>
#include <optional>
#include <vector>
#include "Core/ConfigManager.h"
#include "Core/HW/Memmap.h"
#include "Core/HW/Wiimote.h"
#include "Core/Host.h"
#include "Core/System.h"
#include "InputCommon/InputConfig.h"
#include "InputCommon/ControllerEmu/ControllerEmu.h"
#include "VideoCommon/FrameDumper.h"
#include "VideoCommon/VideoEvents.h"
#include "match.h"
#include "Core/FifoPlayer/FifoRecorder.h"
#include "Core/Config/MainSettings.h"
#include "Common/Config/Config.h"
extern void gx_init();
extern void gx_finish();
int frontend_main(int, char **);
struct Input {
  int at, advance, hold;
  std::string key;
  double x, y;
};
#ifdef _WIN32
#define main gx_main
#endif
int main(int argc, char **argv) {
  std::vector<Input> seq;
  std::ifstream file("exhibition.tsv");
  Input k;
  while (file >> k.at >> k.advance >> k.hold >> k.key >> k.x >> k.y)
    if (k.at < 4900)
      seq.push_back(k);
  if (seq.empty())
    return 2;
  Match game;
  int t = 0;
  gx_init();
  int end_at = 0;
  bool recording = false;
  auto &sys = Core::System::GetInstance();
  auto vi = sys.GetVideoEvents().vi_end_field_event.Register([&] {
    ++t;
    if (t == 4) {
      if (SConfig::GetInstance().GetGameID() != "RMBE01" ||
          SConfig::GetInstance().GetRevision() != 0)
        std::abort();
      auto pad = Wiimote::GetConfig()->GetController(0);
      pad->SetInputOverrideFunction(
          [&](std::string_view group, std::string_view name,
              ControlState) -> std::optional<ControlState> {
            double x = 0, y = 0;
            for (auto &i : seq)
              if (t >= i.at) {
                x = i.x;
                y = i.y;
                if (t >= i.at + 20 && t < i.at + 20 + i.hold && name == i.key)
                  return 1.;
              }
            if (group == "IR" && name == "X")
              return x;
            if (group == "IR" && name == "Y")
              return y;
            return std::nullopt;
          });
    }
    if ((!game.activated && t > 5300) || (!game.verified && t > 6600) ||
        t > 150000 || (end_at && t >= end_at))
      Host_Message(HostMessageID::WMUserStop);
    if (game.activated && !recording && t >= 4840) {
      recording = true;
      if (!getenv("FAST"))
        Config::SetCurrent(Config::MAIN_EMULATION_SPEED, 1.0f);
      sys.GetFifoRecorder().StartRecording(-1, [] {});
    }
    if (game.ended && !end_at)
      end_at = t + 120;
    game.tick(t, sys.GetMemory());
    if (t < 4000)
      return;
    auto &m = sys.GetMemory();
    auto rd = [&](u32 a) { return m.Read_U8(a & 0x3fffffff); };
    constexpr u32 b = 0x900D5AA7, s = 0x811F7698, r = 0x80794328;
    if (t % 120 == 0)
      fprintf(stderr,
              "%d setup=%02x %d/%d lead=%02x:%02x pad=%02x rules=%02x "
              "stat=%02x inn=%d.%d score=%d-%d count=%d,%d,%d\n",
              t, rd(s + 5), rd(s + 20), rd(s + 21), rd(s + 22), rd(s + 23),
              rd(s + 24), rd(r), rd(b + 0x181), rd(b + 0x2f0), rd(b + 0x37e),
              rd(b + 0x2f2), rd(b + 0x30c), rd(b), rd(b + 1), rd(b + 2));
  });
  auto result = frontend_main(argc, argv);
  gx_finish();
  return (game.verified && game.ended) ? result : 1;
}
