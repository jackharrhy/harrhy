package tests

import "core:testing"
import a "computer:audio"
import "computer:canvas"

@(test)
studio_cards :: proc(t:^testing.T) {
    original:=a.initial()
    original.song.patterns[0][0][0]=60
    original.instrument.shape[0]=2
    original.gain=51
    bank:=struct {live:a.Performance}{a.initial()}
    bank.live.song.bpm=123
    bank.live.instrument.shape[0]=3
    bank.live.gain=11
    r:a.Receiver
    hand:a.Hand
    for i in 0..<3 {
        buf:a.Card_Buffer
        file:=a.encode(&buf,{i,original})
        _,short:=a.decode(file[:len(file)-1])
        c,ok:=a.decode(file)
        testing.expect(t,ok && !short && c.kind==i)
        a.load_card(&bank.live,c)
        if i==0 { testing.expect(t,bank.live.song==original.song && bank.live.instrument!=original.instrument) }
        if i==1 { testing.expect(t,bank.live.instrument==original.instrument && bank.live.gain==11) }
        if i==2 { testing.expect(t,bank.live==original) }
        hand={}
        for j in 0..<a.PARTS {
            msg:=a.carry_message(c,j)
            testing.expect(t,a.receive(&r,msg[:],&hand) && hand.occupied==(j==a.PARTS-1))
        }
        testing.expect(t,hand.card==c && !r.playing)
    }
    testing.expect(t,!a.toggle(&bank.live.instrument,0,4))
    testing.expect(t,!a.toggle(&bank.live.instrument,8,4))
    testing.expect(t,a.toggle(&bank.live.instrument,0,0) && bank.live.instrument.source[0]==0)
}

@(test)
studio_signal :: proc(t:^testing.T) {
    p:=a.initial()
    p.song.patterns[0][0][0]=60
    r:a.Receiver
    for i in 0..<a.PARTS {
        data:=a.message(p,i,true,true)
        testing.expect(t,len(data)<=64 && a.receive(&r,data[:]))
        testing.expect(t,r.playing==(i==a.PARTS-1))
    }
    testing.expect(t,r.live==p)
    samples,split:[800][2]f32le
    player:a.Player
    a.render(&r.player,&r.live,samples[:])
    a.render(&player,&p,split[:97])
    a.render(&player,&p,split[97:])
    testing.expect(t,samples==split && player.peak[6]>0 && player.peak[7]>0)
    p.instrument.bus[2]=0
    for i in 0..<a.PARTS {
        data:=a.message(p,i,true,false)
        a.receive(&r,data[:])
    }
    a.render(&r.player,&r.live,samples[:])
    for sample in samples { testing.expect(t,sample[0]==0) }
    p.song.order[0]=255
    for i in 0..<a.PARTS {
        data:=a.message(p,i,true,true)
        a.receive(&r,data[:])
    }
    testing.expect(t,r.live.song.order[0]==0)
}

@(test)
shared_panel_fields :: proc(t:^testing.T) {
    c:=canvas.Change{1,canvas.PANEL,3,4,1,0x646464}
    testing.expect(t,canvas.valid(c))
    for bad in ([4]u32le{101,101<<8,101<<16,1<<24}) {
        c.y=bad
        testing.expect(t,!canvas.valid(c))
    }
    c.x,c.y=2,0
    testing.expect(t,!canvas.valid(c))
    c.x,c.property=0,0
    testing.expect(t,!canvas.valid(c))
}
