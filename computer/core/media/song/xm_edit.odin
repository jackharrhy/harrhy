package song
import wire "../../../shared/song"

// A span owns no bytes. It indexes one physical pattern, so orders referring
// to it see the same edit. Only the touched pattern body is rewritten.
XM_Span :: struct { header, start, end, rows: int }

xm_index :: proc(data: []byte) -> ([]XM_Span, bool) {
	if len(data) < 80 || string(data[:17]) != "Extended Module: " || u16_at(data, 58) != 0x0104 {
		return nil, false
	}
	count := int(u16_at(data, 70))
	pos := 60 + int(u32_at(data, 60))
	if pos < 80 || pos > len(data) || count > (len(data)-pos)/9 {
		return nil, false
	}
	spans := make([]XM_Span, count)
	for &span in spans {
		if pos > len(data)-9 {
			delete(spans)
			return nil, false
		}
		h, n, rows := int(u32_at(data, pos)), int(u16_at(data, pos+7)), int(u16_at(data, pos+5))
		if h < 9 || h > len(data)-pos-n || rows < 1 || rows > 256 {
			delete(spans)
			return nil, false
		}
		span = {pos, pos+h, pos+h+n, rows}
		pos = span.end
	}
	return spans, true
}

xm_cells :: proc(data: []byte, span:XM_Span, out:[]XM_Cell) -> bool {
    bytes:=data[span.start:span.end]
    for &c in out {
        if len(bytes)==0 {c={};continue}
        value,next,ok:=xm_cell(bytes)
        if !ok {return false}
        c,bytes=value,next
    }
    return len(bytes)==0
}

xm_write :: proc(data:[]byte, span:XM_Span, cells:[]XM_Cell)->[]byte {
    body:=make([]byte,len(cells)*5)
    defer delete(body)
    n:=0
    for &c in cells {
        if c[0]>=128 {return nil}
        mask:=u8(128)
        for x,k in c {if x!=0 {mask|=1<<uint(k)}}
        if mask==159 {copy(body[n:],c[:]);n+=5;continue}
        body[n]=mask
        n+=1
        for x in c {if x!=0 {body[n]=x;n+=1}}
    }
    if n>65535 {return nil}
    dst:=make([]byte,len(data)-(span.end-span.start)+n)
    copy(dst,data[:span.start])
    dst[span.header+7],dst[span.header+8]=u8(n),u8(n>>8)
    copy(dst[span.start:],body[:n])
    copy(dst[span.start+n:],data[span.end:])
    return dst
}

// Lower just one packed pattern through the importer's existing XM rules.
// The caller owns a temporary arena for this operation.
xm_compile_pattern :: proc(data:[]byte, tracks:int)->([]wire.Cell,bool) {
    p:Pattern
    warnings:Song
    _,err:=xm_pattern(data,tracks,&p,&warnings)
    if err!="" {return nil,false}
    cells:=make([]wire.Cell,len(p.cells))
    for c,i in p.cells {
        cells[i]={u16le(c.row),c.track,c.column,c.note,c.instrument,c.volume,c.level,c.effect,c.param,c.present,0}
    }
    return cells,true
}
