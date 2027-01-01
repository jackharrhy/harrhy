-- Author the same nested canvas as carts/stitch/projection.kv3.
-- Connections use local node identities, independent of array order.
local function group(name)
    local g = { name = name, nodes = {}, links = {} }
    local function node(id, app, x, y, w, h, terminal)
        local n = { id = id, app = app, x = x, y = y, w = w, h = h, terminal = terminal }
        g.nodes[#g.nodes + 1] = n
        return n
    end
    local function instance(id, child, x, y)
        local n = node(id, nil, x, y, 0, 0)
        n.project = child.name
        return n
    end
    local function wire(a, b, input, output)
        g.links[#g.links + 1] = { from = a.id, to = b.id, input = input or "in", output = output }
    end
    return g, node, instance, wire
end

local function pair(name, source, effect)
    local g, _, _, wire = group(name)
    g.nodes = { source, effect }
    g.output = effect.id
    wire(source, effect)
    return g
end

local instrument = pair("Instrument",
    { id=1, app="sweep", x=0, y=0, w=304, h=358 },
    { id=2, app="delay", x=400, y=45, w=285, h=251 })

local lens = pair("LensFX",
    { id=1, app="room_camera", terminal="West lens", x=0, y=105, w=340, h=259 },
    { id=2, app="datamosh", x=428, y=92, w=340, h=277 })

local picture, add, nest, link = group("Picture")
local camera = nest(1, lens, 0, 0)
local composite = add(2, "composite", 1090, 0, 460, 320)
picture.inputs = {{ name="overlay", node=composite.id, socket="layer" }}
picture.output = composite.id
link(camera, composite)

local root, app, project, wire = group()
root.title = "Room projection"
root.references = "id"
root.projects = { Instrument=instrument, LensFX=lens, Picture=picture }
local sound = project(1, instrument, 0, 0)
local prism = app(2, "prism", 805, 0, 360, 354)
local scope = app(3, "oscilloscope", 1280, 0, 368, 273)
local speakers = app(4, "speakers", 1760, 0, 220, 248, "Monitor")
local editor = app(5, "editor", 0, 420, 675, 453)
local crt = app(6, "crt", 805, 431, 360, 253)
local frame = project(7, picture, 0, 850)
local projector = app(8, "projector", 1760, 414, 475, 335, "East throw")

wire(sound, prism)
wire(prism, scope)
wire(scope, speakers)
wire(editor, prism, "shader")
wire(prism, crt)
wire(crt, frame, "overlay")
wire(frame, projector)
return root
