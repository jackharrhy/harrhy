-- Chomp. Trevor Hobson's public-domain Python port of Peter Sessions'
-- BASIC game, 26_Chomp/python/chomp.py at 68cfd1c7. See README.md.
-- The cabinet uses the book's 5 by 7 example and two alternating players.
local g, pointer = cj.graphics, cj.input
local rows, columns = 5, 7
local turn, poison = 1 << 15, 1 << 16

-- Each row always has a single surviving prefix. Store its missing suffix
-- length in three bits so an empty control starts with the whole cookie.
local function canvas(value)
    local board = {}
    for r=1,rows do
        local line = {}
        local width = columns - ((value >> (3*(r-1))) & 7)
        for c=1,columns do line[c] = c <= width and "*" or " " end
        board[r] = line
    end
    board[1][1] = "P"
    return board
end

local function chomp(board,r,c)
    if r<1 or r>rows or c<1 or c>columns then return "Empty" end
    if board[r][c]==" " then return "Empty" end
    if board[r][c]=="P" then return "Poison" end
    for row=r,rows do
        for column=c,columns do board[row][column]=" " end
    end
    return "Chomp"
end

local left,top,pitch = 193,48,39
local function coordinates()
    return 1+(pointer.y()-top)//pitch, 1+(pointer.x()-left)//pitch
end

local function press(value)
    if value & poison ~= 0 then
        if pointer.x()>=16 and pointer.x()<168 and pointer.y()>=206 and pointer.y()<246 then return 0 end
        return value
    end
    local board = canvas(value)
    local result = chomp(board,coordinates())
    if result=="Empty" then return value end
    if result=="Poison" then return value | poison end
    local next_turn = (value ~ turn) & turn
    for r=1,rows do
        local missing=0
        for c=1,columns do
            if board[r][c]==" " then missing=missing+1 end
        end
        next_turn = next_turn | (missing << (3*(r-1)))
    end
    return next_turn
end

local ink,cream,butter,red = 0x181421,0xffefd0,0xffb954,0xf34b3c
local function draw(value)
    local board = canvas(value)
    local player = value & turn == 0 and 1 or 2
    local lost = value & poison ~= 0
    g.rect(0,0,480,270,ink)
    g.text(16,12,"CHOMP",3.5,butter)
    g.text(17,77,"PLAYER "..player,2,cream)
    if lost then
        g.text(17,116,"YOU LOSE",2,red)
        g.rect(16,206,152,40,butter)
        g.text(44,210,"AGAIN?",2,ink)
    else
        g.text(17,122,"Pick a square.",1,cream)
        g.text(17,142,"Eat everything",1,cream)
        g.text(17,162,"below and right.",1,cream)
        g.text(17,208,"P IS POISON",1.4,red)
    end
    g.text(17,246,"P. SESSIONS  /  T. HOBSON",1,0xb3a7b8)
    local row,col = coordinates()
    local preview = not lost and board[row] and board[row][col]=="*"
    for c=1,columns do g.text(left+(c-1)*pitch+14,19,tostring(c),1,cream) end
    for r=1,rows do
        local y=top+(r-1)*pitch
        g.text(left-16,y+10,tostring(r),1,cream)
        for c=1,columns do
            local x=left+(c-1)*pitch
            local mark=board[r][c]
            local selected=preview and r>=row and c>=col
            if mark~=" " then
                g.rect(x,y,36,36,mark=="P" and 0x912539 or 0xb66129)
                g.rect(x,y,36,32,mark=="P" and red or selected and cream or butter)
                g.text(x+10,y+1,mark,2,mark=="P" and cream or ink)
            else
                g.rect(x+16,y+15,4,4,0x493a50)
            end
        end
    end
end
return {draw=draw,press=press}
