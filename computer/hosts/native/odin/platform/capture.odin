package platform

import "core:fmt"
import le "core:encoding/endian"
import sdl "vendor:sdl3"

// Only the local camera cart may request this input. Keep at most the latest
// frame and release SDL's frame immediately, even if the cart is slow.
Capture :: struct {
    device:^sdl.Camera,
    pixels:[]byte,
    serial:u32,
    requested,initialized:bool,
}

close_capture :: proc(c:^Capture) {
    if c.device!=nil {sdl.CloseCamera(c.device)}
    if c.initialized {sdl.QuitSubSystem({.CAMERA})}
    delete(c.pixels)
    c^={}
}

capture :: proc(c:^Capture,request:bool)->[]byte {
    if !request {
        if c.requested {close_capture(c)}
        return nil
    }
    if !c.requested {
        c.requested=true
        c.initialized=sdl.InitSubSystem({.CAMERA})
        if c.initialized {
            count:i32
            list:=sdl.GetCameras(&count)
            if list!=nil {
                defer sdl.free(list)
                if count>0 {
                    spec:=sdl.CameraSpec{.RGBA32,.SRGB,320,180,30,1}
                    c.device=sdl.OpenCamera(list[0],&spec)
                }
            }
        }
        if c.device==nil {fmt.eprintln("Camera unavailable",sdl.GetError())}
    }
    if c.device==nil {return nil}
    permission:=sdl.GetCameraPermissionState(c.device)
    if permission==.DENIED {
        close_capture(c)
        c.requested=true
        fmt.eprintln("Camera permission denied")
        return nil
    }
    if permission!=.APPROVED {return nil}
    surface:=sdl.AcquireCameraFrame(c.device,nil)
    if surface==nil {return c.pixels}
    defer sdl.ReleaseCameraFrame(c.device,surface)
    if surface.format!=.RGBA32 || surface.pixels==nil {return nil}
    width,height:=int(surface.w),int(surface.h)
    stride:=width*4
    if stride<=0 || height<=0 || int(surface.pitch)<stride {return nil}
    if len(c.pixels)!=12+stride*height {
        delete(c.pixels)
        c.pixels=make([]byte,12+stride*height)
    }
    le.put_u32(c.pixels,.Little,u32(width))
    le.put_u32(c.pixels[4:],.Little,u32(height))
    c.serial+=1
    if c.serial==0 {c.serial=1}
    le.put_u32(c.pixels[8:],.Little,c.serial)
    data:=cast([^]byte)surface.pixels
    for y in 0..<height {
        at:=y*int(surface.pitch)
        copy(c.pixels[12+y*stride:],data[at:at+stride])
    }
    return c.pixels
}
