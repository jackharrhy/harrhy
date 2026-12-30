package game

import "core:strconv"
import "core:fmt"
import "core:strings"
import n "../../core/network"

// Device packets consumed at the start of a tick. Keep changes only.
// Display pixels and audio samples never enter the simulation journal.
PIN_READ :: 0x314e4950
Pin_Update :: struct {
    port: u32,
    bytes: []byte,
}
Pin_Log :: struct {
    last: map[u32][]byte,
    rows: [dynamic]Pin_Update,
    ends: [dynamic]int,
}

close_pins :: proc(log: ^Pin_Log) {
    for row in log.rows { delete(row.bytes) }
    delete(log.rows)
    delete(log.ends)
    delete(log.last)
}

record_pins :: proc(log: ^Pin_Log, files: map[string][]byte) {
    prefix :: "mnt/pin/board"
    for path,tx in files {
        if !strings.has_prefix(path,prefix) || !strings.has_suffix(path,".tx") { continue }
        name := path[:len(path)-3]
        value,ok := strconv.parse_uint(name[len(prefix):],10)
        if !ok || value > uint(max(u32)) { continue }
        port := u32(value)
        pins := files[name]
        if len(pins)<8 || len(tx)<4 { continue }
        previous := log.last[port]
        if len(previous)==8+len(tx) && string(previous[:8])==string(pins[:8]) && string(previous[8:])==string(tx) { continue }
        data := make([]byte,8+len(tx))
        copy(data,pins[:8])
        copy(data[8:],tx)
        append(&log.rows,Pin_Update{port,data})
        log.last[port] = data
    }
    for port,previous in log.last {
        if previous != nil && files[fmt.tprintf("mnt/pin/board%d.tx",port)] == nil {
            append(&log.rows,Pin_Update{port,nil})
            log.last[port] = nil
        }
    }
    append(&log.ends,len(log.rows))
}

// Only called after the normal authenticated journal read succeeds.
// revision selects the change, subject selects a byte offset in it.
pin_page :: proc(log: ^Pin_Log, m: n.Message) -> n.Message {
    end := log.ends[m.tick-1]
    start := 0 if m.tick==1 else log.ends[m.tick-2]
    out := n.Message{kind=.Read,tick=m.tick,player=m.player,revision=u32(end-start)}
    if start+int(m.revision) >= end { return out }
    row := log.rows[start+int(m.revision)]
    if int(m.subject)>len(row.bytes) { return {status=.Malformed} }
    out.subject,out.argument = row.port,u32(len(row.bytes))
    copy(out.digest[:],row.bytes[m.subject:])
    return out
}

// The queried tick was already authenticated against the immutable journal.
mounts_changed :: proc(s:^Authority,tick:u64) -> bool {
    if s.receipts!=nil {
        r:=s.receipts^[tick]
        if r.saved || len(r.preview)>0 {return true}
    }
    if tick==0 || tick>u64(len(s.pins.ends)) {return false}
    start:=0 if tick==1 else s.pins.ends[tick-2]
    return s.pins.ends[tick-1]!=start
}
