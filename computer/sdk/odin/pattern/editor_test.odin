#+build !freestanding

package pattern

import "core:testing"

@(test)
views_address_one_cell :: proc(t:^testing.T) {
    buf:[MAX_BYTES]byte
    q:Score
    order:=[3]byte{1,0,1}
    testing.expect(t,init(&q,buf[:],"",120,16,11,4,order[:],16))
    testing.expect(t,len(macro(&q,3))==16 && q.lanes==11 && q.speed==1 && q.divisor==15)
    for view in View {
        l:=Layout{{29,31},{45,23},16,4,view}
        for x in 0..<16 {
            for y in 0..<4 {
                r,c,_,_,ok:=pick(l,position(l,x,y)+Point{1,1})
                testing.expect(t,ok && r==x && c==y)
            }
        }
        _,_,_,_,outside:=pick(l,{28,31})
        testing.expect(t,!outside)
    }
    a:=cell(&q,3,0,5)
    advance(a,.Pitch,4,2,4)
    testing.expect(t,a==cell(&q,3,2,5) && a.note==108 && a.instrument==2)
    testing.expect(t,cell(&q,3,1,5).note==EMPTY)
    advance(a,.Level,4,2,4)
    testing.expect(t,a.volume==13)
    transport:Transport
    pos,changed:=seek(&transport,&q,37)
    voice:Voice
    pitch,level,hit:=interpret(&q,&voice,3,pos)
    testing.expect(t,changed && pos.reset && pitch==108 && level==13 && hit)
    _,duplicate:=seek(&transport,&q,37)
    testing.expect(t,!duplicate)
}
