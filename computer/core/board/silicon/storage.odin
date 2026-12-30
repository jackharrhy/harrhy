package silicon

import le "core:encoding/endian"
import "core:hash"

Page :: 4096
Burst :: 16384
Stream_Size :: 16384
Status :: enum u8 { OK, IO, Range, Protected, Busy, Invalid, Unsupported }

Flash :: struct {
    reads,writes,syncs: u64,
    sequence,checksum,rx_pos,tx_pos: u32,
    dirty: u16,
    lock,busy: u8,
    heavy,stream: bool,
    rx,tx: [dynamic]byte,
    staged: []byte,
    committed: []byte,
    pages: []bool,
}

flash_init :: proc(f:^Flash, disk:[]byte,stream:bool) {
    f.stream = stream
    f.sequence = 1
    f.committed = disk
    f.staged = make([]byte,len(disk))
    copy(f.staged,disk)
    f.pages = make([]bool,len(disk)/Page)
    f.checksum = hash.crc32(disk)
}

flash_destroy :: proc(f:^Flash) {
    delete(f.staged)
    delete(f.pages)
    delete(f.rx)
    delete(f.tx)
}

mark :: proc(f:^Flash,start,end:int) {
    if start >= end { return }
    for i in start/Page..<(end+Page-1)/Page {
        if !f.pages[i] { f.pages[i] = true; f.dirty += 1 }
    }
}

// Commit and power loss transfer the same dirty pages in opposite directions.
transfer :: proc(f:^Flash,commit:bool) {
    if f.dirty == 0 { return }
    dst,src := f.committed,f.staged
    if !commit { dst,src = src,dst }
    for &dirty,i in f.pages {
        if dirty {
            copy(dst[i*Page:][:Page],src[i*Page:][:Page])
            dirty = false
        }
    }
    f.dirty = 0
    if commit { f.checksum = hash.crc32(f.committed) }
}

power_loss :: proc(f:^Flash) {
    transfer(f,false)
    clear(&f.rx)
    clear(&f.tx)
    f.rx_pos,f.tx_pos = 0,0
    f.busy,f.lock,f.heavy = 0,0,false
}

synced :: proc(f:^Flash) {
    f.sequence = max(1,f.sequence+1)
    f.syncs += 1
    f.busy = 1
}

flash_control :: proc(f:^Flash,cmd:u32,arg:[]byte,wp:bool) -> (Status,u32) {
    failure :: max(u32)
    switch cmd {
    case 1,2:
        if f.stream { return .Unsupported,failure }
        if wp { return .Protected,failure }
        if len(arg) < (8 if cmd == 1 else 4) { return .Invalid,failure }
        start := int(le.unchecked_get_u32le(arg))
        if start < 0 || start > len(f.staged) { return .Range,failure }
        if cmd == 1 {
            n := int(le.unchecked_get_u32le(arg[4:]))
            if n < 0 || n > len(f.staged)-start { return .Range,failure }
            if n == 0 { return .OK,0 }
            if f.heavy { return .Busy,failure }
            f.heavy = true
            for &v in f.staged[start:][:n] { v = 0 }
            mark(f,start,start+n)
            f.busy = 1
            return .OK,u32(n)
        }
        if f.heavy { return .Busy,failure }
        f.heavy = true
        for i in start/Page..<len(f.pages) {
            lo,hi := max(start,i*Page),(i+1)*Page
            changed := false
            for &v in f.staged[lo:hi] {
                if v != 0 { v = 0; changed = true }
            }
            if changed { mark(f,lo,hi) }
        }
        return .OK,u32(start)
    case 3:
        if len(arg) == 0 || arg[0] > 2 { return .Invalid,failure }
        f.lock = arg[0]
        return .OK,u32(f.lock)
    case 4: power_loss(f); return .OK,0
    }
    return .Unsupported,failure
}

