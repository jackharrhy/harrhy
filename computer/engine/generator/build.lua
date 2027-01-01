local rows = {}
local g = {survey=survey}
local function primitive(name)
    return function(...)
        rows[#rows+1]={kind=name,args={...}}
        return #rows
    end
end
g.socket=primitive("socket")
