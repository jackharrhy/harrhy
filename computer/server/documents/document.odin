package world_server

import "base:runtime"
import "core:fmt"
import "../game"
import a "../../core/assets"
import "core:os"
import "core:mem"
import "core:strings"
import "core:time"
import le "core:encoding/endian"
import kv "../../core/kv3"
import w "../../core/wasm"
import "../../engine/author"
import "../../engine/compiler"
import "../../engine/project"
import "../../engine/project/games"

Workspace :: struct {
    viewer: ^game.Client,
    receipts: map[u64]game.Receipt,
    root, folder, name, project_id: string,
    assets: project.Assets,
    editor: ^author.Editor,
    scratch: mem.Dynamic_Arena,
    current, picture, pinned: []byte,
    picture_borrowed: bool,
    transfer: [dynamic]byte,
    operation: u32,
    total: int,
}
workspace: Workspace

// The journal starts with this exact preview. Keep its storage when a
// live edit replaces the current picture, without copying it at boot.
pin_preview :: proc()->[]byte {
    workspace.pinned=workspace.picture
    workspace.picture_borrowed=true
    return workspace.pinned
}

release_picture :: proc(ws:^Workspace,heap:mem.Allocator) {
    if !ws.picture_borrowed { delete(ws.picture,heap) }
    ws.picture_borrowed=false
}

open_workspace :: proc(s:^w.Session,exe:string,headless:bool,viewer:^game.Client=nil,project: string="") {
    root:=project
    if root=="" { root=os.get_env("COMPUTER_PROJECT_DIR",context.allocator) }
    if root=="" && headless { return }
    if root=="" {
        path:=fmt.tprintf("%s/../Resources/author-root",exe)
        if data,err:=os.read_entire_file(path,context.allocator); err==nil { root=string(data) }
    }
    if root=="" { return }
    if !os.exists(fmt.tprintf("%s/game.fproj",root)) { return }
    workspace.viewer=viewer
    workspace.receipts=make(map[u64]game.Receipt)
    workspace.root=root
    mem.dynamic_arena_init(&workspace.scratch)
    context.allocator=mem.dynamic_arena_allocator(&workspace.scratch)
    context.temp_allocator=context.allocator
    project_info, issue := games.read(root)
    if issue != "" { fmt.eprintln(issue); return }
    workspace.project_id = project_info.id
    shared := os.get_env("COMPUTER_ENGINE_DIR",context.allocator)
    if shared == "" {
        shared="engine"
        when ODIN_OS==.Darwin {
            if strings.has_suffix(exe,"/Contents/MacOS") {shared=fmt.tprintf("%s/../Resources/World/engine",exe)}
        }
    }
    assets,err:=author.open_project(root,author.game_profile().package_limits.sheets.side,shared)
    if err!="" { fmt.eprintln(err); return }
    workspace.assets=assets
    s.document=document_service
}

close_workspace :: proc() {
    if workspace.root=="" { return }
    if workspace.editor!=nil { author.close(workspace.editor); free(workspace.editor) }
    mem.dynamic_arena_destroy(&workspace.scratch)
    delete(workspace.transfer)
    delete(workspace.current)
    release_picture(&workspace,context.allocator)
    delete(workspace.pinned)
    delete(workspace.folder)
    delete(workspace.name)
    for _,receipt in workspace.receipts { delete(receipt.preview) }
    delete(workspace.receipts)
    workspace={}
}

resize_preview :: proc(handle:rawptr,n:int)->[]byte {
    dst:=cast(^[]byte)handle
    if n<=len(dst^) { dst^=dst^[:n]; return dst^ }
    heap:=runtime.default_context().allocator
    next:=make([]byte,n,heap)
    copy(next,dst^)
    delete(dst^,heap)
    dst^=next
    return dst^
}

compile_preview :: proc(editor:^author.Editor,folder:string,source:[]byte)->([]byte,bool) {
    input:=compiler.from_project(&workspace.assets)
    profile:=author.game_profile()
    input.id,input.limits,input.live=workspace.project_id,profile.room,true
    picture:[]byte
    issue:=author.preview(editor,source,{workspace.root,folder},profile.settings,&input,{&picture,resize_preview})
    if issue!="" {
        fmt.eprintln("World preview",issue)
        delete(picture,runtime.default_context().allocator)
        return nil,false
    }
    return picture,true
}

