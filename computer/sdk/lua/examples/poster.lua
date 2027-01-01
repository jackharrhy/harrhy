local g=cj.graphics
return {draw=function(_,t)
    g.rect(0,0,480,270,0x181629)
    g.circle(350,110,90,0xff5d31)
    for i=0,29 do
        local y=155+i*4
        g.line(0,y,480,y+18*math.cos(t+0.21*i),2,0x8275ff)
    end
    g.text(21,32,"AFTER",4,0xffe095)
    g.text(21,87,"HOURS",4,0xffe095)
end}
