//! Apple XDR / EDR headroom query and `CAMetalLayer` EDR configuration.
//! Compiles safely on macOS, other desktop platforms, and `wasm32-unknown-unknown`.

use raw_window_handle::RawWindowHandle;

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct EdrCapabilities {
    pub max_headroom: f32,
    pub supported: bool,
}

impl Default for EdrCapabilities {
    fn default() -> Self {
        Self {
            max_headroom: 1.0,
            supported: false,
        }
    }
}

/// Queries `NSScreen.maximumExtendedDynamicRangeColorComponentValue` for the window's screen
/// on macOS, returning `EdrCapabilities { max_headroom: 1.0, supported: false }` on SDR,
/// headless, or non-macOS targets.
pub fn query_macos_edr_headroom(handle: Option<RawWindowHandle>) -> EdrCapabilities {
    #[cfg(target_os = "macos")]
    {
        macos::query_edr_headroom(handle)
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = handle;
        EdrCapabilities::default()
    }
}

/// Configures `CAMetalLayer.wantsExtendedDynamicRangeContent` on macOS when the provided
/// `RawWindowHandle` is an `AppKit` view backed by (or hosting) a `CAMetalLayer`.
pub fn configure_metal_layer_edr(handle: Option<RawWindowHandle>, enable_edr: bool) -> bool {
    #[cfg(target_os = "macos")]
    {
        macos::configure_metal_layer_edr(handle, enable_edr)
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (handle, enable_edr);
        false
    }
}

#[cfg(target_os = "macos")]
mod macos {
    use super::EdrCapabilities;
    use objc2::msg_send;
    use objc2::runtime::{AnyClass, AnyObject, Bool};
    use raw_window_handle::RawWindowHandle;

    pub fn query_edr_headroom(handle: Option<RawWindowHandle>) -> EdrCapabilities {
        let Some(RawWindowHandle::AppKit(appkit)) = handle else {
            return EdrCapabilities::default();
        };
        let ns_view = appkit.ns_view.as_ptr() as *mut AnyObject;
        if ns_view.is_null() {
            return EdrCapabilities::default();
        }
        // SAFETY: `RawWindowHandle::AppKit` carries a live `NSView *` on the AppKit main thread.
        unsafe {
            let window: *mut AnyObject = msg_send![ns_view, window];
            let screen: *mut AnyObject = if !window.is_null() {
                msg_send![window, screen]
            } else {
                std::ptr::null_mut()
            };
            let screen = if !screen.is_null() {
                screen
            } else if let Some(ns_screen_cls) = AnyClass::get(c"NSScreen") {
                msg_send![ns_screen_cls, mainScreen]
            } else {
                std::ptr::null_mut()
            };
            if screen.is_null() {
                return EdrCapabilities::default();
            }
            let raw: f64 = msg_send![screen, maximumExtendedDynamicRangeColorComponentValue];
            if raw.is_finite() && raw > 1.0 {
                EdrCapabilities {
                    max_headroom: raw as f32,
                    supported: true,
                }
            } else {
                EdrCapabilities::default()
            }
        }
    }

    pub fn configure_metal_layer_edr(handle: Option<RawWindowHandle>, enable_edr: bool) -> bool {
        let Some(RawWindowHandle::AppKit(appkit)) = handle else {
            return false;
        };
        let ns_view = appkit.ns_view.as_ptr() as *mut AnyObject;
        if ns_view.is_null() {
            return false;
        }
        let Some(metal_layer_cls) = AnyClass::get(c"CAMetalLayer") else {
            return false;
        };
        // SAFETY: `ns_view` is an `NSView *`; we verify `isKindOfClass:` before sending
        // `CAMetalLayer`-specific selectors.
        unsafe {
            let root_layer: *mut AnyObject = msg_send![ns_view, layer];
            if root_layer.is_null() {
                return false;
            }
            if set_if_metal_layer(root_layer, metal_layer_cls, enable_edr) {
                return true;
            }
            let sublayers: *mut AnyObject = msg_send![root_layer, sublayers];
            if sublayers.is_null() {
                return false;
            }
            let count: usize = msg_send![sublayers, count];
            let mut configured = false;
            for i in 0..count {
                let sub: *mut AnyObject = msg_send![sublayers, objectAtIndex: i];
                if !sub.is_null() && set_if_metal_layer(sub, metal_layer_cls, enable_edr) {
                    configured = true;
                }
            }
            configured
        }
    }

    unsafe fn set_if_metal_layer(
        layer: *mut AnyObject,
        metal_layer_cls: &AnyClass,
        enable_edr: bool,
    ) -> bool {
        let is_metal: Bool = unsafe { msg_send![layer, isKindOfClass: metal_layer_cls] };
        if !is_metal.as_bool() {
            return false;
        }
        let _: () = unsafe {
            msg_send![layer, setWantsExtendedDynamicRangeContent: Bool::new(enable_edr)]
        };
        true
    }
}
