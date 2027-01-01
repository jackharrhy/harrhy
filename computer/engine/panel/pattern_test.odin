package panel

import "core:testing"
import "../../core/kv3"

@(test)
generated_features :: proc(t:^testing.T) {
    context.allocator=context.temp_allocator
    source,problem:=kv3.parse(`{stock_mm=vec3(24,10,9) features=[]
        gen_lua="return {{op='drill',x=stock.w/2,z=stock.d/3,r=2,depth=stock.h}}" }`)
    testing.expect(t,problem.line==0)
    data,err:=drawing(source,"test")
    testing.expect(t,err=="",err)
    features:=kv3.get(data,0,"features")
    testing.expect(t,features>=0 && data[features].count==1)
    pos:=kv3.get(data,features+1,"pos_mm")
    testing.expect(t,pos>=0 && data[pos].value.vector.xy==[2]f64{12,3})
    b:kv3.Builder
    testing.expect(t,pattern(&b,source,"return {{op='wrong'}}",Script_Limits)!="")
}
