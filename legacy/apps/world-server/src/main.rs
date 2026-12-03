use world_server::{ServerConfig, WorldServer};

fn parse_args() -> ServerConfig {
    let mut cfg = ServerConfig::default();
    let mut args = std::env::args().skip(1);
    while let Some(arg) = args.next() {
        match arg.as_str() {
            "--udp-port" => {
                if let Some(v) = args.next().and_then(|s| s.parse().ok()) {
                    cfg.udp_port = v;
                }
            }
            "--ws-port" => {
                if let Some(v) = args.next().and_then(|s| s.parse().ok()) {
                    cfg.ws_port = v;
                }
            }
            "--http-port" => {
                if let Some(v) = args.next().and_then(|s| s.parse().ok()) {
                    cfg.http_port = v;
                }
            }
            "--map" => {
                if let Some(v) = args.next() {
                    cfg.map = v;
                }
            }
            "--mode" => {
                if let Some(v) = args.next() {
                    cfg.mode = v;
                }
            }
            "--host" | "--bind-host" => {
                if let Some(v) = args.next() {
                    cfg.bind_host = v;
                }
            }
            "--public-host" => {
                if let Some(v) = args.next() {
                    cfg.public_host = v;
                }
            }
            "--id" | "--instance-id" => {
                if let Some(v) = args.next() {
                    cfg.instance_id = v;
                }
            }
            _ => {}
        }
    }
    cfg
}

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let cfg = parse_args();
    let handle = WorldServer::start(cfg.clone()).await?;
    println!(
        "world-server running map={} mode={} udp={} ws={} http={}",
        cfg.map, cfg.mode, handle.udp_addr, handle.ws_addr, handle.http_addr
    );

    tokio::signal::ctrl_c().await?;
    println!("shutting down world-server...");
    handle.shutdown().await;
    Ok(())
}
