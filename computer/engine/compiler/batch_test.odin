package compiler

import "core:testing"
import "../world"
import "../../core/kv3"

@(test)
chart_overflow_preserves_plain_page :: proc(t:^testing.T) {
    context.allocator=context.temp_allocator
    b:=new(Build)
    b.resources=make([]Resource,1)
    b.resources[0].doc,_=kv3.parse(`{ id = 1 name = "Wall" }`)
    // A plain overflow batch and the first full chart batch share a sheet.
    plain:=batch(b,{1,STATIC+1})
    plain.vertices=make([dynamic]byte,36)
    batch(b,{1,CHART_PAGE}).rows=4095
    s:=world.Surface{sections=make([]world.Section,1)}
    s.sections[0]={tile=1,chart={2,2},vertices=make([]byte,64),uncovered=make([]bool,4)}
    add_surface(b,&s,1)
    testing.expect(t,b.fault=="" && len(b.parts)==3)
    testing.expect(t,len(plain.charts)==0 && len(plain.vertices)==36)
    testing.expect(t,len(batch(b,{1,CHART_PAGE+1}).charts)>0)
}

@(test)
static_page_boundaries :: proc(t:^testing.T) {
    layout:Partition
    testing.expect(t,place_section(&layout,world.VERTICES-3,3)==0)
    testing.expect(t,place_section(&layout,3,3)==0)
    testing.expect(t,place_section(&layout,4,world.INDICES)==1)
    testing.expect(t,place_section(&layout,3,3)==2)
    testing.expect(t,layout.vertices==3 && layout.indices==3)
}
