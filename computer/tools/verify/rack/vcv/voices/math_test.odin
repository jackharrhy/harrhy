#+build !wasm32
package voices

import "core:testing"
import "core:math"
import "core:fmt"

@(test)
oscillator_accuracy :: proc(t:^testing.T) {
    sine_error,pitch_error:f64
    for i in 0..=65536 {
        phase:=f32(i)/65536
        pitch:=(phase-0.5)*32
        sine_error=max(sine_error,abs(f64(sine_cycle(phase))-math.sin(f64(phase)*2*math.PI)))
        pitch_error=max(pitch_error,abs(f64(pitch_ratio(pitch))/math.pow(f64(2),f64(pitch))-1))
    }
    fmt.println("sine max absolute error",sine_error,"pitch max relative error",pitch_error)
    testing.expect(t,sine_error<0.000001)
    testing.expect(t,pitch_error<0.000001)
}
