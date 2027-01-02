local g, mouse = cj.graphics, cj.input
local white, slate, dark, red = 0xfff6e9, 0xaab7c9, 0x11131b, 0xff5238
local modes = {"RACE", "HOLD", "CAUTION", "ATTACK"}
local labels = {"2 / 3", "STOP", "1 / 4", "FULL"}
local function hit()
    local x, y = mouse.x(), mouse.y()
    if x<20 or x>=460 or y<150 or y>210 or (x-20)%111>=105 then return -1 end
    return (x-20)//111
end
local function press(v)
    local k=hit()
    if v==0 or k<0 then return v end
    return (v & ~3) | k
end
local function draw(v)
    local id=(v>>2)&1023
    local mode=v&3
    g.rect(0,0,480,270,dark)
    for i=0,7 do g.rect(20+8*i,16,6,6,i%2==0 and red or white) end
    g.text(95,10,"WORKSHOP    /    MOTOR CONTROL",1,slate)
    g.text(404,10,"LUA",1,red)
    if id==0 then
        g.text(20,72,"PIT LANE",4,white)
        g.text(20,171,"Aim at a car on the track.",1.5,slate)
        g.text(20,202,"Press E to connect.",1.5,white)
        return
    end
    local limit=(v>>12)&1023
    g.text(18,43,"CAR "..id,3.6,white)
    g.text(21,112,"DRIVE  /  "..limit.." MM/S LIMIT",1,slate)
    g.text(378,86,"LIVE",1.6,red)
    for i=0,3 do
        local x=20+111*i
        local active=i==mode
        g.rect(x,150,105,60,active and red or hit()==i and 0x455066 or 0x262b38)
        g.text(x+10,157,modes[i+1],1.4,white)
        g.text(x+10,184,labels[i+1],1,active and white or slate)
    end
    g.text(20,233,"SELECT A DRIVE MODE",1,slate)
    g.text(327,233,"ESC   TRACK",1,white)
end
return {draw=draw,press=press}
