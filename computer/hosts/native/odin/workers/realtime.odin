package workers

import "base:intrinsics"
import "core:os"
import "core:strconv"
import "core:sync"
import "core:thread"
import "core:time"

// One submitter. Reserve private lanes for audio so the callback can't
// queue behind board work or take the general pool's allocator lock.
Realtime :: struct {slots:[]Mailbox, pinned:bool, trace_join:^i64}
Mailbox :: struct #align(64) {
    thread:^thread.Thread,
    status:sync.Futex,
    work:proc(rawptr,int,int),
    data:rawptr,
    index,count,width:int,
}
IDLE :: 0
READY :: 1
BUSY :: 2
QUIT :: 3

run_slice :: proc(m:^Mailbox,lane:int) {
    for i:=m.index;i<m.count;i+=m.width {m.work(m.data,i,lane)}
}

realtime_worker :: proc(t:^thread.Thread) {
    m:=cast(^Mailbox)t.data
    for {
        status:=intrinsics.atomic_load(&m.status)
        if status==QUIT {return}
        if status==IDLE {sync.futex_wait(&m.status,IDLE); continue}
        if _,ok:=intrinsics.atomic_compare_exchange_strong(&m.status,READY,BUSY);ok {
            run_slice(m,m.index)
            intrinsics.atomic_store(&m.status,sync.Futex(IDLE))
            sync.futex_signal(&m.status)
        }
    }
}

audio_width :: proc()->(int,bool) {
    available:=max(1,os.get_processor_core_count())
    buf:[32]u8
    if value,ok:=strconv.parse_int(os.get_env(buf[:],"COMPUTER_AUDIO_LANES"));ok && value>0 {return min(available,value),true}
    return available,false
}

prepare_realtime :: proc(data:rawptr)->int {
    pool:=cast(^Realtime)data
    if pool.slots==nil {
        width,pinned:=audio_width()
        pool.pinned=pinned
        pool.slots=make([]Mailbox,width-1)
        for &m,i in pool.slots {
            m.index=i+1
            m.thread=thread.create(realtime_worker,.High,"Stitch DSP")
            m.thread.data=&m
            thread.start(m.thread)
        }
    }
    return len(pool.slots)+1
}

stop_realtime :: proc(pool:^Realtime) {
    for &m in pool.slots {
        intrinsics.atomic_store(&m.status,sync.Futex(QUIT))
        sync.futex_signal(&m.status)
        thread.destroy(m.thread)
    }
    delete(pool.slots)
    pool.slots=nil
}

// The caller takes lane zero and may reclaim any job that hasn't begun.
// Only a helper already processing a private store must finish before mixdown.
run_realtime :: proc(raw:rawptr,count,desired:int,data:rawptr,work:proc(rawptr,int,int))->int {
    pool:=cast(^Realtime)raw
    width:=count if pool.pinned else desired
    slots:=pool.slots[:width-1]
    for &m in slots {
        m.work,m.data,m.count,m.width=work,data,count,width
        intrinsics.atomic_store(&m.status,sync.Futex(READY))
        sync.futex_signal(&m.status)
    }
    for i:=0;i<count;i+=width {work(data,i,0)}
    for &m in slots {
        if _,ok:=intrinsics.atomic_compare_exchange_strong(&m.status,READY,IDLE);ok {
            run_slice(&m,0)
        }
    }
    joined:time.Tick
    if pool.trace_join!=nil {joined=time.tick_now()}
    for &m in slots {
        for intrinsics.atomic_load(&m.status)==BUSY {sync.futex_wait(&m.status,BUSY)}
    }
    if pool.trace_join!=nil {pool.trace_join^+=i64(time.tick_since(joined))}
    return width
}
