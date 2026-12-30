package stitch

import documents "shared:documents"
import "computer:audio"
import "computer:canvas"
import "computer:draw"
import fe "computer:posix"

import "shared:studio"

// Cells address (pattern, row, track) independently of their memory layout.

AUDIO_KEY :: studio.AUDIO_KEY
MATERIAL_KEY :: studio.MATERIAL_KEY
TEMPO :: studio.TEMPO
ORDER :: studio.ORDER
CELL :: studio.CELL
SOURCE :: studio.SOURCE
SHAPE :: studio.SHAPE
LEVEL :: studio.LEVEL
BUS :: studio.BUS
CUTOFF :: studio.CUTOFF
FEEDBACK :: studio.FEEDBACK
GAIN :: studio.GAIN
MODULE_POS :: studio.MODULE_POS
property :: proc(node,key,x:u32,y:u32=0) -> bool {
    return append_change(documents.property(shared.board,node,key,x,y))
}

musical_value :: studio.musical_value

receive_audio :: proc(c:canvas.Change) {
    key,id:=u32(c.property),u32(c.node)
    if key==MODULE_POS {
        p:=point(c)
        if id<len(score.pos) && abs(p.x)<=1e7 && abs(p.y)<=1e7 {
            score.pos[id],shared.patch.pos[id]=p,p
        }
        return
    }
    if c.x>255 { return }
    v:=musical_value(&score.live,key,id)
    if v==nil { return }
    old:=v^
    v^=u8(c.x)
    if !audio.valid(score.live) { v^=old; return }
    musical_value(&shared.patch.live,key,id)^=v^
}

send_audio :: proc(key,id:u32) -> bool {
    a:=musical_value(&score.live,key,id)^
    b:=musical_value(&shared.patch.live,key,id)^
    return a==b || preview_change(documents.property(shared.board,id,key,u32(a)),
                                  documents.property(shared.board,id,key,u32(b)))
}

publish_patch :: proc(r:draw.Ring) -> fe.Error {
    now,old:=&score.patch,&shared.patch
    if !now.visible { return .None }
    if !old.visible && !share(r,canvas.VISIBLE,0,0,1,0) { return .Overflow }
    if shared.playing!=score.running && !share(r,canvas.TRANSPORT,0,0,u32(score.running),0) { return .Overflow }
    for p,i in now.pos {
        if old.pos[i]!=p && !preview_change(
            documents.property(shared.board,u32(i),MODULE_POS,transmute(u32)p.x,transmute(u32)p.y),
            documents.property(shared.board,u32(i),MODULE_POS,transmute(u32)old.pos[i].x,transmute(u32)old.pos[i].y),
        ) { return .Overflow }
    }
    if now.live!=old.live {
        for key in ([4]u32{TEMPO,CUTOFF,FEEDBACK,GAIN}) {
            if !send_audio(key,0) { return .Overflow }
        }
        for i in u32(0)..<4 {
            for key in ([5]u32{ORDER,SOURCE,SHAPE,LEVEL,BUS}) {
                if !send_audio(key,i) { return .Overflow }
            }
            for row,j in now.live.song.patterns[i] {
                if row==old.live.song.patterns[i][j] { continue }
                for k in u32(0)..<4 {
                    if !send_audio(CELL,(i<<16)|(u32(j)<<8)|k) { return .Overflow }
                }
            }
        }
    }
    for key in ROUTE_FIELDS {
        a,b:=studio.read(old.route,key),studio.read(now.route,key)
        if a!=b && !preview_change(documents.property(shared.board,0,key,b),documents.property(shared.board,0,key,a)) { return .Overflow }
    }
    old^=now^
    shared.playing=score.running
    return .None
}