replace_file :: proc(path:string,previous,content:[]byte)->bool {
    temp:=fmt.tprintf("%s.%d.tmp",path,time.time_to_unix_nano(time.now()))
    if os.write_entire_file(temp,content)!=nil { return false }
    defer os.remove(temp)
    if os.exists(path) {
        data,err:=os.read_entire_file(path,context.allocator)
        if err!=nil || string(data)!=string(previous) { return false }
    } else if previous!=nil { return false }
    return os.rename(temp,path)==nil
}

document_service :: proc(s:^w.Session,op:u32,req,out:[]byte)->i32 {
    context=runtime.default_context()
    heap:=context.allocator
    arena:mem.Dynamic_Arena
    mem.dynamic_arena_init(&arena)
    defer mem.dynamic_arena_destroy(&arena)
    context.allocator=mem.dynamic_arena_allocator(&arena)
    context.temp_allocator=context.allocator
    if len(out)<4 { return -1 }
    ws:=&workspace
    ack:=len(req)
    switch op {
    case 9:
        // A joined client and its authority have a single document lease.
        if (ws.viewer!=nil || ws.pinned!=nil) && ws.name!="" && ws.name!=string(req) { return -1 }
        if len(req)==0 || len(req)>31 { return -1 }
        for c in req {
            if !(c>='a' && c<='z'||c>='A' && c<='Z'||c>='0' && c<='9'||c=='_'||c=='-') { return -1 }
        }
        // A cooked room preview is read-only. Never replace an open editor document.
        if s.patch!=nil && fmt.tprintf("assets/%s.fbr",string(req)) in s.patch.media { return -3 }
        folder:=fmt.aprintf("%s/data/maps/%s",ws.root,string(req),allocator=heap)
        data,err:=os.read_entire_file(fmt.tprintf("%s/map.fmap",folder),heap)
        if err!=nil { delete(folder,heap); return -3 }
        if ws.viewer!=nil && ws.name=="" {
            remote,ok:=game.fetch_base(ws.viewer,data,heap)
            if !ok { delete(folder,heap); delete(data,heap); return -1 }
            data=remote
        }
        next:=new(author.Editor,heap)
        next.history.storage=heap
        picture,ok:=compile_preview(next,folder,data)
        if !ok { author.close(next); free(next,heap); delete(folder,heap); delete(data,heap); return -1 }
        if ws.editor!=nil { author.close(ws.editor); free(ws.editor,heap) }
        delete(ws.folder,heap)
        delete(ws.name,heap)
        delete(ws.current,heap)
        release_picture(ws,heap)
        ws.folder,ws.name,ws.current,ws.picture,ws.editor=folder,strings.clone(string(req),heap),data,picture,next
        ws.operation=0
        s.files["mnt/source"]=data
        s.files["mnt/document"]=data
        s.files["mnt/preview"]=picture
    case 10:
        if len(req)<=69 || len(req)>1024 || ws.name=="" || strings.trim_right(string(req[:32]),"\x00")!=ws.name { return -1 }
        ack=game.send_note(ws.viewer,req) if ws.viewer!=nil else append_note(req)
        if ack==0 { return -1 }
    case 6,7:
        if len(req)<=8 || ws.folder=="" { return -1 }
        at,_:=le.get_u32(req,.Little)
        total,_:=le.get_u32(req[4:],.Little)
        if at==0 {
            clear(&ws.transfer)
            ws.transfer.allocator=heap
            ws.operation,ws.total=op,int(total)
        }
        ack=int(at)+len(req)-8
        if ws.operation!=op || ws.total!=int(total) || len(ws.transfer)!=int(at) || ack>ws.total { return -1 }
        append(&ws.transfer,..req[8:])
        if ack==ws.total {
            ws.operation=0
            if op==7 {
                picture,ok:=compile_preview(ws.editor,ws.folder,ws.transfer[:])
                if !ok { return -1 }
                release_picture(ws,heap)
                // On a server the journal owns each immutable result. Native
                // clients still compile locally and release their old picture.
                if ws.pinned!=nil {
                    tick:=u64(s.tick)+1
                    receipt:=ws.receipts[tick]
                    delete(receipt.preview,heap)
                    receipt.preview=picture
                    ws.receipts[tick]=receipt
                    ws.picture_borrowed=true
                }
                ws.picture=picture
                s.files["mnt/preview"]=picture
            } else {
                _,err:=kv.parse(string(ws.transfer[:]))
                tick:=u64(s.tick)+1
                digest:=a.digest(ws.transfer[:])
                if ws.viewer==nil {
                    saved:=err.line==0 && replace_file(fmt.tprintf("%s/map.fmap",ws.folder),ws.current,ws.transfer[:])
                    receipt:=ws.receipts[tick]
                    receipt.saved,receipt.digest=saved,digest
                    ws.receipts[tick]=receipt
                    if !saved { return -1 }
                } else if !game.confirm_save(ws.viewer,tick,digest) { return -1 }
                delete(ws.current,heap)
                ws.current=make([]byte,ack,heap)
                copy(ws.current,ws.transfer[:])
                s.files["mnt/document"]=ws.current
                s.files["mnt/source"]=ws.current
            }
        }
    case: return -1
    }
    le.put_u32(out,.Little,u32(ack))
    return 4
}

