// Query a real output without starting an instrument or changing the device.
package main

import "core:encoding/endian"
import "core:fmt"
import "core:os"
import "core:time"
import "../../../../hosts/native/odin/audio"
import "../../../../hosts/native/odin/instruments"
import "../../../../hosts/native/odin/platform"

main :: proc() {
	buf: [64]u8
	assert(os.get_env(buf[:], "COMPUTER_AUDIO_FRAMES") == "", "Unset the period override before running the probe")
	s := instruments.create()
	defer instruments.destroy(s)
	pcm: [audio.CAPACITY]f32
	pcm[1000] = 0.125
	audio.begin(&s.mixer)
	audio.stage(&s.mixer, pcm[:], 2, true)
	audio.publish(&s.mixer)
	assert(platform.update(&s.playback, &s.mixer, &s.probe) && s.playback.output != nil, "No playback device")
	// Wait for delivery, including a cold device start. The probe mutes the
	// callback after it checks the samples, before returning to the driver.
	start := time.tick_now()
	for !platform.audible(&s.playback) && time.tick_since(start) < 2*time.Second {
		time.sleep(10*time.Millisecond)
	}
	when ODIN_OS == .Darwin {
		data: [^]u8
		n := instruments.device_report(s, max(u32), 0, &data)
		assert(n >= 48)
		info := data[:n]
		word := endian.unchecked_get_u32le
		period, rate := word(info), word(info[4:])
		assert(period > 0 && rate > 0 && word(info[16:]) == period)
		assert(period >= word(info[8:]) && period <= word(info[12:]))
		active := word(info[32:])
		found := false
		for pos := 48; pos < n; {
			assert(n-pos >= 12)
			count := int(word(info[pos+8:]))
			assert(count <= n-pos-12)
			if word(info[pos:]) == 1 && word(info[pos+4:]) == active {found = true}
			pos += 12 + count
		}
		assert(active != 0 && found)
		fmt.println("Core Audio active output listed, rate", rate, "period", period)
	}
	delivered := platform.audible(&s.playback)
	platform.stop(&s.playback)
	fmt.println("Silent output callbacks", s.probe.calls, "frames", s.probe.frames)
	assert(s.probe.calls > 0 && s.probe.frames > 0 && !s.probe.audition, "No muted device callbacks")
	assert(delivered, "Test impulse never reached the output callback")
}
