package faceplate

// Coordinates in metres relative to the deck, positive Z towards the player.
Control :: struct {
    label: string,
    x,y,z: f64,
    status, parameter, initial: u8,
    travel: f64, // zero for rotary pots
}
controls := [?]Control{
    {"CUT",  -0.32,1.36,0.18,0xd2,2,99,0},
    {"RES",  0.00,1.36,0.18,0xd2,3,36,0},
    {"DEC",  0.32,1.36,0.18,0xd2,4,54,0},
    {"VOL", -0.36,1.37,0.17,0xb0,7,108,0.25},
    {"TONE",-0.12,1.37,0.17,0xb0,74,127,0.25},
    {"SEND", 0.12,1.37,0.17,0xb0,91,0,0.25},
    {"FDBK", 0.36,1.37,0.17,0xb0,12,70,0.25},
    {"1", -0.46,1.37,0.17,0,0,96,0},
    {"2", -0.24,1.37,0.17,0,0,96,0},
    {"3", -0.02,1.37,0.17,0,0,96,0},
    {"4",  0.20,1.37,0.17,0,0,96,0},
    {"MAIN",0.46,1.37,0.17,0,0,96,0},
}
MIX_START :: 7
Keybed :: 3
value :: proc(i: int, stored: u8) -> u8 {
    return stored == 0 ? controls[i].initial : stored-1
}

// A passive multiple has a normalled input at the left and four taps.
// Dimensions shared by the metalwork, picking and patch lead endpoints.
TAPS :: 4
JACK_Y :: 2.50
MULT_Y :: 2.77
socket_x :: proc "contextless" (tap: int) -> f64 {
    return tap == 0 ? -0.42 : -0.16+0.198*f64(tap-1)
}

mix_x :: proc "contextless" (i: int) -> f64 { return -0.16+0.223*f64(i) }
