package playback

import "core:slice"

@(private)
decode :: proc(out: []i16, src: []byte, codec: int) {
	switch codec {
	case 0:
		when ODIN_ENDIAN == .Little {
			copy(slice.reinterpret([]byte,out),src)
		} else {
			for &x,i in out { x = i16(read16(src,2*i)) }
		}
	case 1:
		// BRR predictor state crosses blocks, never waveform boundaries.
		a,b := i32(0),i32(0)
		for &x,i in out {
			block := src[i/16*9:]
			shift := block[0]>>4
			n := i32(i8(block[1+i%16/2]<<uint((i%2)*4))>>4)
			s := (n<<shift)>>1
			if shift > 12 { s = -2048 if n < 0 else 0 }
			switch (block[0]>>2)&3 {
			case 1: s += a+((-a)>>4)
			case 2: s += 2*a+((-3*a)>>5)-b+(b>>4)
			case 3: s += 2*a+((-13*a)>>6)-b+((3*b)>>4)
			}
			a,b = clamp(s,-32768,32767),a
			x = i16(a)
		}
	case 2:
		for &x,i in out {
			u := ~src[i]
			mag := ((i32(u&15)*8+132)<<((u>>4)&7))-132
			x = i16(-mag if u&128 != 0 else mag)
		}
	}
}
