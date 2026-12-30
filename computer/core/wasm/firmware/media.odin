package firmware

import "core:strings"

// Data ROMs are never added to the list of executable firmware.
@(private)
builtin_rom :: proc(name: string, images, media: []Image) -> []byte {
    for item in media { if item.name == name { return item.code } }
    if id := strings.trim_suffix(name,"_wasm"); id != name {
        for image in images { if image.name == id { return image.code } }
    }
    return nil
}
