// Standalone compositor profile. No local native cartridge shortcut.
package main
import _ "../../../../hosts/native/odin/services"
import "core:os"
import "core:fmt"
import "core:strings"
import "core:time"
import "core:encoding/hex"
import le "core:encoding/endian"
import a "../../../../core/assets"
import w "../../../../core/wasm"
import wt "../../../../core/wasm/wasmtime"

load :: proc(name:string) -> []byte {
    data,err:=os.read_entire_file(fmt.tprintf("%s/%s",os.args[1],name),context.allocator)
    assert(err==nil,name)
    return data
}

main :: proc() {
    assert(len(os.args)==4)
    child:=os.args[2]=="--child"
    cart:=load(os.args[3] if child else "stitch.wasm")
    library:=load("system.fgs1")
    validator:=load("host_validator.wasm")
    entries,reason:=a.mount(library)
    assert(reason=="",reason)
    s:=new(w.Session)
    defer w.close(s)
    for e in entries {
        s.files[e.path]=e.data
        if strings.has_prefix(e.path,"lib/font/") {
            s.files[fmt.aprintf("mnt/%s",e.path[4:])]=e.data
        }
        if e.path=="lib/theme/graphite.fgs1" {s.files["mnt/theme/active.fgs1"]=e.data}
    }
    offer:=w.Offer{width=960,height=600,pages=4096,asset_kib=65536,features=0x3fffff,authority=8}
    pane:=os.args[2]=="--pane"
    desktop:w.Desktop
    parent:^w.Desktop
    if pane {
        desktop.catalog_count=1
        parent=&desktop
        offer.authority=28
        s.files["sys/inputs"]=transmute([]byte)string("orbit\t\n")
    }
    if why:=w.boot(s,{},offer,nil,validator,cart,a.digest(cart),nil,parent);why!="" {
        fmt.eprintln("boot",why)
        os.exit(1)
    }
    when w.LINK_VALIDATOR {
        assert(len(s.native.reservation)>0 && s.validator.vm==nil, "expected native validation for Wasm")
    }
    fmt.eprintln("admitted",s.dt,s.ram,s.authority,s.tx.size)
    if child {
        run_child(s)
        return
    }
    if pane {
        run_pane(s)
        return
    }
    walk,err:=os.read_entire_file(os.args[2],context.allocator)
    assert(err==nil && len(walk)%36==0)
    traces:[dynamic]byte
    for i in 0..<len(walk)/36 {
        record:=walk[36*i:][:36]
        words:[9]u32
        for &v,j in words {v=le.unchecked_get_u32le(record[4*j:])}
        p:=transmute([9]f32)words
        ev:[1]w.Event
        switch words[0] {
        case 0:
        case 1: ev[0]=w.Key{words[1],words[2],words[3]}
        case 3: ev[0]=w.Pointer{{p[1],p[2]},{p[3],p[4]},{p[5],p[6]},words[7],words[8]}
        case 5: ev[0]=w.Viewport{words[1],words[2],words[3]}
        case: panic("unknown event")
        }
        start:=time.tick_now()
        tx,why:=w.step(s,w.Input{events=ev[:] if words[0]!=0 else nil},2_000_000_000)
        elapsed:=time.tick_since(start)
        assert(why=="",why)
        rx:=w.arena(s)[s.input:][:s.rx_bytes]
        r,t:=a.digest(rx),a.digest(tx)
        fmt.printf("%d %d %d %s %s\n",i,i64(elapsed),len(tx),hex.encode(r[:],context.temp_allocator),hex.encode(t[:],context.temp_allocator))
        if i<16 {
            header:[4]byte
            le.put_u32(header[:],.Little,u32(len(tx)))
            append(&traces,..header[:])
            append(&traces,..tx)
        }
        free_all(context.temp_allocator)
    }
    assert(os.write_entire_file(os.args[3],traces[:])==nil)
}

// The same private pipe used by the Dis experiment. Reuse the delegated
// executor's sequence checks and per-tick budget, with no parent grants.
run_child :: proc(s: ^w.Session) {
    measured:u32
    elapsed:time.Duration
    when w.TICK_PROFILE {
        defer if measured>0 {
            fmt.eprintln("child_ns",measured,i64(elapsed),i64(w.validate_elapsed))
        }
    }
    rx:=make([]byte,s.rx.size)
    defer delete(rx)
    for {
        prefix:[4]byte
        n,err:=os.read_full(os.stdin,prefix[:])
        if n==0 && err==.EOF {return}
        assert(n==4 && err==nil)
        size:=int(le.unchecked_get_u32le(prefix[:]))
        assert(size>=80 && size<=len(rx))
        n,err=os.read_full(os.stdin,rx[:size])
        assert(n==size && err==nil)
        // The desktop starts the child on frame 2. Frame 11 starts sampling.
        when w.TICK_PROFILE {
            if s.tick==9 { w.validate_elapsed=0 }
            start:=time.tick_now()
        }
        tx,why:=w.execute_rx(s,rx[:size],2_000_000_000)
        when w.TICK_PROFILE {
            if s.tick>9 { elapsed+=time.tick_since(start); measured+=1 }
        }
        assert(why=="",why)
        tx=wt.bytes(&s.guest)[s.tx.at:][:len(tx)]
        le.put_u32(prefix[:],.Little,u32(len(tx)))
        write_frame(prefix[:],tx)
        free_all(context.temp_allocator)
    }
}

write_frame :: proc(header,tx: []byte) {
    pieces:=[2][]byte{header,tx}
    for data in pieces {
        for rest:=data;len(rest)>0; {
            wrote,fault:=os.write(os.stdout,rest)
            assert(wrote>0 && fault==nil)
            rest=rest[wrote:]
        }
    }
}

// The driver supplies the same single-event records as walk.bin. The app
// becomes live only after the supervisor accepts a launch from Stitch.
run_pane :: proc(s: ^w.Session) {
    for {
        record:[36]byte
        n,err:=os.read_full(os.stdin,record[:])
        if n==0 && err==.EOF {return}
        assert(n==len(record) && err==nil)
        words:[9]u32
        for &v,j in words {v=le.unchecked_get_u32le(record[4*j:])}
        p:=transmute([9]f32)words
        ev:[1]w.Event
        switch words[0] {
        case 0:
        case 1: ev[0]=w.Key{words[1],words[2],words[3]}
        case 3: ev[0]=w.Pointer{{p[1],p[2]},{p[3],p[4]},{p[5],p[6]},words[7],words[8]}
        case 5: ev[0]=w.Viewport{words[1],words[2],words[3]}
        case 7: ev[0]=w.Surface{0,2,65537,1,words[1],words[2],0,0}
        case 8: ev[0]=w.Application{0,1,3,960,540,4,"Orbit","orbit"}
        case: panic("unknown pane event")
        }
        start:=time.tick_now()
        tx,why:=w.step(s,w.Input{events=ev[:] if words[0]!=0 else nil},2_000_000_000)
        assert(why=="",why)
        tx=wt.bytes(&s.guest)[s.tx.at:][:len(tx)]
        header:[12]byte
        le.put_u32(header[:],.Little,u32(len(tx)))
        le.put_u64(header[4:],.Little,u64(time.tick_since(start)))
        write_frame(header[:],tx)
        free_all(context.temp_allocator)
    }
}
