// Standalone Pattern only links the document transport and its release pin.
package main

import "core:fmt"
import "core:os"
import n "../../../core/network"
import "../../../server/game"

main :: proc() {
    if len(os.args)!=3 || os.args[1]!="document" {os.exit(2)}
    pin:n.Digest
    data :: #load(#config(ROOM_PIN,"game.pin"))
    assert(len(data)==size_of(n.Digest))
    copy(pin[:],data)
    if why:=game.editor(os.args[2],pin);why!="" {fmt.eprintln(why);os.exit(1)}
}
