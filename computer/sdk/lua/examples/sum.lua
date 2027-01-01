-- Each strip contributes one 0..100 gain byte to the existing patch.
local g,p=cj.graphics,cj.input
return {
    press=function(v)
        local amount=math.floor(math.min(100,math.max(0,(p.x()-40)/4)))
        local shift=p.y()<135 and 0 or 8
        return (v & ~(255<<shift)) | (amount<<shift)
    end,
    draw=function(v)
        g.rect(0,0,480,270,0x211d28)
        for i=0,1 do
            local y=28+112*i
            local amount=(v>>(8*i))&255
            g.text(40,y,(i==0 and "A   " or "B   ")..amount,2,0xffeed5)
            g.rect(40,y+44,400,30,0x45384d)
            g.rect(40,y+44,4*amount,30,i==0 and 0x67d1f7 or 0xff6954)
        end
    end
}
