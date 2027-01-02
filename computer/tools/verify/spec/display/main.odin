// The display consumes length-prefixed commands. No guest executes here.
package main
import _ "../../../../hosts/native/odin/services"
import "core:os"
import "core:fmt"
import "core:mem"
import sdl "vendor:sdl3"
import platform "../../../../hosts/native/odin/platform"

import le "core:encoding/endian"
import a "../../../../core/assets"
import nv "../../../../core/validator"
import w "../../../../core/wasm"
import g "../../../../hosts/native/odin/graphics"
import p "../../../../hosts/native/odin/presenter"
import "../../../../shared/session"

events :: proc(win:^platform.Window,previous:^platform.Viewport) -> bool {
    storage:[96*36]byte
    packet:=storage[:0]
    current:=platform.viewport(win)
    if current!=previous^ && current.dpr!=0 {
        previous^=current
        view:=[9]u32{5,current.pixels.x*100/current.dpr,current.pixels.y*100/current.dpr,current.dpr,0,0,0,0,0}
        packet=storage[:36]
        copy(packet,mem.slice_to_bytes(view[:]))
    }
    for len(packet)<36*96 {
        ev:=platform.next(win)
        item:[9]u32
        #partial switch ev.kind {
        case .Quit:return false
        case .Frame,.Yield,.Idle:break
        case .Key:item={1,ev.code,ev.state,ev.mods,0,0,0,0,0}
        case .Pointer,.Blur:
            coords:=[6]f32{ev.pos.x,ev.pos.y,ev.delta.x,ev.delta.y,ev.wheel.x,ev.wheel.y}
            item[0],item[7],item[8]=3,ev.code,ev.state
            words:=transmute([6]u32)coords
            copy(item[1:],words[:])
        case:continue
        }
        if item[0]==0 {break}
        copy(storage[len(packet):],mem.slice_to_bytes(item[:]))
        packet=storage[:len(packet)+36]
    }
    header:=[1]u32{u32(len(packet))}
    if _,err:=os.write(os.stdout,mem.slice_to_bytes(header[:]));err!=nil {return false}
    if len(packet)>0 {if _,err:=os.write(os.stdout,packet[:]);err!=nil {return false}}
    return true
}

