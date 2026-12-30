package platform

import "base:runtime"
import "core:math"
import ObjC "core:sys/darwin/ObjectiveC"
import NS "vendor:darwin/AppKit"
import sdl "vendor:sdl3"

@(private)
native :: proc(w: ^Window) -> ^NS.Window {
    return (^NS.Window)(sdl.GetPointerProperty(sdl.GetWindowProperties(w.native),sdl.PROP_WINDOW_COCOA_WINDOW_POINTER,nil))
}

// WindowRect on macOS stores the AppKit frame in screen coordinates, including
// the title bar. SDL's upper-left origin and content size are different.
cocoa_rect :: proc(w: ^Window) -> Rect {
    NS.scoped_autoreleasepool()
    r := native(w)->frame()
    return {i32(math.round(r.origin.x)),i32(math.round(r.origin.y)),i32(math.round(r.size.width)),i32(math.round(r.size.height))}
}

cocoa_setup :: proc(w: ^Window, desktop,dark: bool, saved: Rect) {
    NS.scoped_autoreleasepool()
    window := native(w)
    appearance := NS.AppearanceNameDarkAqua if dark else NS.AppearanceNameAqua
    (^NS.AppearanceCustomization)(window)->setAppearance(NS.Appearance.appearanceNamed(appearance))
    screen := window->screen()
    if screen == nil { screen = NS.Screen.mainScreen() }
    if screen != nil {
        a := screen->visibleFrame()
        if saved.w > 0 && saved.h > 0 {
            r := window->frame()
            r.size.width = min(a.size.width,f64(clamp(saved.w,320,8192)))
            r.size.height = min(a.size.height,f64(clamp(saved.h,240,8192)))
            r.origin.x = clamp(f64(saved.x),a.origin.x,a.origin.x+a.size.width-r.size.width)
            r.origin.y = clamp(f64(saved.y),a.origin.y,a.origin.y+a.size.height-r.size.height)
            window->setFrame(r,true)
        } else if desktop {
            window->setContentSize({math.round(min(a.size.width*0.90,1440)),math.round(min(a.size.height*0.86,960))})
            window->center()
        }
    }
    install_menu(w,desktop)
}

@(private)
action :: proc "c"(self: ObjC.id, selector: ObjC.SEL, sender: ^NS.MenuItem) {
    context = runtime.default_context()
    e: sdl.Event
    e.type = .USER
    e.user.code = i32(sender->tag())
    _ = sdl.PushEvent(&e)
}

@(private)
item :: proc(menu: ^NS.Menu, target: ObjC.id, name, key: cstring, code: int) {
    entry := menu->addItemWithTitle(NS.String.stringWithUTF8String(name),ObjC.sel_registerName("computerAction:"),NS.String.stringWithUTF8String(key))
    entry->setTag(NS.Integer(code))
    entry->setTarget(target)
}

@(private)
install_menu :: proc(w: ^Window, desktop: bool) {
    bar := NS.Application.sharedApplication()->mainMenu()
    if bar == nil || bar->numberOfItems() < 1 { return }
    cls := ObjC.objc_getClass("ComputerActions")
    if cls == nil {
        cls = ObjC.objc_allocateClassPair(ObjC.objc_getClass("NSObject"),"ComputerActions",0)
        if cls == nil { return }
        if !ObjC.class_addMethod(cls,ObjC.sel_registerName("computerAction:"),ObjC.IMP(action),"v@:@") {
            ObjC.objc_disposeClassPair(cls)
            return
        }
        ObjC.objc_registerClassPair(cls)
    }
    target := ObjC.class_createInstance(cls,0)
    if target == nil { return }
    w.menu = target
    main := bar->itemAtIndex(0)->submenu()
    main->addItem(NS.MenuItem.separatorItem())
    if desktop { item(main,target,"World","g",10) }
    item(main,target,"Close Window","w",26)
    edit := NS.Menu.alloc()->initWithTitle(NS.AT("Edit"))
    defer edit->release()
    item(edit,target,"Cut","x",27)
    item(edit,target,"Copy","c",6)
    item(edit,target,"Paste","v",25)
    item(edit,target,"Select All","a",4)
    item(edit,target,"Find","f",9)
    entry := bar->addItemWithTitle(NS.AT("Edit"),nil,NS.AT(""))
    entry->setSubmenu(edit)
}

cocoa_close :: proc(w: ^Window) {
    NS.scoped_autoreleasepool()
    if w.menu != nil { (^NS.Object)(w.menu)->release() }
}

alert :: proc(message: cstring) {
    if !NS.Thread.isMainThreadStatic() { return }
    NS.scoped_autoreleasepool()
    a := NS.Alert.alloc()->init()
    defer a->release()
    a->setMessageText(NS.String.stringWithUTF8String(message))
    _ = a->runModal()
}
