//! Raw macOS CoreGraphics mouse lock & delta draining for 360-degree FPS air-strafing.

#[cfg(target_os = "macos")]
mod imp {
    #[link(name = "CoreGraphics", kind = "framework")]
    unsafe extern "C" {
        fn CGAssociateMouseAndMouseCursorPosition(connected: i32) -> i32;
        fn CGGetLastMouseDelta(delta_x: *mut i32, delta_y: *mut i32);
    }

    pub fn set_locked(locked: bool) {
        unsafe {
            let _ = CGAssociateMouseAndMouseCursorPosition(if locked { 0 } else { 1 });
            let mut dx = 0i32;
            let mut dy = 0i32;
            CGGetLastMouseDelta(&mut dx, &mut dy);
        }
    }

    pub fn drain_delta() -> (f32, f32) {
        let mut dx = 0i32;
        let mut dy = 0i32;
        unsafe {
            CGGetLastMouseDelta(&mut dx, &mut dy);
        }
        (dx as f32, dy as f32)
    }
}

#[cfg(not(target_os = "macos"))]
mod imp {
    pub fn set_locked(_locked: bool) {}

    pub fn drain_delta() -> (f32, f32) {
        (0.0, 0.0)
    }
}

pub use imp::{drain_delta, set_locked};
