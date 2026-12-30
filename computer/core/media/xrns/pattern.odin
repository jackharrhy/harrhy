package xrns

import "core:strconv"
import "../song"

@(private)
hex :: proc(s: string) -> (u8,bool) {
	if len(s) < 2 { return 0,false }
	x,ok := strconv.parse_uint(s[:2],16)
	return u8(x),ok
}

@(private)
note :: proc(s: string) -> u8 {
	if s == "OFF" { return song.NOTE_OFF }
	if len(s) < 3 || s[0] < 'A' || s[0] > 'G' || s[2] < '0' || s[2] > '9' { return 0 }
	semi := [7]u8{9,11,0,2,4,5,7}
	return min(119,(s[2]-'0')*12+semi[s[0]-'A']+u8(s[1]=='#'))+1
}

@(private)
volume :: proc(s: string) -> (song.Volume,u8) {
	if len(s) < 2 { return .None,0 }
	if s[0] == 'R' || s[0] == 'D' {
		x,_ := strconv.parse_uint(s[1:2],16)
		if s[0] == 'D' { return .Down,u8(x) }
		if x > 0 { return .Retrig,u8(x) }
	} else if x,ok := hex(s); ok {
		return .Set,min(x,128)
	}
	return .None,0
}

@(private)
effect :: proc(line: Node, cell: ^song.Cell) {
	for d in nodes(first(line,"EffectColumns"),"EffectColumn") {
		switch text(d,"Number") {
		case "0D": cell.effect = .Porta_Down
		case "0G": cell.effect = .Tone_Porta
		case "0I": cell.effect = .Fade_In
		case "0L": cell.effect = .Track_Level
		case "0O": cell.effect = .Fade_Out
		case: continue
		}
		if x,ok := hex(text(d,"Value")); ok { cell.param,cell.present = x,1 }
		break
	}
}

@(private)
pattern :: proc(n: Node, active: ^u8) -> (song.Pattern,string) {
	rows := clamp(num(n,"NumberOfLines",64),1,512)
	cells: [dynamic]song.Cell
	for track,i in nodes(n,"PatternTrack") {
		if i >= song.MAX_TRACKS { return {},TRACK_ERROR }
		for line in nodes(track,"Line") {
			row := -1
			for a in line.elements[line.i].attribs {
				if a.key == "index" { row = integer(a.val,-1) }
			}
			if row < 0 || row >= rows { continue }
			columns := nodes(first(line,"NoteColumns"),"NoteColumn")
			// Column zero carries the track effect even on a line without notes.
			for j in 0..<clamp(len(columns),1,12) {
				c := song.Cell{row=u16(row),track=u8(i),column=u8(j)}
				if j == 0 { effect(line,&c) }
				if j < len(columns) {
					d := columns[j]
					c.note = note(text(d,"Note"))
					if x,ok := hex(text(d,"Instrument")); ok { c.instrument = min(x,254)+1 }
					c.volume,c.level = volume(text(d,"Volume"))
				}
				if c.note != 0 || c.instrument != 0 || c.volume != .None || c.effect != .None {
					append(&cells,c)
					active^ = max(active^,u8(i+1))
				}
			}
		}
	}
	return {u16(rows),cells[:]},""
}

@(private)
sequence :: proc(n: Node, count: int) -> []song.Order {
	orders: [dynamic]song.Order
	for entry in nodes(n,"SequenceEntry") {
		idx := num(entry,"Pattern",-1)
		if idx < 0 || idx >= count { continue }
		order := song.Order{pattern=u16(idx)}
		for mute in nodes(first(entry,"MutedTracks"),"MutedTrack") {
			t := integer(body(mute),-1)
			if t >= 0 && t < song.MAX_TRACKS { order.muted |= 1<<uint(t) }
		}
		append(&orders,order)
	}
	if len(orders) == 0 && count > 0 { append(&orders,song.Order{}) }
	return orders[:]
}
