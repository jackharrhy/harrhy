package prism_dsp

import "../../../sdk/odin/monitor"
import s "../../../sdk/odin/signal"
import "../../../sdk/odin/spectrum"

kernel :: proc() -> s.Kernel {
    return monitor.kernel(spectrum.N)
}
