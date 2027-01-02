package main

import le "core:encoding/endian"
import "core:fmt"
import "core:os"
import "core:time"

measure :: proc() {
    workload:[dynamic][]byte
    defer {
        for entry in workload {delete(entry)}
        delete(workload)
    }
    for {
        header:[4]byte
        n,err:=os.read_full(os.stdin,header[:])
        if n==0 && err==.EOF {break}
        if n!=4 || err!=nil {return}
        size:=le.unchecked_get_u32le(header[:])
        if size==0 || size>4109 {return}
        frame:=make([]byte,size)
        if got,issue:=os.read_full(os.stdin,frame);got!=len(frame) || issue!=nil {delete(frame);return}
        append(&workload,frame)
    }
    out:[4096]byte
    for _ in 0..<36 {
        s:Service
        init(&s,true)
        defer destroy(&s)
        sum:i64
        start:=time.tick_now()
        for body in workload {
            n,status:=request(&s,body[0],body[1:],out[:])
            if status!=.Ok {n=0}
            sum+=i64(n)-i64(status)
            if n>0 {sum+=i64(out[n-1])}
        }
        elapsed:=time.tick_since(start)
        fmt.println(i64(elapsed),sum)
    }
}
