//! Servers that misbehave: missing bytes, no renames, lists without an end.

use std::io::Cursor;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use mobarust_ftp::{FtpError, FtpSecurity, FtpServer, FtpServerOptions};
use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::oneshot;

const CLAIMED: usize = 1000;
const SENT: usize = 400;

type Log = Arc<Mutex<Vec<String>>>;

/// Says every file has `CLAIMED` bytes and sends only `SENT` of them. It lets a
/// file be moved away once, and refuses every other rename.
async fn strange_server(control: TcpStream, log: Log) {
    let mut control = BufReader::new(control);
    control.write_all(b"220 ready\r\n").await.unwrap();
    let mut data = None;
    let mut line = String::new();
    while control.read_line(&mut line).await.unwrap_or(0) > 0 {
        let command = line.split_whitespace().next().unwrap_or("").to_uppercase();
        log.lock().unwrap().push(line.trim_end().to_owned());
        let argument = line.trim_end().split_once(' ').map_or("", |(_, rest)| rest);
        let aside = argument.ends_with(".old");
        line.clear();
        let answer = match command.as_str() {
            "USER" => "331 password".to_owned(),
            "PASS" => "230 signed in".to_owned(),
            "PWD" => "257 \"/home/lab\"".to_owned(),
            "RNFR" => "350 go on".to_owned(),
            "RNTO" if !aside => "550 no".to_owned(),
            "RNTO" => "250 moved".to_owned(),
            "FEAT" => "211-Features\r\n SIZE\r\n211 End".to_owned(),
            "SIZE" => format!("213 {CLAIMED}"),
            "PASV" | "EPSV" => {
                let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
                let port = listener.local_addr().unwrap().port();
                data = Some(listener);
                if command == "PASV" {
                    format!("227 Passive (127,0,0,1,{},{})", port / 256, port % 256)
                } else {
                    format!("229 Passive (|||{port}|)")
                }
            }
            "LIST" => {
                control.write_all(b"150 starting\r\n").await.unwrap();
                let (mut stream, _) = data.take().unwrap().accept().await.unwrap();
                while stream.write_all(&[b'x'; 65536]).await.is_ok() {}
                "226 done".to_owned()
            }
            "RETR" | "STOR" => {
                control.write_all(b"150 starting\r\n").await.unwrap();
                let (mut stream, _) = data.take().unwrap().accept().await.unwrap();
                if command == "RETR" {
                    stream.write_all(&[7; SENT]).await.unwrap();
                } else {
                    stream.read_to_end(&mut Vec::new()).await.unwrap();
                }
                drop(stream);
                "226 done".to_owned()
            }
            _ => "200 fine".to_owned(),
        };
        let answer = format!("{answer}\r\n");
        if control.write_all(answer.as_bytes()).await.is_err() {
            return;
        }
    }
}

async fn connected() -> (Arc<FtpServer>, Log) {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = listener.local_addr().unwrap().port();
    let log = Log::default();
    let written = Arc::clone(&log);
    tokio::spawn(async move {
        while let Ok((control, _)) = listener.accept().await {
            tokio::spawn(strange_server(control, Arc::clone(&written)));
        }
    });
    let server = FtpServer::connect(FtpServerOptions {
        host: "127.0.0.1".into(),
        port,
        username: "lab".into(),
        password: "any".to_owned().into(),
        security: FtpSecurity::None,
        trusted_certificate: None,
        connect_timeout: Duration::from_secs(5),
    })
    .await
    .unwrap();
    (server, log)
}

#[tokio::test]
async fn paths_stay_the_same_after_the_server_changed_the_folder() {
    let (server, log) = connected().await;
    let files = server.files().await.unwrap();
    assert_eq!(files.full_path("proj").await.unwrap(), "/home/lab");
    files.create_dir("./proj/sub").await.unwrap();
    let log = log.lock().unwrap();
    assert!(log.contains(&"CWD /home/lab/proj".into()), "{log:?}");
    assert!(log.contains(&"MKD /home/lab/proj/sub".into()), "{log:?}");
}

#[tokio::test]
async fn a_half_replaced_file_names_both_copies() {
    let (server, _) = connected().await;
    let files = server.files().await.unwrap();
    let result = files.promote("/a.part", "/a", true).await;
    assert!(
        matches!(&result, Err(FtpError::HalfReplaced { old, new }) if old == "/a.part.old" && new == "/a.part"),
        "{result:?}"
    );
}

#[tokio::test]
async fn a_list_without_an_end_is_stopped() {
    let (server, _) = connected().await;
    let files = server.files().await.unwrap();
    let result = files.read_dir("/").await;
    assert!(
        matches!(result, Err(FtpError::TooManyEntries)),
        "{result:?}"
    );
}

#[tokio::test]
async fn missing_bytes_are_an_error_although_the_server_reports_success() {
    let (server, _) = connected().await;
    let files = server.files().await.unwrap();
    let (_keep, mut never) = oneshot::channel();

    let mut copy = Vec::new();
    let result = files.download("/a", &mut copy, &mut never, |_| {}).await;
    assert!(
        matches!(
            result,
            Err(FtpError::Incomplete {
                copied: 400,
                expected: 1000
            })
        ),
        "{result:?}"
    );

    // The same connection stays usable.
    let mut source = Cursor::new(vec![1; 1500]);
    let result = files.upload(&mut source, "/a", &mut never, |_| {}).await;
    assert!(
        matches!(
            result,
            Err(FtpError::Incomplete {
                copied: 1000,
                expected: 1500
            })
        ),
        "{result:?}"
    );
}
