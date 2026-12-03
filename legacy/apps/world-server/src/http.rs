//! Minimal async HTTP/1.1 JSON server for `/health`, `/instances`, and `/telemetry`.

use serde::Serialize;
use std::sync::{Arc, RwLock};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::watch;
use wv_net::server_sim::TelemetrySnapshot;

#[derive(Clone, Debug, Serialize)]
pub struct HealthResponse {
    pub ok: bool,
    pub status: String,
    pub uptime_s: f64,
    pub tick_hz: u16,
    pub players: usize,
    pub bots: usize,
    pub map: String,
    pub instances: usize,
}

#[derive(Clone, Debug, Serialize)]
pub struct FleetInstance {
    pub id: String,
    pub role: String,
    pub map: String,
    pub mode: String,
    pub port: u16,
    pub ws_port: u16,
    pub pid: u32,
    pub status: String,
    pub always_on: bool,
    pub players: usize,
    pub bots: usize,
    pub round_state: String,
    pub uptime_s: f64,
    pub idle_s: f64,
    pub rss_mb: f64,
    pub restarts: u32,
}

#[derive(Clone, Debug, Serialize)]
pub struct InstancesResponse {
    pub ok: bool,
    pub public_host: String,
    pub public_port: u16,
    pub ws_port: u16,
    pub instances: Vec<FleetInstance>,
}

#[derive(Clone, Debug)]
pub struct SharedHttpState {
    pub health: HealthResponse,
    pub instances: InstancesResponse,
    pub telemetry: TelemetrySnapshot,
}

pub async fn serve_http(
    listener: TcpListener,
    state: Arc<RwLock<SharedHttpState>>,
    mut shutdown_rx: watch::Receiver<bool>,
) {
    loop {
        tokio::select! {
            biased;
            _ = shutdown_rx.changed() => {
                if *shutdown_rx.borrow() {
                    break;
                }
            }
            accepted = listener.accept() => {
                let Ok((stream, _)) = accepted else {
                    break;
                };
                let state = Arc::clone(&state);
                tokio::spawn(async move {
                    let _ = handle_conn(stream, state).await;
                });
            }
        }
    }
}

async fn write_json_response(
    stream: &mut TcpStream,
    status_line: &str,
    extra_headers: &str,
    body: &str,
) -> Result<(), std::io::Error> {
    let header = format!(
        "HTTP/1.1 {status_line}\r\n\
         Content-Type: application/json; charset=utf-8\r\n\
         Access-Control-Allow-Origin: *\r\n\
         Access-Control-Allow-Methods: GET, OPTIONS\r\n\
         Access-Control-Allow-Headers: Content-Type\r\n\
         Cache-Control: no-store\r\n\
         {extra_headers}\
         Content-Length: {}\r\n\
         Connection: close\r\n\r\n",
        body.len()
    );
    stream.write_all(header.as_bytes()).await?;
    stream.write_all(body.as_bytes()).await?;
    Ok(())
}

async fn handle_conn(
    mut stream: TcpStream,
    state: Arc<RwLock<SharedHttpState>>,
) -> Result<(), std::io::Error> {
    let mut buf = [0u8; 4096];
    let mut total = 0usize;
    let mut header_complete = false;
    let read_result = tokio::time::timeout(std::time::Duration::from_secs(5), async {
        loop {
            let n = stream.read(&mut buf[total..]).await?;
            if n == 0 {
                break;
            }
            total += n;
            if buf[..total].windows(4).any(|w| w == b"\r\n\r\n") {
                header_complete = true;
                break;
            }
            if total >= buf.len() {
                break;
            }
        }
        Ok::<(), std::io::Error>(())
    })
    .await;

    match read_result {
        Ok(Ok(())) => {}
        Ok(Err(e)) => return Err(e),
        Err(_) => {
            let _ = write_json_response(
                &mut stream,
                "408 Request Timeout",
                "",
                r#"{"ok":false,"error":"request timeout"}"#,
            )
            .await;
            return Ok(());
        }
    }

    if !header_complete {
        write_json_response(
            &mut stream,
            "400 Bad Request",
            "",
            r#"{"ok":false,"error":"incomplete http request"}"#,
        )
        .await?;
        return Ok(());
    }

    let req = String::from_utf8_lossy(&buf[..total]);
    let first_line = req.lines().next().unwrap_or("");
    let mut parts = first_line.split_whitespace();
    let (Some(method), Some(raw_path)) = (parts.next(), parts.next()) else {
        write_json_response(
            &mut stream,
            "400 Bad Request",
            "",
            r#"{"ok":false,"error":"malformed request line"}"#,
        )
        .await?;
        return Ok(());
    };
    let path = raw_path.split('?').next().unwrap_or("/");

    if method.eq_ignore_ascii_case("OPTIONS") {
        let resp = "HTTP/1.1 204 No Content\r\n\
             Access-Control-Allow-Origin: *\r\n\
             Access-Control-Allow-Methods: GET, OPTIONS\r\n\
             Access-Control-Allow-Headers: Content-Type\r\n\
             Cache-Control: no-store\r\n\
             Content-Length: 0\r\n\
             Connection: close\r\n\r\n";
        stream.write_all(resp.as_bytes()).await?;
        return Ok(());
    }

    if !method.eq_ignore_ascii_case("GET") {
        write_json_response(
            &mut stream,
            "405 Method Not Allowed",
            "Allow: GET, OPTIONS\r\n",
            r#"{"ok":false,"error":"method not allowed"}"#,
        )
        .await?;
        return Ok(());
    }

    let (status_line, body) = {
        let guard = state.read().unwrap();
        match path {
            "/health" => (
                "200 OK",
                serde_json::to_string(&guard.health).unwrap_or_else(|_| "{}".to_string()),
            ),
            "/instances" => (
                "200 OK",
                serde_json::to_string(&guard.instances).unwrap_or_else(|_| "{}".to_string()),
            ),
            "/telemetry" => (
                "200 OK",
                serde_json::to_string(&guard.telemetry).unwrap_or_else(|_| "{}".to_string()),
            ),
            _ => (
                "404 Not Found",
                r#"{"ok":false,"error":"not found"}"#.to_string(),
            ),
        }
    };

    write_json_response(&mut stream, status_line, "", &body).await
}
