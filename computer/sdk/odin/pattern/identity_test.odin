#+build !freestanding
package pattern

import "core:testing"

@(test)
independent_columns :: proc(t:^testing.T) {
    data:[256]byte
    q:Score
    if !init(&q,data[:],"",120,4,3,2,[]u8{0}) {testing.fail_now(t,"invalid score")}
    a:=Window{width=500,height=300,top=36,step=24}
    b:=a
    order:=[]u8{2,0,1}
    var_ok:bool
    a.selected,var_ok=hit(a,&q,65,40,order)
    testing.expect(t,var_ok && a.selected.lane==2)
    b.selected,var_ok=hit(b,&q,65,40)
    testing.expect(t,var_ok && b.selected.lane==0)
    a.bank=1
    order[0],order[1]=order[1],order[0]
    testing.expect(t,stamp(&q,0,a.selected,60,4,1))
    after,ok:=hit(a,&q,65,40,order)
    testing.expect(t,ok && after==a.selected && b.selected.lane==0 && b.bank==0)
    viewed:=cell(&q,after.lane,0,0)
    testing.expect(t,viewed.note==60 && viewed.instrument==1 && cell(&q,0,0,0).note==EMPTY)
    for bad in ([3][]u8{{0,1},{0,0,2},{0,1,3}}) {
        _,valid:=hit(a,&q,65,40,bad)
        testing.expect(t,!valid)
    }
}
