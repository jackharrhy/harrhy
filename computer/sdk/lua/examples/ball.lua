local g=cj.graphics
return {
    press=function(v) return 1-v end,
    draw=function(v,t)
        g.rect(0,0,480,270,0x281e39)
        local x=30+math.abs((t*147)%840-420)
        local y=218-164*math.abs(math.sin(t*3))
        g.rect(0,239,480,2,0xffedcd)
        g.circle(x,y,20,v==0 and 0xff6154 or 0x53cdff)
        g.circle(x-6,y-8,4,0xffedcd)
        g.text(20,18,"TAP TO SWAP",1,0xffedcd)
    end
}
