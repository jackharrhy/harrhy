// A field is a typed expression evaluated at a point, not an image of a pane.
package pins

Field_Type :: enum { None, Value, Colour, Vector, Surface, Pair }
Op :: enum u32 { Invalid, Colour, Value, Position, Noise, Ramp, Mix, Add, Multiply, Warp, Paint, Surface,
    Number, UV, Footprint, Subtract, Grain, Hash, Floor, Combine, X, Y, Scale, Stretch, Translate, Smooth, Lerp, Relief, Blend, Tint, Output, Clamp,
    Edge, Contact, Foot, Across, Height, Along, Falloff, Coverage,
}
Port :: struct { name:string, kind:Field_Type }
Op_Info :: struct { name:string, output:Field_Type, inputs:[3]Port, controls:[3]string, initial:u32 }

ops := [Op]Op_Info{
    .Invalid = {},
    .Colour = {"Colour",.Colour,{},{"Red","Green","Blue"},0xff487eb6},
    .Value = {"Value",.Value,{},{"Value","",""},128},
    .Position = {"Position",.Vector,{},{},0},
    .Noise = {"Noise",.Value,{{"Position",.Vector},{},{}},{"Scale","Detail","Seed"},0x0035a070},
    .Ramp = {"Ramp",.Value,{{"Value",.Value},{},{}},{"Centre","Width",""},0x5080},
    .Mix = {"Mix",.Colour,{{"A",.Colour},{"B",.Colour},{"Factor",.Value}},{"Factor","",""},128},
    .Add = {"Add",.Value,{{"A",.Value},{"B",.Value},{}},{"Offset","",""},64},
    .Multiply = {"Multiply",.Value,{{"A",.Value},{"B",.Value},{}},{"Gain","",""},128},
    .Warp = {"Warp",.Vector,{{"Position",.Vector},{"Distance",.Value},{}},{"Amount","",""},64},
    .Paint = {"Paint mask",.Value,{{"Wear",.Value},{},{}},{},0},
    .Surface = {"Surface",.Surface,{{"Base colour",.Colour},{"Roughness",.Value},{"Metallic",.Value}},{"Roughness","Metallic",""},190},
    .Number = {"Number",.Value,{{},{},{}},{},0},
    .UV = {"Coordinates",.Pair,{{},{},{}},{},0},
    .Footprint = {"Pixel width",.Value,{{},{},{}},{},0},
    .Subtract = {"Subtract",.Value,{{"A",.Value},{"B",.Value},{}},{},0},
    .Grain = {"Value noise",.Value,{{"UV",.Pair},{},{}},{},0},
    .Hash = {"Hash",.Value,{{"UV",.Pair},{},{}},{},0},
    .Floor = {"Floor",.Pair,{{"UV",.Pair},{},{}},{},0},
    .Combine = {"Combine",.Pair,{{"X",.Value},{"Y",.Value},{}},{},0},
    .X = {"X",.Value,{{"UV",.Pair},{},{}},{},0},
    .Y = {"Y",.Value,{{"UV",.Pair},{},{}},{},0},
    .Scale = {"Scale",.Pair,{{"UV",.Pair},{"Size",.Value},{}},{},0},
    .Stretch = {"Stretch",.Pair,{{"UV",.Pair},{"By",.Pair},{}},{},0},
    .Translate = {"Translate",.Pair,{{"UV",.Pair},{"By",.Pair},{}},{},0},
    .Smooth = {"Smoothstep",.Value,{{"Start",.Value},{"End",.Value},{"Input",.Value}},{},0},
    .Lerp = {"Blend",.Value,{{"A",.Value},{"B",.Value},{"Weight",.Value}},{},0},
    .Relief = {"Relief",.Surface,{{"Layer",.Surface},{"Slope",.Pair},{}},{},0},
    .Blend = {"Layer mix",.Surface,{{"A",.Surface},{"B",.Surface},{"Mask",.Value}},{},0},
    .Tint = {"Tint",.Colour,{{"Colour",.Colour},{"Gain",.Value},{}},{},0},
    .Output = {"Finish",.Surface,{{"Surface",.Surface},{},{}},{},0},
    .Clamp = {"Clamp",.Value,{{"Input",.Value},{},{}},{},0},
    .Edge = {"Edge m",.Value,{},{},0},
    .Contact = {"Contact m",.Value,{},{},0},
    .Foot = {"Base m",.Value,{},{},0},
    .Across = {"Brush X",.Value,{},{},0},
    .Height = {"Brush Y",.Value,{},{},0},
    .Along = {"Brush Z",.Value,{},{},0},
    .Falloff = {"Falloff",.Value,{{"Distance",.Value},{"Radius m",.Value},{"Core",.Value}},{"Radius m","Core",""},0x194d},
    .Coverage = {"Paint coverage",.Value,{},{},0},
}

// Rows of five RGBA8 texels. Row zero identifies the protocol and result.
// Links use row numbers local to this document, never live texture handles.
FIELD_TAG :: 0x31474646
PARAMETER :: u32(1<<31)
// Opaque brush-local target, queried from the pane after picking a pin.
FIELD_LIST :: u32(0x314c4646)
FACE_SCHEMA :: u32(0x31434146)
Face :: [4]u32
FIELD_WIDTH :: 5
Row :: [FIELD_WIDTH]u32

valid_row :: proc(rows:[]Row,i:int) -> bool {
    if i<=0 || i>=len(rows) || rows[i][0]<1 || rows[i][0]>u32(max(Op)) { return false }
    if rows[i][0]==u32(Op.Number) && !(abs(transmute(f32)rows[i][4])<=max(f32)) { return false }
    info:=ops[Op(rows[i][0])]
    for pin,j in info.inputs {
        src:=rows[i][1+j]
        if src==0 { continue }
        if src>=u32(len(rows)) || rows[src][0]<1 || rows[src][0]>u32(max(Op)) ||
           ops[Op(rows[src][0])].output!=pin.kind { return false }
    }
    return true
}

// Hex keeps the control record portable over the existing text event.
// The first record starts a revision, the last commits all its rows.
packet :: proc(row:Row,i:u32) -> [52]byte {
    out:[52]byte
    copy(out[:],"FG1/")
    digits:="0123456789abcdef"
    for j in 0..<6 {
        word:=i if j==0 else row[j-1]
        for k in 0..<8 { out[4+8*j+k]=digits[(word>>u32(4*k))&15] }
    }
    return out
}

unpacket :: proc(src:[]byte) -> (i:u32,row:Row,ok:bool) {
    if len(src)!=52 || string(src[:4])!="FG1/" { return }
    for j in 0..<6 {
        word:u32
        for k in 0..<8 {
            c:=src[4+8*j+k]
            if c>='0' && c<='9' { c-='0' }
            else if c>='a' && c<='f' { c=c-'a'+10 }
            else { return }
            word|=u32(c)<<u32(4*k)
        }
        if j==0 { i=word } else { row[j-1]=word }
    }
    return i,row,true
}
