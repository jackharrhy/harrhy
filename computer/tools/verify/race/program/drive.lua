-- Road authority supplies the mechanical limit in mm/s. Hold always
-- cancels motion. The previous command belongs to this instance alone.
local last = 0
return function(mode, limit, red)
    if red or mode == 1 then last = 0
    elseif mode == 2 then last = limit // 4
    elseif mode == 3 then last = limit
    else last = limit * 2 // 3 end
    return last
end
