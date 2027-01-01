// The shared form of XM is still a valid XM. Every physical pattern uses
// its unpacked five-byte cells. Editing never shifts the instrument tail.
package composition

import "core:slice"
import source "../../core/media/song"

Cell :: source.XM_Cell
Document :: struct {
	data: []byte,
	orders, tracks, instruments, count, tail: int,
	start, header: [256]int,
	height: [256]int,
}

is_xm :: proc(data: []byte) -> bool {
	return len(data) >= 17 && string(data[:17]) == "Extended Module: "
}

// First pass sizes a normalization. The second writes into caller storage.
// With no destination, dense checks validate a borrowed shared document.
scan :: proc(data: []byte, dst: []byte = nil, dense := false) -> (Document, int) {
	if len(data)<80 || !is_xm(data) || source.u16_at(data,58)!=0x104 {return {},0}
	d := Document{data=data,orders=int(source.u16_at(data,64)),tracks=int(source.u16_at(data,68)),
	              count=int(source.u16_at(data,70)),instruments=int(source.u16_at(data,72))}
	if d.orders<1 || d.orders>256 || d.tracks<1 || d.tracks>source.MAX_TRACKS ||
	   d.count<1 || d.count>len(d.start) || d.instruments>255 {return {},0}
	header:=source.u32_at(data,60)
	if header>u32(len(data)-60) {return {},0}
	pos:=60+int(header)
	if pos<80+d.orders {return {},0}
	for v in data[80:][:d.orders] {if int(v)>=d.count {return {},0}}
	at:=pos
	if dst!=nil && copy(dst,data[:pos])!=pos {return {},0}
	for pat in 0..<d.count {
		if pos>len(data)-9 {return {},0}
		h:=source.u32_at(data,pos)
		rows,n:=int(source.u16_at(data,pos+5)),int(source.u16_at(data,pos+7))
		if data[pos+4]!=0 || h<9 || h>u32(len(data)-pos) || rows<1 || rows>256 {return {},0}
		size:=rows*d.tracks*size_of(Cell)
		if n>size || pos+int(h)>len(data)-n || (dense && n!=size) || at>max(int)-int(h)-size {return {},0}
		if dst!=nil {
			if at+int(h)+size>len(dst) {return {},0}
			copy(dst[at:],data[pos:][:h])
			dst[at+7],dst[at+8]=u8(size),u8(size>>8)
		}
		at+=int(h)
		pos+=int(h)
		start:=at if dst!=nil else pos
		d.header[pat],d.start[pat],d.height[pat]=start-int(h),start,rows
		if dst!=nil {
			span:=source.XM_Span{0,pos,pos+n,rows}
			if !source.xm_cells(data,span,slice.reinterpret([]Cell,dst[at:][:size])) {return {},0}
		}
		if dense || dst!=nil {
			body:=data if dense else dst
			for c in slice.reinterpret([]Cell,body[at:][:size]) {
				if c[0]>97 || int(c[1])>d.instruments {return {},0}
			}
		}
		at+=size
		pos+=n
	}
	if len(data)-pos>max(int)-at {return {},0}
	if dst!=nil {
		if copy(dst[at:],data[pos:])!=len(data)-pos {return {},0}
		d.data=dst[:at+len(data)-pos]
	}
	d.tail=at if dst!=nil else pos
	return d,at+len(data)-pos
}

pattern :: proc(d:^Document,order:int)->int {
	if order<0 || order>=d.orders {return -1}
	return int(d.data[80+order])
}

span :: proc(d:^Document,pat:int)->source.XM_Span {
    end:=d.header[pat+1] if pat+1<d.count else d.tail
    return {d.header[pat],d.start[pat],end,d.height[pat]}
}

// Shared cells borrow their bytes directly. A packed file uses one reusable
// scratch pattern for inspection and keeps its original storage for export.
cells :: proc(d:^Document,pat:int,scratch:[]Cell=nil)->[]Cell {
	if pat<0 || pat>=d.count {return nil}
	s:=span(d,pat)
    n:=s.rows*d.tracks
    // Local files supply scratch. A mask with four fields takes five
    // bytes too, so the byte count alone cannot identify an unpacked row.
    if scratch!=nil {
        if len(scratch)<n || !source.xm_cells(d.data,s,scratch[:n]) {return nil}
        return scratch[:n]
    }
    // Only callers holding a normalized or dense-validated document borrow.
    if s.end-s.start!=n*size_of(Cell) {return nil}
    return slice.reinterpret([]Cell,d.data[s.start:s.end])
}

Address :: struct {pattern,row,track,field:int}
offset :: proc(d:^Document,a:Address)->int {
	if a.pattern<0 || a.pattern>=d.count || a.track<0 || a.track>=d.tracks ||
	   a.row<0 || a.row>=d.height[a.pattern] || a.field<0 || a.field>=5 {return -1}
	return d.start[a.pattern]+5*(a.row*d.tracks+a.track)+a.field
}

stamp :: proc(c:^Cell,field,key,instrument,count:int)->bool {
	if field<0 || field>=5 {return false}
	old:=c^
	switch key {
	case -3: c[field]=0
	case -2: c[0]=97
	case -1:
		if field==0 {c[0]=1+c[0]%96}
		else if field==1 {c[1]=u8((int(c[1])+1)%(count+1))}
		else {c[field]+=1}
	case:
		if field==0 {
			if key<60 || key>155 || instrument<0 || instrument>=count {return false}
			c[0],c[1]=u8(key-59),u8(instrument+1)
		} else {
			if key<0 || key>255 || field==1 && key>count {return false}
			c[field]=u8(key)
		}
	}
	return old!=c^
}

// One stable word addresses a physical pattern even when several orders
// reference it. A field change carries its expected byte and replacement.
key :: proc(a:Address)->u32 {
	return u32(a.pattern)<<16 | u32(a.row)<<8 | u32(a.track)<<3 | u32(a.field)
}

address :: proc(k:u32)->Address {
	return {int(k>>16),int(k>>8&255),int(k>>3&31),int(k&7)}
}

locate :: proc(d:^Document,index:int)->(u32,bool) {
	for i in 0..<d.count {
		n:=index-d.start[i]
		if n>=0 && n<5*d.tracks*d.height[i] {
			return key({i,n/(5*d.tracks),n/5%d.tracks,n%5}),true
		}
	}
	return 0,false
}
