---@meta
-- Generated from spec/lua.fdoc
cj = {}

---@class cj.graphics
cj.graphics = {}

---Fill a rectangle from its top left corner.
---@param x number
---@param y number
---@param w number
---@param h number
---@param color integer
function cj.graphics.rect(x, y, w, h, color) end

---Draw a line between two points.
---@param x number
---@param y number
---@param x2 number
---@param y2 number
---@param width number
---@param color integer
function cj.graphics.line(x, y, x2, y2, width, color) end

---Fill a disc centred at the given point.
---@param x number
---@param y number
---@param radius number
---@param color integer
function cj.graphics.circle(x, y, radius, color) end

---Draw text with the granted bitmap face.
---@param x number
---@param y number
---@param text string
---@param scale number
---@param color integer
function cj.graphics.text(x, y, text, scale, color) end

---@class cj.input
cj.input = {}

---Return one on the primary button down transition.
---@return integer
function cj.input.pressed() end

---Return one while the primary button is down.
---@return integer
function cj.input.held() end

---Horizontal pointer coordinate.
---@return number
function cj.input.x() end

---Vertical pointer coordinate.
---@return number
function cj.input.y() end

---@class cj.signal
cj.signal = {}

---Read a normalized sample from the latest monitor block. Indices start at zero. Missing samples read as zero.
---@param index integer
---@return number
function cj.signal.sample(index) end
