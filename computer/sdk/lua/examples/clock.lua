local g = cj.graphics
local function hand(angle,length,width,ink)
    g.line(240,135,240+length*math.sin(angle),135-length*math.cos(angle),width,ink)
end
return {draw=function(_,t)
    g.rect(0,0,480,270,0x192241)
    g.circle(240,135,111,0xffedd7)
    for i=1,12 do
        local a=i*math.pi/6
        g.circle(240+98*math.sin(a),135-98*math.cos(a),3,0x192241)
    end
    hand(t*math.pi/30,84,3,0xeb563b)
    hand(t*math.pi/1800+1.3,68,6,0x192241)
    hand(t*math.pi/21600+5.6,50,8,0x192241)
end}
