package game

import "core:mem"
import a "../../core/assets"
import n "../../core/network"
import q "../../core/network/quic"

// The initial document is immutable for the lifetime of the journal.
// Joining after a save must not replay the same edits on top of that save.
DOC_BASE :: 0x46444f43
DOC_STATUS :: 0x46484d50
DOC_SAVE :: 0x46534156
// Ask for the document receipt together with the first pin page. The
// attachment is the compiler output for this tick, never the latest view.
DOC_FRAME :: 0x46445231
Receipt :: struct { saved:bool, digest:n.Digest, preview:[]byte }

confirm_save :: proc(c:^Client,tick:u64,digest:n.Digest)->bool {
    result:=q.request(&c.socket,{kind=.Read,player=c.seat,action=DOC_SAVE,sequence=tick})
    return result.status==.OK && result.digest==digest
}

// Upload immutable typed rows before spending one ordered simulation tick
// on an edit. Retain the accepted bytes for late join and replay.
DOC_MAP :: 0x464d4150
DOC_MOUNT :: 0x464d4e54
STUDIO_PATH :: "mnt/net/studio"
STUDIO_ACTION :: 16
has_payload :: proc(action:u32)->bool { return action==15 || action==STUDIO_ACTION }
payload_path :: proc(action:u32)->string { return action==STUDIO_ACTION ? STUDIO_PATH : FIELD_PATH }

FIELD_PATH :: "mnt/net/finish"
DOC_FIELD :: 0x46475550
DOC_FETCH :: 0x46474154
Field_Upload :: struct { generation:u64, bytes:[dynamic]byte }

// Pipeline independent rows of the same transfer. One page of payload per
// batch bounds scratch space, while the file grant governs the total size.
upload_field :: proc(c: ^Client, data: []byte) -> bool {
    ROW :: len(n.Digest)
    requests, replies: [4096 / ROW]n.Message
    for base := 0; base < len(data); base += len(requests)*ROW {
        count := min(len(requests), (len(data)-base+ROW-1)/ROW)
        for i in 0..<count {
            off := base + i*ROW
            m := n.Message{kind=.Read, action=DOC_FIELD, player=c.seat, subject=u32(off)}
            m.argument = u32(copy(m.digest[:],data[off:]))
            requests[i] = m
        }
        if !q.exchange(&c.socket, requests[:count], replies[:count]) { return false }
        for &ack,i in replies[:count] {
            req := requests[i]
            if ack.status != .OK || ack.kind != .Read || ack.subject != req.subject + req.argument { return false }

        }
    }
    return true
}

fetch_field :: proc(c:^Client,tick:u64,nbytes:u32) -> ([]byte,bool) {
    header:=q.request(&c.socket,{kind=.Read,player=c.seat,action=DOC_FETCH,sequence=tick,argument=nbytes})
    if header.status!=.OK || header.kind!=.Read || header.action!=DOC_FETCH ||
       header.sequence!=tick || header.argument!=nbytes || nbytes==0 { return nil,false }
    return read_attachment(c,header,context.allocator)
}

DOC_NOTE :: 0x464e4f54
Note_Upload :: struct {
    generation: u64,
    used: int,
    bytes: [1024]byte,
}

