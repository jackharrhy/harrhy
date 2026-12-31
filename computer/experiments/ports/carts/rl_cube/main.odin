// Adapted from raylib/examples/models/models_rotating_cube.c.
package cube

import rl "vendor:raylib"
import fe "footbag:posix"
import state "footbag:checkpoint"
import le "core:encoding/endian"

import "footbag:assets"

model: rl.Model
texture: rl.Texture2D
angle: f32

@(export)
raylib_app_init :: proc "c" () {
    rl.InitWindow(480, 320, "raylib [models] - rotating cube")
    model = rl.LoadModelFromMesh(rl.GenMeshCube(1, 1, 1))
    atlas := rl.LoadImageFromMemory(".png", raw_data(assets.cube_atlas), i32(len(assets.cube_atlas)))
    w, h := f32(atlas.width)/2, f32(atlas.height)/2
    crop := rl.ImageFromImage(atlas, {0, h, w, h})
    texture = rl.LoadTextureFromImage(crop)
    rl.UnloadImage(atlas)
    rl.UnloadImage(crop)
    rl.SetMaterialTexture(&model.materials[0], .ALBEDO, texture)
    angle = 0
}

@(export)
raylib_app_tick :: proc "c" () {
    angle += 1
    camera := rl.Camera3D{
        position = {0, 3, 3},
        target = {0, 0, 0},
        up = {0, 1, 0},
        fovy = 45,
        projection = .PERSPECTIVE,
    }
    rl.BeginDrawing()
    rl.ClearBackground(rl.RAYWHITE)
    rl.BeginMode3D(camera)
    rl.DrawModelEx(model, {}, {0.5, 1, 0}, angle, {1, 1, 1}, rl.WHITE)
    rl.DrawGrid(10, 1)
    rl.EndMode3D()
    rl.EndDrawing()
}

@(export)
raylib_app_destroy :: proc "c" () {
    rl.UnloadTexture(texture)
    rl.UnloadModel(model)
}

// Rebuild the mesh and pinned texture at boot. Only angle and clock travel.
FIELDS :: [?]state.Field{{1, .F32, 1, 0}, {2, .U32, 2, 4}}
Payload :: [12]u8

@(export)
fe_cart_checkpoint :: proc "c" (out: [^]u8, cap: u32) -> i32 {
    fields := FIELDS
    p: Payload
    le.put_f32(p[:], .Little, angle)
    le.put_u64(p[4:], .Little, state.clock())
    return state.save(out, cap, fields[:], p[:])
}

@(export)
raylib_app_resume :: proc "c" (host: fe.Host) -> i32 {
    fields := FIELDS
    p: Payload
    n := state.load(host, &fields, &p)
    if n <= 0 { return n }
    rotation, _ := le.get_f32(p[:], .Little)
    time, _ := le.get_u64(p[4:], .Little)
    if !(rotation >= 0 && rotation <= 16777216) || time%5 != 0 || state.restore_clock(time) != 0 {
        return state.INVALID
    }
    angle = rotation
    return 0
}