main :: proc() {
    assert(len(os.args)==3)
    cart,err:=os.read_entire_file(os.args[1],context.allocator)
    assert(err==nil)
    m,why:=a.scan(cart,.Compile)
    assert(why=="" && m.bom_end-m.bom_at==144,why)
    paired:=os.get_env_alloc("CJ_PANE",context.allocator)=="1"
    s:=validator(cart[m.bom_at:m.bom_end],m.initial,m.maximum,paired)
    defer nv.close(&s.native)
    child:^w.Session
    if paired {child=validator(cart[m.bom_at:m.bom_end],m.initial,m.maximum,false)}
    defer if child!=nil {nv.close(&child.native)}
    content:g.Recording
    defer g.release(&content)
    pane:g.Submission
    live:=false
    child_bytes:=make([]byte,(1<<20) if paired else 0)
    msg:[1024]byte
    win:^platform.Window
    view:platform.Viewport
    if os.args[2]=="--window" {
        win=platform.open(960,600,true,true,{})
        assert(win!=nil)
    }
    defer if win!=nil {platform.close(win)}
    host:=p.create(win,msg[:])
    assert(host!=nil,string(msg[:]))
    defer p.destroy(host)
    if paired {
        adapter:p.Adapter
        p.describe(host,&adapter)
        fmt.eprintln("adapter",adapter.backend,adapter.kind,adapter.name)
    }
    if win!=nil {assert(platform.show(win))}
    recording:g.Recording
    defer g.release(&recording)
    data:=make([]byte,int(s.tx.size))
    size:=[2]u32{960,600}
    smoke:=os.get_env_alloc("CJ_WINDOW_CAPTURE",context.allocator)
    for {
        if win!=nil && smoke!="" && paired {
            switch s.tick {
            case 12,13:
                click:sdl.Event
                click.type=.MOUSE_BUTTON_DOWN if s.tick==12 else .MOUSE_BUTTON_UP
                click.button.button=1
                click.button.down=s.tick==12
                width,height:i32
                assert(sdl.GetWindowSize(win.native,&width,&height))
                click.button.x=0.80*f32(width)
                click.button.y=0.68*f32(height)
                assert(sdl.PushEvent(&click))
            case 40:host.capture_next=true
            }
        } else if win!=nil && smoke!="" {
            switch s.tick {
            case 4,5,21,22:
                click:sdl.Event
                click.type=.MOUSE_BUTTON_DOWN if s.tick==4 || s.tick==21 else .MOUSE_BUTTON_UP
                click.button.button=1
                click.button.down=s.tick==4 || s.tick==21
                click.button.x=(831 if s.tick>=21 else 759)/platform.window_scale(win)
                click.button.y=15/platform.window_scale(win)
                assert(sdl.PushEvent(&click))
            case 9:platform.resize(win,1056,656)
            case 14,15:
                key:sdl.Event
                key.type=.KEY_DOWN if s.tick==14 else .KEY_UP
                key.key.scancode=sdl.Scancode(43)
                key.key.down=s.tick==14
                assert(sdl.PushEvent(&key))
            case 40:host.capture_next=true
            }
        }
        if win!=nil && !events(win,&view) {return}
        header:[4]byte
        n,issue:=os.read_full(os.stdin,header[:])
        if n==0 && issue==.EOF {break}
        assert(n==4 && issue==nil)
        count:=le.unchecked_get_u32le(header[:])
        assert(count<=s.tx.size)
        tx:=data[:count]
        if count>0 {got,fault:=os.read_full(os.stdin,tx);assert(got==len(tx) && fault==nil)}
        if paired {
            got,fault:=os.read_full(os.stdin,header[:])
            if got!=4 || fault!=nil {os.exit(2)}
            length:=le.unchecked_get_u32le(header[:])
            if int(length)>len(child_bytes) {os.exit(2)}
            if length!=0 {
                packet:=child_bytes[:length]
                read,err_read:=os.read_full(os.stdin,packet)
                if read!=int(length) || err_read!=nil {os.exit(2)}
                // This binding admits one inline vector drawing, no parent operations.
                assert(length>=32 && le.unchecked_get_u32le(packet)==14 &&
                       le.unchecked_get_u32le(packet[8:])==0 && le.unchecked_get_u32le(packet[12:])==1)
                body:=le.unchecked_get_u32le(packet[4:])
                assert(body<=length-8 && (body+23)&~u32(15)==length)
                bytes,issue_child:=w.accept_tx(child,child.tick,packet)
                assert(issue_child=="",issue_child)
                g.release(&content)
                pane={}
                result:=g.committed(&content,w.arena(child),child.stage,child.directory,child.authority,u32(len(bytes)),child.commands,false,nil,child.tick-1,&pane)
                assert(result=="",result)
                if !live {
                    assert(w.call(s,&s.validator,"set_import_surface",0,65537,1,960,540,1)==1)
                    live=true
                }
            }
        }
        staged,reason:=w.accept_tx(s,s.tick,tx)
        assert(reason=="",reason)
        if count==0 {
            if paired && win==nil {acknowledge(s.tick)}
            continue
        }
        g.release(&recording)
        sub:g.Submission
        failure:=g.committed(&recording,w.arena(s),s.stage,s.directory,s.authority,u32(len(staged)),s.commands,paired,nil,s.tick-1,&sub)
        assert(failure=="",failure)
        slots:=[2]p.Input{{},{recording=&sub,compositor=true,present=true,running=true,dirty=true}}
        frame:=p.Frame{slots=slots[1:],pixels=size,dpr=100,dirty=session.ROOT,ready=true}
        if live {
            slots[0]={recording=&pane,present=true,running=true,dirty=true,key={65537,1},size={960,540}}
            frame.slots=slots[:]
            frame.dirty|=session.CHILD
        }
        p.poll(host,1)
        if win!=nil {
            switch p.acquire(host,view,session.ROOT,true) {
            case .Ready:
            case .Retry:continue
            case .Failed:panic("drawable")
            }
        }
        if win!=nil {frame.pixels=view.pixels;frame.dpr=view.dpr}
        if !p.present(host,&frame,msg[:]) {fmt.eprintln("display failed",s.tick,string(msg[:host.used]));os.exit(1)}
        if paired && win==nil {acknowledge(s.tick)}
        if win!=nil && smoke!="" && s.tick==41 {
            fmt.eprintln("window",frame.pixels,frame.dpr)
            pixels:=make([]byte,int(frame.pixels.x*frame.pixels.y*4))
            assert(p.fb_gpu_pixels(host,pixels))
            assert(os.write_entire_file(smoke,pixels)==nil)
            return
        }
        free_all(context.temp_allocator)
    }
    if win!=nil {return}
    pixels:=make([]byte,int(size.x*size.y*4))
    assert(p.fb_gpu_pixels(host,pixels))
    assert(os.write_entire_file(os.args[2],pixels)==nil)
    fmt.eprintln("presented",s.tick)
}

validator :: proc(manifest:[]byte,initial,maximum:u32,parent:bool) -> ^w.Session {
    s:=new(w.Session)
    assert(nv.open(&s.native))

    v:=&s.validator
    assert(w.call(s,v,"memory_limits",4096,65536)==1)
    if parent {
        assert(w.call(s,v,"set_stage_b_parent",1)==1)
        assert(w.call(s,v,"set_catalog_count",1)==1)
    }
    assert(w.stage_write(s,w.call(s,v,"staging_ptr"),manifest))
    assert(w.call(s,v,"bom_validate_and_provision",144,initial,maximum,0x3fffff,1,960,600,28 if parent else 8)==0)
    s.stage=w.call(s,v,"staging_ptr")
    s.stage_cap=w.call(s,v,"staging_cap")
    s.directory=w.call(s,v,"tx_scene_ptr")
    s.tx.size=w.call(s,v,"prov_tx_bytes")
    s.authority=w.call(s,v,"prov_authority")
    return s
}

// Acknowledges submission to Dawn, without stalling the GPU for readback.
acknowledge :: proc(tick:u32) {
    header:[4]byte
    le.put_u32(header[:],.Little,tick)
    n,err:=os.write(os.stdout,header[:])
    assert(n==4 && err==nil)
}
