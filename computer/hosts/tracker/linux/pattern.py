"""GTK 4 experiment. Run from computer/ with a PAT1 or XM file."""
import ctypes as c
import sys
import threading
from pathlib import Path

import gi
gi.require_version("Gtk", "4.0")
gi.require_foreign("cairo")
from gi.repository import Gtk, GLib

lib = c.CDLL("target/pattern/libstitch.so")
ptr, i = c.c_void_p, c.c_int32
emit = c.CFUNCTYPE(None, ptr, i, i, i, i, c.c_uint32, ptr, i)


class View(c.Structure):
    _fields_ = [(key, i) for key in (
        "order row lane field first bank octave instrument "
        "rows orders lanes instruments playing bpm").split()]


def bind(lib, name, result, *params):
    f = getattr(lib, name)
    f.argtypes, f.restype = params, result
    return f


open_file = bind(lib, 'st_open', ptr, ptr, i)
close_file = bind(lib, 'st_close', None, ptr)
draw = bind(lib, 'st_draw', None, ptr, ptr, i, i, ptr, emit)
point = bind(lib, 'st_point', i, ptr, ptr, i, i, i, i)
edit = bind(lib, 'st_edit', i, ptr, ptr, i)
data = bind(lib, 'st_data', i, ptr, ptr, i)
play = bind(lib, 'st_play', None, ptr, i)
render = bind(lib, 'st_render', None, ptr, ptr, i)
source = Path(sys.argv[1])
proof = '--proof' in sys.argv
original = source.read_bytes()
copy_path = source.with_suffix('.edit.xm' if original.startswith(b'Extended Module: ') else '.edit.pat1')
doc = open_file(original, len(original))
if not doc:
    raise ValueError(source)
view = View(octave=4)
cursor = c.byref(view)
active = threading.Event()
worker = None
app = Gtk.Application()


def bytes_of(handle):
    buf = c.create_string_buffer(data(handle, None, 0))
    data(handle, buf, len(buf))
    return buf.raw


def audio():
    alsa = c.CDLL("libasound.so.2")
    dev = ptr()
    if bind(alsa, 'snd_pcm_open', i, ptr, ptr, i, i)(c.byref(dev), b'null' if proof else b'default', 0, 0):
        active.clear()
        return
    try:
        # FLOAT_LE, RW_INTERLEAVED, stereo
        setup = bind(alsa, 'snd_pcm_set_params', i, ptr, i, i, i, i, i, i)
        if setup(dev, 14, 3, 2, 48000, 1, 24000):
            raise RuntimeError("ALSA format")
        send = bind(alsa, 'snd_pcm_writei', c.c_long, ptr, ptr, c.c_ulong)
        buf = (c.c_float * 512)()
        play(doc, 1)
        count = 0
        while active.is_set():
            render(doc, buf, 256)
            at = 0
            while at < 256:
                n = send(dev, c.byref(buf, at*8), 256-at)
                if n < 0:
                    if bind(alsa, 'snd_pcm_recover', i, ptr, i, i)(dev, n, 1) < 0:
                        return
                else:
                    at += n
            count += 1
            if proof and count == 80:
                print("ALSA null playback", count * 256)
                return
    finally:
        bind(alsa, 'snd_pcm_close', i, ptr)(dev)
        play(doc, 0)
        active.clear()


def toggle(button):
    global worker
    if active.is_set():
        active.clear()
        worker.join()
    else:
        active.set()
        worker = threading.Thread(target=audio)
        worker.start()


def paint(area, ctx, width, height):
    ctx.select_font_face("monospace")
    ctx.set_font_size(14)

    @emit
    def command(_, x, y, w, h, ink, label, size):
        ctx.set_source_rgb(*[((ink >> k) & 255)/255 for k in (0, 8, 16)])
        if size:
            text = c.string_at(label, size).decode()
            ctx.move_to(x-ctx.text_extents(text).x_advance/2, y+5)
            ctx.show_text(text)
        else:
            ctx.rectangle(x, y, w, h)
            ctx.fill()
    draw(doc, cursor, width, height, None, command)


def activate(app):
    win = Gtk.ApplicationWindow(application=app, title='Pattern · '+source.name)
    win.set_default_size(1150, 700)
    box = Gtk.Box(orientation=Gtk.Orientation.VERTICAL)
    win.set_child(box)
    bar = Gtk.Box(spacing=6)
    box.append(bar)
    area = Gtk.DrawingArea(vexpand=True)
    area.set_draw_func(paint)
    box.append(area)

    def click(_, count, x, y):
        if point(doc, cursor, area.get_width(), area.get_height(), int(x), int(y)):
            edit(doc, cursor, -1)
            area.queue_draw()

    def save(_):
        copy_path.write_bytes(bytes_of(doc))

    gesture = Gtk.GestureClick()
    gesture.connect('pressed', click)
    area.add_controller(gesture)
    for text, fn in [('Play / Pause', toggle), ('Save copy', save)]:
        b = Gtk.Button(label=text)
        b.connect('clicked', fn)
        bar.append(b)
    win.present()

    def tick():
        if active.is_set():
            area.queue_draw()
        return True
    GLib.timeout_add(33, tick)
    if proof:
        def verify():
            click(None, 1, 85, 42)
            save(None)
            b = copy_path.read_bytes()
            reopened = open_file(b, len(b))
            assert reopened and b != original and bytes_of(reopened) == b
            close_file(reopened)
            toggle(None)
            print("GTK edit and reopen OK", len(b), flush=True)
        GLib.timeout_add(350, verify)
        GLib.timeout_add(3200, app.quit)


app.connect('activate', activate)
app.run([])
active.clear()
if worker:
    worker.join()
close_file(doc)
