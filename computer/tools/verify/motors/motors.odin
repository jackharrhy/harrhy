package motors

import "core:testing"
import m "computer:controller"

source :: #load("../race/program/drive.lua",string)

@(test)
fleet :: proc(t:^testing.T) {
    for order in 0..<2 {
        cars:=make([]m.Drive,1000)
        defer delete(cars)
        heaps:=make([]m.Storage,1000)
        defer delete(heaps)
        for &d,i in cars {testing.expect(t,m.open(&d,&heaps[i],u32(i+1),900,source))}
        counts:=[5]int{1000,0,1,10,1000}
        for count,tick in counts {
            wakes:=0
            for k in 0..<1000 {
                i:=k if order==0 else 999-k
                d:=&cars[i]
                if tick==2 && i==419 {
                    testing.expect(t,m.write(d,m.handle(d),.Hold,false))
                    testing.expect(t,m.write(d,m.handle(d),.Attack,false))
                }
                if tick==3 && i<10 {testing.expect(t,m.write(d,m.handle(d),.Caution,false))}
                if tick==4 {testing.expect(t,m.write(d,m.handle(d),.Race,true))}
                before:=d.wakes
                m.wake(d)
                wakes+=int(d.wakes-before)
                speed:=i32(0 if tick==4 else 225 if tick==3 && i<10 else 900 if tick>=2 && i==419 else 600)
                testing.expect(t,d.speed==speed && !d.fault)
            }
            testing.expect(t,wakes==count)
        }
    }
}

@(test)
private_state :: proc(t:^testing.T) {
    heaps:[2]m.Storage
    cars:[2]m.Drive
    for &d,i in cars {
        testing.expect(t,m.open(&d,&heaps[i],u32(i+420),300,"local n=0 return function() n=n+1 return n end"))
        m.wake(&d)
    }
    a,b:=&cars[0],&cars[1]
    h:=m.handle(a)
    testing.expect(t,!m.write(b,h,.Attack,false))
    wrong:=h
    wrong.socket=.Volume
    testing.expect(t,!m.write(a,wrong,.Race,false))
    testing.expect(t,m.write(a,h,.Race,false))
    m.wake(a)
    testing.expect(t,a.speed==2 && b.speed==1)
    m.revoke(a)
    testing.expect(t,a.speed==0 && !m.write(a,h,.Attack,false))
    testing.expect(t,m.open(a,&heaps[0],420,300,"return function() return 1/0 end"))
    testing.expect(t,!m.write(a,h,.Race,false))
    m.wake(a)
    testing.expect(t,a.fault && a.speed==0)
    testing.expect(t,m.write(b,m.handle(b),.Race,false))
    m.wake(b)
    testing.expect(t,b.speed==2 && !b.fault)
}

@(test)
fuel_exhaustion :: proc(t:^testing.T) {
    heap:m.Storage
    a:m.Drive
    testing.expect(t,m.open(&a,&heap,420,100,"return function() while true do end end"))
    m.wake(&a)
    testing.expect(t,a.fault && a.speed==0)
}

@(test)
signals :: proc(t:^testing.T) {
    heap:m.Storage
    d:m.Drive
    testing.expect(t,m.open(&d,&heap,1,900,source))
    h:=m.handle(&d)
    for red in ([3]bool{false,true,false}) {
        testing.expect(t,m.write(&d,h,.Race,red))
        m.wake(&d)
        testing.expect(t,d.speed==(0 if red else 600))
    }
    for _ in 0..<10000 {
        testing.expect(t,m.write(&d,h,.Caution,false))
        m.wake(&d)
        testing.expect(t,d.speed==225 && !d.fault)
    }
}
