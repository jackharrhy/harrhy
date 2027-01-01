local g,s=cj.graphics,cj.signal
return {draw=function()
    g.rect(0,0,480,270,0x171729)
    for i=1,14 do g.rect(i*32,0,1,270,0x39314a) end
    for i=0,8 do g.rect(0,7+i*32,480,1,0x39314a) end
    for i=1,127 do
        g.line(15+(i-1)*3.55,135-s.sample(i-1)*115,15+i*3.55,135-s.sample(i)*115,2,0x67d1f7)
    end
    g.text(18,12,"MONITOR  /  L",1,0xffefdd)
end}