flash_request :: proc(f:^Flash,p,out:[]byte,wp:bool) -> int {
    if len(p) == 0 || len(out) < 20 { return 0 }
    out[0],out[1] = p[0],0
    if len(p) >= 4 { copy(out[2:4],p[2:4]) }
    switch p[0] {
    case 0x10:
        _ = le.put_u16(out[2:],.Little,19 if f.stream else 63)
        _ = le.put_u32(out[4:],.Little,u32(len(f.committed)))
        _ = le.put_u32(out[8:],.Little,1 if f.stream else Page)
        _ = le.put_u32(out[12:],.Little,Burst)
        _ = le.put_u32(out[16:],.Little,f.sequence)
        return 20
    case 0x11:
        if len(p)<10 { return 0 }
        f.reads += 1
        n := min(int(le.unchecked_get_u16le(p[8:])),Burst)
        if len(out)-8 < n { return 0 }
        if f.stream {
            n = min(n,len(f.rx))
            _ = le.put_u32(out[4:],.Little,f.rx_pos)
            copy(out[8:],f.rx[:n])
            copy(f.rx[:],f.rx[n:])
            resize(&f.rx,len(f.rx)-n)
            f.rx_pos += u32(n)
            return 8+n
        }
        copy(out[4:8],p[4:8])
        off := int(le.unchecked_get_u32le(p[4:]))
        if off < 0 || off > len(f.staged) { out[1] = u8(Status.Range); return 8 }
        return 8+copy(out[8:][:n],f.staged[off:])
    case 0x12:
        if len(p)<8 { return 0 }
        f.writes += 1
        copy(out[4:8],p[4:8])
        out[8],out[9] = 0,0
        if wp { out[1] = u8(Status.Protected); return 10 }
        data := p[8:]
        n := len(data)
        if n > Burst { out[1] = u8(Status.Range); return 10 }
        if f.stream {
            n = min(n,Stream_Size-len(f.tx))
            append(&f.tx,..data[:n])
            _ = le.put_u32(out[4:],.Little,f.tx_pos)
            f.tx_pos += u32(n)
        } else {
            off := int(le.unchecked_get_u32le(p[4:]))
            if off < 0 || off > len(f.staged)-n { out[1] = u8(Status.Range); return 10 }
            if n == 0 { return 10 }
            if p[1]&1 != 0 {
                if f.heavy { out[1] = u8(Status.Busy); return 10 }
                f.heavy = true
                copy(f.committed[off:],data)
                f.checksum = hash.crc32(f.committed)
                synced(f)
            } else { mark(f,off,off+n) }
            copy(f.staged[off:],data)
        }
        _ = le.put_u16(out[8:],.Little,u16(n))
        return 10
    case 0x13:
        if len(p)<8 { return 0 }
        status,value := flash_control(f,le.unchecked_get_u32le(p[4:]),p[8:],wp)
        out[1] = u8(status)
        _ = le.put_u32(out[4:],.Little,value)
        return 8
    case 0x14:
        _ = le.put_u16(out[2:],.Little,u16(wp)|u16(f.busy>0)<<1)
        _ = le.put_u32(out[4:],.Little,u32(len(f.rx)))
        _ = le.put_u32(out[8:],.Little,u32(Stream_Size-len(f.tx)) if f.stream else 0)
        _ = le.put_u16(out[12:],.Little,f.dirty)
        return 14
    case 0x15:
        if len(p)<4 { return 0 }
        crc:u32
        switch {
        case wp && !f.stream: out[1] = u8(Status.Protected)
        case f.heavy && !f.stream: out[1] = u8(Status.Busy)
        case:
            if !f.stream {
                f.heavy = true
                transfer(f,true)
                if p[1]&1 != 0 { crc = f.checksum }
            }
            synced(f)
        }
        _ = le.put_u32(out[4:],.Little,f.sequence)
        _ = le.put_u32(out[8:],.Little,crc)
        return 12
    }
    return 0
}

rom_request :: proc(data:[]byte,rev:u32,p,out:[]byte) -> int {
    if len(p) == 0 || len(out) < 9 { return 0 }
    out[0] = p[0]
    switch p[0] {
    case 0:
        write(out[1:],u32(len(data)))
        write(out[5:],rev)
        return 9
    case 1:
        if len(p)<7 { return 0 }
        start := int(word(p[1:]))
        copy(out[1:5],p[1:5])
        if start < 0 || start >= len(data) { return 5 }
        n := min(int(le.unchecked_get_u16le(p[5:])),32768,len(data)-start)
        if len(out) < 5+n { return 0 }
        return 5+copy(out[5:],data[start:][:n])
    }
    return 0
}
