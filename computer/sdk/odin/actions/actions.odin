// Generated from actions.kv3 by generate.mjs
package actions
Forward :: 257
Forward_Key :: 26
Back :: 258
Back_Key :: 22
Left :: 259
Left_Key :: 4
Right :: 260
Right_Key :: 7
Jump :: 261
Jump_Key :: 44
Duck :: 262
Duck_Key :: 6
Use :: 263
Use_Key :: 8
Palette :: 264
Palette_Key :: 20
Cancel :: 265
Cancel_Key :: 41
Sprint :: 266
Sprint_Key :: 225
SprintRight :: 267
SprintRight_Key :: 229
Note :: 0
Note_Key :: 17
Console :: 0
Console_Key :: 53
Save :: 1
Save_Key :: 22
Undo :: 2
Undo_Key :: 29
Redo :: 3
Redo_Key :: 28
East :: 4
East_Key :: 79
West :: 5
West_Key :: 80
Down :: 6
Down_Key :: 81
Up :: 7
Up_Key :: 82
Digit1 :: 280
Digit1_Key :: 30
Digit2 :: 281
Digit2_Key :: 31
Digit3 :: 282
Digit3_Key :: 32
Digit4 :: 283
Digit4_Key :: 33
Digit5 :: 284
Digit5_Key :: 34
Digit6 :: 285
Digit6_Key :: 35
Digit7 :: 286
Digit7_Key :: 36
Digit8 :: 287
Digit8_Key :: 37
Digit9 :: 288
Digit9_Key :: 38
Digit0 :: 289
Digit0_Key :: 39

bind :: proc(k:u32) -> u32 {
    switch k {
    case 26: return 257
    case 22: return 258
    case 4: return 259
    case 7: return 260
    case 44: return 261
    case 6: return 262
    case 8: return 263
    case 20: return 264
    case 41: return 265
    case 225: return 266
    case 229: return 267
    case 30: return 280
    case 31: return 281
    case 32: return 282
    case 33: return 283
    case 34: return 284
    case 35: return 285
    case 36: return 286
    case 37: return 287
    case 38: return 288
    case 39: return 289
    }
    return 0
}

slot :: proc(k:u32) -> u32 {
    switch k {
    case 257: return 26
    case 258: return 22
    case 259: return 4
    case 260: return 7
    case 261: return 44
    case 262: return 6
    case 263: return 8
    case 264: return 20
    case 265: return 41
    case 266: return 225
    case 267: return 229
    case 280: return 30
    case 281: return 31
    case 282: return 32
    case 283: return 33
    case 284: return 34
    case 285: return 35
    case 286: return 36
    case 287: return 37
    case 288: return 38
    case 289: return 39
    }
    return 0
}

document :: proc(k:u32) -> u32 {
    switch k {
    case 22: return 1
    case 29: return 2
    case 28: return 3
    case 79: return 4
    case 80: return 5
    case 81: return 6
    case 82: return 7
    }
    return 0
}

edit_slot :: proc(k:u32) -> u32 {
    switch k {
    case 1: return 22
    case 2: return 29
    case 3: return 28
    case 4: return 79
    case 5: return 80
    case 6: return 81
    case 7: return 82
    }
    return 0
}
