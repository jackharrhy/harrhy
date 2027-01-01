package compiler

import "core:testing"
import "../world"
import "../archive"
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

@(test)
image_bindings_keep_names_separate_from_local_handles :: proc(t:^testing.T) {
    context.allocator=context.temp_allocator
    b:=new(Build)
    names:=[]string{"mnt/display/main","output/East throw","image:video"}
    for name,i in names {
        key:=Key{archive.INPUT_IMAGE,PROP_PAGE+u32(2*i)}
        batch(b,key).raw.image=binding_path(name)
    }
    for name,i in names {
        q:=record(b,Key{archive.INPUT_IMAGE,PROP_PAGE+u32(2*i)},i)
        testing.expect(t,q.owner==0 && len(q.image)==archive.IMAGE_PATH &&
            string(cast(cstring)raw_data(q.image))==name)
    }
    for name in ([]string{"","1","output/","image:","image:one,image:two","image:a\x00b","mnt/desktop","mnt/display/outputs"}) {
        testing.expect(t,binding_path(name)==nil)
    }
}
