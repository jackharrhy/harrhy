//! board: a tiny status board for agents, shown in one small window.
//!
//! State lives in a tab-separated file. The Board window watches that file and
//! redraws itself, so the CLI only ever edits the file.
//!
//!   A <kind> <agent> <unix seconds> <text>     one status line per agent
//!   T <agent> <text>                           one line per to-do item

use std::{
    env, fs,
    path::PathBuf,
    process::Command,
    time::{SystemTime, UNIX_EPOCH},
};

const USAGE: &str = "\
board set   <agent> <what it is doing>   working on something
board ask   <agent> <question>           needs Jack: highlighted
board done  <agent> [note]               finished
board clear <agent>                      remove the agent's status line
board todo  <agent> <text>               add an item to the agent's list
board check <agent> <n>                  item n is done: remove it
board show                               print the board
board open | quit                        show or close the window";

struct Agent {
    kind: String, // ask | set | done
    name: String,
    at: u64,
    text: String,
}

struct State {
    agents: Vec<Agent>,
    todos: Vec<(String, String)>, // (agent, text)
}

fn dir() -> PathBuf {
    let base = env::var("BOARD_DIR").unwrap_or_else(|_| format!("{}/.config/board", env::var("HOME").unwrap()));
    fs::create_dir_all(&base).expect("create board directory");
    PathBuf::from(base)
}

fn clean(s: &str) -> String {
    s.replace(['\t', '\n', '\r'], " ").trim().to_string()
}

fn now() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0)
}

fn age(at: u64) -> String {
    let s = now().saturating_sub(at);
    match s {
        0..=59 => format!("{s}s"),
        60..=3599 => format!("{}m", s / 60),
        3600..=86399 => format!("{}h", s / 3600),
        _ => format!("{}d", s / 86400),
    }
}

fn load() -> State {
    let mut state = State { agents: vec![], todos: vec![] };
    for line in fs::read_to_string(dir().join("state.tsv")).unwrap_or_default().lines() {
        let f: Vec<&str> = line.split('\t').collect();
        match f.as_slice() {
            ["A", kind, name, at, text] => state.agents.push(Agent {
                kind: kind.to_string(),
                name: name.to_string(),
                at: at.parse().unwrap_or_else(|_| now()),
                text: text.to_string(),
            }),
            ["T", agent, text] => state.todos.push((agent.to_string(), text.to_string())),
            _ => {}
        }
    }
    state
}

fn save(state: &State) {
    let mut out = String::new();
    for a in &state.agents {
        out += &format!("A\t{}\t{}\t{}\t{}\n", a.kind, a.name, a.at, a.text);
    }
    for (agent, text) in &state.todos {
        out += &format!("T\t{agent}\t{text}\n");
    }
    fs::write(dir().join("state.tsv"), out).expect("write state");
}

/// Every name that has a status line or a to-do item, status holders first.
fn names(state: &State) -> Vec<String> {
    let mut names: Vec<String> = vec![];
    for kind in ["ask", "set", "done"] {
        names.extend(state.agents.iter().filter(|a| a.kind == kind).map(|a| a.name.clone()));
    }
    for (agent, _) in &state.todos {
        if !names.contains(agent) {
            names.push(agent.clone());
        }
    }
    names
}

fn render(state: &State) -> String {
    let mut out = vec![];
    for name in names(state) {
        match state.agents.iter().find(|a| a.name == name) {
            Some(a) => {
                let (tag, word) = match a.kind.as_str() {
                    "ask" => ("[!]", "needs you"),
                    "done" => ("[x]", "done"),
                    _ => ("[*]", "working"),
                };
                out.push(format!("{tag} {name}: {word} - {} ({})", a.text, age(a.at)));
            }
            None => out.push(format!("   {name}")),
        }
        for (i, (_, text)) in state.todos.iter().filter(|(agent, _)| *agent == name).enumerate() {
            out.push(format!("   {}. {text}", i + 1));
        }
    }
    out.join("\n")
}

fn open_window() {
    let app = format!("{}/Applications/Board.app", env::var("HOME").unwrap());
    if !Command::new("open").args(["-g", &app]).status().map(|s| s.success()).unwrap_or(false) {
        eprintln!("board: could not open {app}. Run app/install.sh in the board repo.");
    }
}

fn fail(msg: &str) -> ! {
    eprintln!("board: {msg}\n\n{USAGE}");
    std::process::exit(2)
}

fn main() {
    let args: Vec<String> = env::args().skip(1).collect();
    let cmd = args.first().map(String::as_str).unwrap_or("show");
    let rest = |from: usize| clean(&args.get(from..).unwrap_or(&[]).join(" "));
    let agent = || clean(args.get(1).unwrap_or_else(|| fail("which agent?")));
    let mut state = load();

    match cmd {
        "set" | "ask" | "done" => {
            let name = agent();
            let mut text = rest(2);
            if text.is_empty() {
                if cmd != "done" {
                    fail("say what the agent is doing");
                }
                text = "done".to_string();
            }
            state.agents.retain(|a| a.name != name);
            state.agents.push(Agent { kind: cmd.to_string(), name, at: now(), text });
        }
        "clear" => {
            let name = agent();
            state.agents.retain(|a| a.name != name);
        }
        "todo" => {
            let (name, text) = (agent(), rest(2));
            if text.is_empty() {
                fail("say what the item is");
            }
            state.todos.push((name, text));
        }
        "check" => {
            let name = agent();
            let mine: Vec<usize> = (0..state.todos.len()).filter(|&i| state.todos[i].0 == name).collect();
            match args.get(2).and_then(|n| n.parse::<usize>().ok()) {
                Some(n) if n >= 1 && n <= mine.len() => drop(state.todos.remove(mine[n - 1])),
                _ => fail(&format!("{name} has {} item(s); give a number in that range", mine.len())),
            }
        }
        "show" => return println!("{}", render(&state)),
        "open" => return open_window(),
        "quit" => return drop(Command::new("pkill").args(["-x", "Board"]).status()),
        "help" | "-h" | "--help" => return println!("{USAGE}"),
        other => fail(&format!("unknown command '{other}'")),
    }
    save(&state);
}
