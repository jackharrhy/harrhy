-- Two four-bit switches and carry-in packed into one editable control.
local g,p=cj.graphics,cj.input
return {
    press=function(v)
        local k=8-math.floor((p.x()-24)/48)
        if k>=0 and k<=8 and p.y()>=86 and p.y()<138 then return v ~ (1<<k) end
        return v
    end,
    draw=function(v)
        g.rect(0,0,480,270,0x191936)
        g.text(24,28,"CARRY    B       A",2,0x68cdf3)
        for i=0,8 do
            local x=24+i*48
            g.rect(x,86,42,52,(v & (1<<(8-i)))~=0 and 0xffb647 or 0x454477)
        end
        local a,b,carry=v&15,(v>>4)&15,(v>>8)&1
        g.text(24,171,a.." + "..b.." + "..carry.." = "..(a+b+carry),3,0xffedd7)
    end
}
