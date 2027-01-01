"""Optional patch for a private single-threaded Dolphin Null sender."""

from pathlib import Path

root = Path("dolphin/Source/Core")


def edit(file, key, value):
    f = root / file
    s = f.read_text()
    assert s.count(key) == 1
    f.write_text(s.replace(key, value))


# The Null backend never uses the decoded image. Keep cache and timing operations intact.
key = "    TexDecoder_DecodeXFB(m_temp, src_data, width, height, stride);"
edit(
    "VideoCommon/TextureCacheBase.cpp",
    key,
    """    static const bool skip = std::getenv("GX_NULL_ONLY") != nullptr;
    if (!skip)
      TexDecoder_DecodeXFB(m_temp, src_data, width, height, stride);""",
)
# In single-core mode the guest CPU is suspended during this call. A single
# display list may reference overlapping prefixes hundreds of times.
key = "  using CallbackT = RunCallback<is_preprocess>;"
edit(
    "VideoCommon/OpcodeDecoding.cpp",
    key,
    """  extern u64 gx_epoch;
  ++gx_epoch;
"""
    + key,
)
rec = "Core/FifoPlayer/FifoRecorder.cpp"
key = "class FifoRecorder::FifoRecordAnalyzer"
edit(
    rec,
    key,
    """namespace OpcodeDecoder { u64 gx_epoch; }
"""
    + key,
)
key = "  m_owner->UseMemory(array_start, array_size, MemoryUpdate::Type::VertexStream);"
edit(
    rec,
    key,
    """  struct Visit { u64 epoch; u32 address; u32 bytes; };
  static Visit seen[16]{};
  auto& v = seen[static_cast<u8>(array_index)];
  if (v.epoch == OpcodeDecoder::gx_epoch && v.address == array_start && v.bytes >= array_size)
    return;
  v = {OpcodeDecoder::gx_epoch, array_start, array_size};
"""
    + key,
)
key = "  else if (dynamicUpdate)\n  {"
edit(rec, key, key + "\n    ++OpcodeDecoder::gx_epoch;")
