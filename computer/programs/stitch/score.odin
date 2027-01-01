package stitch

import "programs:tracker"
import cp "computer:checkpoint"
import score "computer:pattern"
import comp "shared:composition"
import samples "../../shared/song"
import "computer:draw"
import fe "computer:posix"

incoming_score:[]byte
sample_scratch: [samples.SCRATCH_BYTES]byte

decode_drop :: proc(data,raw:[]byte)->(int,string) {
    if len(data)>=16 && string(data[:16])=="-Furnace module-" {return score.parse(data,raw)}
    q:score.Score
    if len(data)>=4 && string(data[:4])=="PAT1" {
        if len(data)>len(raw) || !score.decode(&q,data) {return 0,"Invalid pattern document"}
        return copy(raw,data),""
    }
    clip,ok:=tracker.import_midi(data)
    if !ok || !score.init(&q,raw,"MIDI clip",int(clip.bpm),16,4,1,clip.order[:]) {
        return 0,"Use a module, pattern or single-tempo four-lane MIDI clip (64 steps)"
    }
    for index,order in clip.order {
        for row,r in clip.patterns[index] {
            for key,lane in row {
                c:=score.cell(&q,lane,order,r)
                if key!=0 {c^={key+48,0,12}}
                else {c.note=score.OFF}
            }
        }
    }
    return len(q.data),""
}

import_pattern :: proc(data:[]byte) {
    sampled:=len(data)>=4 && string(data[:4])=="FBS1"
    xm:=comp.is_xm(data)
    bytes:=len(data) if sampled else 2*score.MAX_BYTES
    if xm {
        _,n:=comp.scan(data)
        if n<=0 || n>max(int)-88 {show_pick("","Invalid XM 1.04 document");return}
        bytes=n
    }
    needed:=16+72+bytes
    if needed>len(incoming_score) && !extend(&incoming_score,max(needed,2*len(incoming_score))) {
        show_pick("","Score allocation failed")
        return
    }
    raw:=data
    if xm {
        fields:=[1]cp.Field{{1,.Bytes,1,0}}
        if cp.begin_array(raw_data(incoming_score[16:]),u32(bytes+72),1,u32(bytes),fields[:])!=i32(bytes+72) {show_pick("","Could not encode XM");return}
        doc,n:=comp.scan(data,incoming_score[88:])
        if n!=bytes {show_pick("","Invalid XM pattern");return}
        raw=doc.data
    } else if sampled {
        _,issue:=samples.open_document(data,sample_scratch[:])
        if issue!="" {show_pick("",issue);return}
    } else {
        buf:=incoming_score[16+72+score.MAX_BYTES:][:score.MAX_BYTES]
        count,why:=decode_drop(data,buf)
        if count==0 {show_pick("",why);return}
        raw=buf[:count]
    }
    n:=len(raw)
    at:=i32(n+72)
    if !xm {at=cp.save_bytes(raw_data(incoming_score[16:]),u32(n+72),raw)}
    if at!=i32(n+72) {show_pick("","Could not encode pattern document");return}
    if shared.board==0 && (!rack_loaded || len(rack.nodes)==0 || rack.nodes[0].app!="pattern") {
        if !select_preset("/canvas/ensemble") {show_pick("","Missing Ensemble project");return}
        rack_loaded=false
        open_rack()
        start_rack()
    }
    if !rack_loaded || rack.n==0 || rack.nodes[0].app!="pattern" {
        show_pick("","Open the Ensemble workshop to import here")
        return
    }
    for &g in rack.groups {g.folded=false}
    fit_canvas_camera()
    focus_window(rack.ports[0])
    pending_score=n+72
}

pending_score:int
deliver_score :: proc(r:draw.Ring)->fe.Error {
    if pending_score==0 {return .None}
    port:=rack.ports[0]
    if port>=u32(len(wins)) || !wins[port].used {pending_score=0;return .None}
    if wins[port].state!=STITCH_PORT_LIVE {return .None}
    if shared.board==0 {send_asset(r,&wins[port],incoming_score[:16+pending_score]) or_return}
    else {
        pane:=shared.panes[port]
        if !publish_asset(pane.id,pane.app,incoming_score[16:][:pending_score]) {return .Overflow}
    }
    pending_score=0
    return .None
}
