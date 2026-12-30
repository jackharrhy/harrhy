package audio

// The packed grid survives only as the legacy DSP1 control payload.
Sweep_Pattern :: [24]u8
SWEEP_PERIOD :: 48_000*240 // one turn in centisamples at the default rate
Dot :: [2]f32
DOT_TAG :: 0x31544f44
DOT_HEADER :: 72 // FGS1 single field array
