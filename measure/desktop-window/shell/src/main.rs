//! A window that loads a page served on this machine, and nothing else.

use tao::event::{Event, WindowEvent};
use tao::event_loop::{ControlFlow, EventLoop};
use tao::window::WindowBuilder;
use wry::WebViewBuilder;

fn main() {
    let address = std::env::args()
        .nth(1)
        .unwrap_or_else(|| "http://127.0.0.1:8080/".into());
    let event_loop = EventLoop::new();
    let window = WindowBuilder::new()
        .with_inner_size(tao::dpi::LogicalSize::new(1280.0, 800.0))
        .with_title("Probe")
        .build(&event_loop)
        .expect("window");
    #[cfg(not(target_os = "linux"))]
    let _view = WebViewBuilder::new()
        .with_url(&address)
        .build(&window)
        .expect("webview");
    #[cfg(target_os = "linux")]
    let _view = {
        use tao::platform::unix::WindowExtUnix;
        use wry::WebViewBuilderExtUnix;
        WebViewBuilder::new()
            .with_url(&address)
            .build_gtk(window.default_vbox().expect("vbox"))
            .expect("webview")
    };
    event_loop.run(move |event, _, flow| {
        *flow = ControlFlow::Wait;
        if let Event::WindowEvent {
            event: WindowEvent::CloseRequested,
            ..
        } = event
        {
            *flow = ControlFlow::Exit;
        }
    });
}
