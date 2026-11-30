//! Browser WebGPU entry point for `wv-core` + `wv-render`.
//! On native targets this crate compiles as a lightweight rlib check; on `wasm32` it exports
//! `WebViewport` via `wasm-bindgen` so `worldview` or `world` can mount the exact same renderer.

#[cfg(target_arch = "wasm32")]
mod web {
    use wasm_bindgen::prelude::*;
    use web_sys::HtmlCanvasElement;
    use wv_core::Scene;
    use wv_render::{OrbitCamera, WorldRenderer};

    #[wasm_bindgen]
    pub struct WebViewport {
        surface: wgpu::Surface<'static>,
        device: wgpu::Device,
        queue: wgpu::Queue,
        config: wgpu::SurfaceConfiguration,
        renderer: WorldRenderer,
        scene: Scene,
        camera: OrbitCamera,
        selected: Option<u32>,
    }

    #[wasm_bindgen]
    impl WebViewport {
        pub async fn create(canvas: HtmlCanvasElement) -> Result<Self, JsValue> {
            let width = canvas.width().max(1);
            let height = canvas.height().max(1);
            let mut desc = wgpu::InstanceDescriptor::new_without_display_handle();
            desc.backends = wgpu::Backends::BROWSER_WEBGPU;
            let instance = wgpu::Instance::new(desc);
            let surface = instance
                .create_surface(wgpu::SurfaceTarget::Canvas(canvas))
                .map_err(|e| JsValue::from_str(&format!("surface error: {e}")))?;
            let adapter = instance
                .request_adapter(&wgpu::RequestAdapterOptions {
                    compatible_surface: Some(&surface),
                    ..Default::default()
                })
                .await
                .map_err(|e| JsValue::from_str(&format!("adapter error: {e}")))?;
            let (device, queue) = adapter
                .request_device(&wgpu::DeviceDescriptor::default())
                .await
                .map_err(|e| JsValue::from_str(&format!("device error: {e}")))?;

            let caps = surface.get_capabilities(&adapter);
            let format = caps
                .formats
                .iter()
                .copied()
                .find(|f| f.is_srgb())
                .unwrap_or(caps.formats[0]);
            let config = wgpu::SurfaceConfiguration {
                usage: wgpu::TextureUsages::RENDER_ATTACHMENT,
                format,
                color_space: wgpu::SurfaceColorSpace::Auto,
                width,
                height,
                present_mode: wgpu::PresentMode::Fifo,
                alpha_mode: caps.alpha_modes[0],
                view_formats: vec![],
                desired_maximum_frame_latency: 2,
            };
            surface.configure(&device, &config);

            let scene = Scene::qeii_starter_slice();
            let mut renderer = WorldRenderer::new(&device, format);
            renderer.upload_mesh(&device, &scene.build_mesh(None, true, true));

            Ok(Self {
                surface,
                device,
                queue,
                config,
                renderer,
                scene,
                camera: OrbitCamera::default(),
                selected: None,
            })
        }

        pub fn resize(&mut self, width: u32, height: u32) {
            self.config.width = width.max(1);
            self.config.height = height.max(1);
            self.surface.configure(&self.device, &self.config);
        }

        pub fn orbit(&mut self, dx: f32, dy: f32) {
            self.camera.orbit(dx, dy);
        }

        pub fn zoom(&mut self, delta: f32) {
            self.camera.zoom(delta);
        }

        pub fn pick(&mut self, u: f32, v: f32) -> i32 {
            let aspect = self.config.width as f32 / self.config.height.max(1) as f32;
            let ray = self.camera.screen_ray(u, v, aspect);
            self.selected = self.scene.pick_building(ray).map(|h| h.building_id);
            self.renderer.upload_mesh(
                &self.device,
                &self.scene.build_mesh(self.selected, true, true),
            );
            self.selected.map_or(-1, |id| id as i32)
        }

        pub fn render(&mut self) -> Result<(), JsValue> {
            let frame = match self.surface.get_current_texture() {
                wgpu::CurrentSurfaceTexture::Success(t)
                | wgpu::CurrentSurfaceTexture::Suboptimal(t) => t,
                _ => return Ok(()),
            };
            let view = frame
                .texture
                .create_view(&wgpu::TextureViewDescriptor::default());
            let mut encoder = self
                .device
                .create_command_encoder(&wgpu::CommandEncoderDescriptor {
                    label: Some("wv-wasm-encoder"),
                });
            self.renderer.render(
                &self.device,
                &self.queue,
                &mut encoder,
                &view,
                (self.config.width, self.config.height),
                &self.camera,
            );
            self.queue.submit(std::iter::once(encoder.finish()));
            self.queue.present(frame);
            Ok(())
        }

        pub fn export_shell_map(&self) -> String {
            self.scene.emit_shell_map()
        }
    }
}