seat_note :: proc(seat:u32,req:[]byte)->int {
    if len(req)<=69 || len(req)>1024 || strings.trim_right(string(req[:32]),"\x00")!=workspace.name { return 0 }
    arena:mem.Dynamic_Arena
    mem.dynamic_arena_init(&arena)
    defer mem.dynamic_arena_destroy(&arena)
    context.allocator=mem.dynamic_arena_allocator(&arena)
    context.temp_allocator=context.allocator
    return append_note(req,fmt.tprintf("seat-%d",seat))
}

append_note :: proc(req:[]byte,author_name:="" )->int {
    path:=fmt.tprintf("%s/notes.kv3",workspace.folder)
    previous:[]byte
    src:="// fbag format:notes version:1\n{ notes = [\n] }\n"
    if os.exists(path) {
        data,err:=os.read_entire_file(path,context.allocator)
        if err!=nil { return 0 }
        previous,src=data,string(data)
    }
    doc,issue:=kv.parse(src)
    if issue.line!=0 { return 0 }
    a:=kv.get(doc,0,"notes")
    if a<0 || doc[a].kind!=.Array { return 0 }
    id:=1
    for i:=a+1;i<doc[a].next;i=doc[i].next {
        n,ok:=kv.as_number(doc,kv.get(doc,i,"id"))
        if !ok { return 0 }
        id=max(id,int(n)+1)
    }
    at:=doc[a].span.end-1
    if at<0 || src[at]!=']' || req[68]>3 { return 0 }
    tags:=[4]string{"art","geo","bug","idea"}
    v:[8]f32
    for &x,i in v {
        bits,_:=le.get_u32(req[32+i*4:],.Little)
        x=transmute(f32)bits
    }
    stamp,_:=time.time_to_rfc3339(time.now())
    text,name:=strings.builder_make(),strings.builder_make()
    kv.escaped(&text,string(req[69:]))
    kv.escaped(&name,author_name if author_name!="" else os.get_env("USER",context.allocator))
    raw:=fmt.tprintf(`%s
    %s id = %d status = "open" tag = "%s" text = %s
      pos = vec3(%.6f, %.6f, %.6f) cam_pos = vec3(%.6f, %.6f, %.6f)
      cam_yaw = %.6f cam_pitch = %.6f target_id = 0 author = %s created_at = "%s" }
%s`,src[:at],"{",id,tags[req[68]],strings.to_string(text),v[0],v[1],v[2],v[3],v[4],v[5],v[6],v[7],strings.to_string(name),stamp,src[at:])
    _,err:=kv.parse(raw)
    if err.line!=0 || !replace_file(path,previous,transmute([]byte)raw) { return 0 }
    return id
}
