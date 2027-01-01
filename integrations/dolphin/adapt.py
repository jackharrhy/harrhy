"""Generate private build overlays from pinned Dolphin sources."""

import sys
from pathlib import Path

root = Path(sys.argv[1]) / "Source/Core"


def generate(name, orig, repl, extra):
    path = Path(name)
    src = (root / path).read_text()
    assert src.count(orig) == 1
    Path(path.name).write_text(extra + "\n" + src.replace(orig, repl))


if sys.argv[2] == "station":
    generate(
        "Core/FifoPlayer/FifoRecorder.cpp",
        "m_File->AddFrame(m_CurrentFrame);",
        "gx_frame(*m_File, m_CurrentFrame);",
        '#include "Core/FifoPlayer/FifoDataFile.h"\nextern void gx_frame(FifoDataFile&,FifoFrameInfo&);',
    )
    generate(
        "AudioCommon/AudioCommon.cpp",
        "mixer->PushSamples(samples, num_samples);",
        "gx_audio(samples,num_samples,system.GetAudioInterface().GetAIDSampleRateDivisor());\n    mixer->PushSamples(samples, num_samples);",
        '#include "Core/HW/AudioInterface.h"\nextern void gx_audio(const short*,unsigned,unsigned);',
    )
else:
    generate(
        "Core/FifoPlayer/FifoPlayer.cpp",
        "CPU::State FifoPlayer::AdvanceFrame()\n{",
        """CPU::State FifoPlayer::AdvanceFrame()
{
  if (std::getenv("GX_RECEIVE")) {
    FifoFrameInfo frame;
    if (!gx_next(frame)) return CPU::State::PowerDown;
    AnalyzedFrameInfo parts{};
    // Replay every byte. Interactive per-object filtering is off.
    parts.AddPart(FramePartType::Commands,0,frame.fifoData.size(),CPState{});
    @autoreleasepool { WriteFrame(frame,parts); }
    return CPU::State::Running;
  }""",
        '#include <cstdlib>\n#include "Core/FifoPlayer/FifoDataFile.h"\nextern bool gx_next(FifoFrameInfo&);',
    )
    generate(
        "VideoBackends/Metal/MTLMain.mm",
        "[view setLayer:layer];",
        "[view setLayer:layer];\n  if (getenv(\"GX_PROVIDER\")) [layer setFramebufferOnly:NO];\n  [layer setDrawableSize:CGSizeMake(3840,2160)];",
        "",
    )
    generate(
        "VideoBackends/Metal/MTLGfx.mm",
        "CGSize size = [m_layer bounds].size;",
        "CGSize size = CGSizeMake(3840.0/[m_layer contentsScale],2160.0/[m_layer contentsScale]);\n  [m_layer setDrawableSize:CGSizeMake(3840,2160)];",
        "",
    )

    metal = Path("MTLGfx.mm")
    source = metal.read_text()
    key = "m_backbuffer->UpdateBackbufferTexture([m_drawable texture]);"
    assert source.count(key) == 1
    source = source.replace(
        key,
        """static int measured=0;
    if (m_drawable && measured++%300==0)
      fprintf(stderr,"DRAWABLE %lu %lu\\n",(unsigned long)[[m_drawable texture] width],(unsigned long)[[m_drawable texture] height]);
    """
        + key,
    )
    marker = "      // PresentDrawable refuses"
    assert source.count(marker)==1
    source = source.replace(marker, "      export_preview(g_state_tracker->GetRenderCmdBuf(),[m_drawable texture]);\n" + marker)
    metal.write_text('#include <vector>\n#include "preview.inc"\n' + source)
    Path("FifoPlayer.cpp").rename("FifoPlayer.mm")
    generate(
        "DolphinNoGUI/PlatformMacos.mm",
        "  [m_window makeKeyAndOrderFront:NSApp];",
        '  if (getenv("GX_PROVIDER")) return true;\n  [m_window makeKeyAndOrderFront:NSApp];',
        "#include <cstdlib>",
    )