document_request :: proc(s:^Authority,peer:^n.Peer,m:n.Message,attachment:^[]byte)->n.Message {
    denied:=n.Message{status=.Denied}
    if m.player==0 || peer.player!=m.player || s.world.members[m.player].generation!=peer.generation ||
       m.status!=.OK || m.tick!=0 || s.machine.document==nil { return denied }
    // Browsers have no local map compiler. Both mounts must describe the
    // same initial revision, including for peers joining after a live edit.
    if m.action==DOC_PUBLICATION {return publication(s,m,attachment)}
    if m.action==DOC_MOUNT {
        if attachment==nil || m.subject>1 { return denied }
        data,digest:=s.base,s.base_hash
        if m.subject==1 { data,digest=s.base_preview,s.preview_hash }
        // The attachment size travels in the unsigned argument field.
        if len(data)==0 || len(data)>int(max(u32)) { return denied }
        attachment^=data
        return {kind=.Read,action=DOC_MOUNT,subject=m.subject,argument=u32(len(data)),digest=digest}
    }
    if m.action==DOC_MAP {
        name:=transmute([]byte)s.base_room
        if int(m.subject)>len(name) { return denied }
        reply:=n.Message{kind=.Read,argument=u32(len(name)),subject=m.subject}
        copy(reply.digest[:],name[m.subject:])
        return reply
    }
    if m.action==DOC_FIELD {
        u:=&s.transfers[m.player-1]
        if m.subject==0 { clear(&u.bytes); u.generation=peer.generation }
        if u.generation!=peer.generation || int(m.subject)!=len(u.bytes) ||
           m.argument==0 || m.argument>32 || u64(m.subject)+u64(m.argument)>u64(s.machine.max_file) { return denied }
        bytes:=m.digest
        if append(&u.bytes,..bytes[:m.argument])!=int(m.argument) { return denied }
        return {kind=.Read,subject=u32(len(u.bytes))}
    }
    if m.action==DOC_FETCH {
        data:=s.fields[m.sequence]
        // Each peer replays the same immutable payload. Return one attachment
        // so a large score does not stall the room for hundreds of round trips.
        if attachment==nil || m.subject!=0 || len(data)==0 || len(data)!=int(m.argument) {return denied}
        attachment^=data
        return {kind=.Read,action=DOC_FETCH,sequence=m.sequence,argument=m.argument,digest=a.digest(data)}
    }
    if m.action==DOC_SAVE {
        if s.receipts==nil { return denied }
        result,ok:=s.receipts^[m.sequence]
        if !ok || !result.saved { return denied }
        return {kind=.Read,digest=result.digest}
    }
    if m.sequence!=0 { return denied }
    if m.action==DOC_STATUS {
        // The status query never transfers a second copy of the room.
        if m.argument!=0 || m.subject!=0 { return denied }
        return {kind=.Read,revision=s.saved_revision,sequence=u64(s.live_revision),digest=s.saved_hash}
    }
    if m.action==DOC_BASE {
        reply:=n.Message{kind=.Read,argument=u32(len(s.base)),subject=m.subject}
        if m.argument==0 { reply.digest=s.base_hash; return reply }
        if int(m.subject)>=len(s.base) { return denied }
        copy(reply.digest[:],s.base[m.subject:])
        return reply
    }
    upload:=&s.notes[m.player-1]
    if m.subject==0 { upload.generation,upload.used=peer.generation,0 }
    if peer.generation!=upload.generation || int(m.subject)!=upload.used ||
       m.argument==0 || m.argument>32 || upload.used+int(m.argument)>len(upload.bytes) { return denied }
    bytes:=m.digest
    upload.used+=copy(upload.bytes[upload.used:],bytes[:m.argument])
    reply:=n.Message{kind=.Read,subject=u32(upload.used)}
    if m.revision==1 {
        upload.generation=0
        id:=s.append_note(m.player,upload.bytes[:upload.used])
        if id==0 { return denied }
        reply.argument=u32(id)
    }
    return reply
}

// A desktop World pane, like a browser viewer, has no project directory.
// Read the immutable journal mounts without opening a global author workspace.
read_mount :: proc(c:^Client,subject:u32,heap:mem.Allocator)->([]byte,bool) {
    if subject>1 {return nil,false}
    header:=q.request(&c.socket,{kind=.Read,player=c.seat,action=DOC_MOUNT,subject=subject})
    if header.status!=.OK || header.kind!=.Read || header.action!=DOC_MOUNT ||
       header.subject!=subject || header.argument==0 {return nil,false}
    return read_attachment(c,header,heap)
}

read_attachment :: proc(c:^Client,header:n.Message,heap:mem.Allocator)->([]byte,bool) {
    data:=make([]byte,int(header.argument),heap)
    if !q.read_exact(&c.socket,data) || a.digest(data)!=header.digest {
        delete(data,heap)
        return nil,false
    }
    return data,true
}

fetch_base :: proc(c:^Client,local:[]byte,heap:mem.Allocator)->([]byte,bool) {
    m:=n.Message{kind=.Read,player=c.seat,action=DOC_BASE}
    info:=q.request(&c.socket,m)
    if info.status!=.OK || info.argument==0 { return nil,false }
    if a.digest(local)==info.digest { return local,true }
    // Fetch the same immutable, digest-checked attachment as the browser.
    // Avoid a request/response round trip per 32 bytes of map source.
    data,ok:=read_mount(c,0,heap)
    if !ok || len(data)!=int(info.argument) || a.digest(data)!=info.digest {
        delete(data,heap)
        return nil,false
    }
    delete(local,heap)
    return data,true
}

send_note :: proc(c:^Client,data:[]byte)->int {
    for at:=0;at<len(data);at+=32 {
        m:=n.Message{kind=.Read,player=c.seat,action=DOC_NOTE,subject=u32(at)}
        m.argument=u32(copy(m.digest[:],data[at:]))
        if at+int(m.argument)==len(data) { m.revision=1 }
        reply:=q.request(&c.socket,m)
        if reply.status!=.OK || reply.subject!=m.subject+m.argument { return 0 }
        if m.revision==1 { return int(reply.argument) }
    }
    return 0
}
