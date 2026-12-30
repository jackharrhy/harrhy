package oscilloscope_dsp

import "../../../sdk/odin/monitor"
import s "../../../sdk/odin/signal"

kernel :: proc() -> s.Kernel {
    return monitor.kernel(s.RATE/4)
}
