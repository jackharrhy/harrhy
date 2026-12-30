package stitch

import "programs:tracker"

import "computer:audio"
import fe "computer:posix"

// A shelf contains immutable copies. The work in progress and the last
// card carried into the world are independent of this selection.
Shelf :: tracker.Shelf

reserve_card :: proc(s:^Shelf) -> bool {
    return s.count<len(s.items) || extend(&s.items,max(8,s.count*2))
}

add_card :: proc(s:^Shelf,p:audio.Performance) {
    s.items[s.count]=p
    s.index=s.count
    s.count+=1
}

mount_shelf :: proc(h:fe.Host) {
    score.mounted=true
    score.status="No card storage"
    n,err:=fe.file_size(h,"mnt/document")
    if err!=.None || n<4 { return }
    buf:=take(byte,int(n))
    if buf==nil { return }
    data,e:=fe.read_file(h,"mnt/document",buf)
    if e!=.None || len(data)<4 || string(data[:4])!="FCS1" { return }
    off:=4
    for off<len(data) {
        if len(data)-off<4 { return }
        size:=int(word(data,off))
        off+=4
        if size<=0 || size>len(data)-off { return }
        c,ok:=audio.decode(data[off:off+size])
        off+=size
        if !ok { continue }
        s:=&score.shelf[c.kind]
        if !reserve_card(s) { return }
        add_card(s,c.data)
    }
    score.writable=true
    score.status="Save a copy, then take it into the game"
}

card_number :: proc(dst:[]byte,value:int) -> int {
    n:=0
    if value>=10 { n=card_number(dst,value/10) }
    dst[n]=48+u8(value%10)
    return n+1
}

card_action :: proc(h:fe.Host,id:int) {
    s:=&score.shelf[score.card]
    if id==25 {
        if !score.writable || !reserve_card(s) { score.status="No card storage"; return }
        buf:audio.Card_Buffer
        data:=audio.encode(&buf,{score.card,score.live})
        if fe.append_record(h,data)==0 { score.status="Card write failed"; return }
        add_card(s,score.live)
        score.status="Saved new card"
        return
    }
    if id==29 && s.count==0 { score.status="Save a card first"; return }
    // A cable is optional for a portable card. Resolve ambiguous destinations
    // using the explicit patch instead of picking a random game window.
    d:=score.destination
    if !music_live(d) {
        d={}
        for &w in wins {
            if !w.used || w.state!=STITCH_PORT_LIVE || !has_return(w.port) { continue }
            if d[1]!=0 { score.status="Patch Stereo to choose a game"; return }
            d={w.port,w.handle,w.epoch}
        }
    }
    if !music_live(d) { score.status="Open a game with monitors"; return }
    if route_count+audio.PARTS>len(routes) { score.status="Busy, try again"; return }
    c:=audio.Card{3,audio.initial()}
    if id==29 { c={score.card,s.items[s.index]} }
    for i in 0..<audio.PARTS {
        msg:=audio.carry_message(c,i)
        queue_route(d[1],d[2],STITCH_ROUTE_EV_TEXT,data=string(msg[:]))
    }
    score.running,score.changed,score.restart=false,true,true
    synth_reset=true; score.player.row,score.player.peak=0,{}
    focus_window(d[0])
    score.status=id==29 ? "Card in hand   /   E at the master rack" : "Card stowed"
}

// Only an explicit local drop creates a private shelf entry. Loading it
// remains a separate user action so an edit in progress cannot be lost.
drop_pending:bool
drop_bytes:[]byte
receive_drop :: proc(h:fe.Host) {
    drop_pending=false
    if shared.board!=0 { return }
    path :: "mnt/pin/drop.bin"
    n,err:=fe.file_size(h,path)
    if err!=.None || n<14 || n>u32(max(i32)) || !extend(&drop_bytes,int(n)) {
        show_pick("","Could not read dropped file")
        return
    }
    b,e:=fe.read_file(h,path,drop_bytes[:n])
    if e!=.None { show_pick("","Could not read dropped file"); return }
    song,ok:=tracker.import_midi(b)
    if !ok {
        show_pick("","Use a short MIDI clip with one tempo, up to 64 steps and four notes per step")
        return
    }
    if !score.mounted { mount_shelf(h) }
    s:=&score.shelf[0]
    if !reserve_card(s) { full_notice(); return }
    p:=audio.initial()
    p.song=song
    add_card(s,p)
    select_view(VIEW_CANVAS)
    open_music()
    score.card=0
    score.status="MIDI clip ready. Click Load to replace the current song."
}
