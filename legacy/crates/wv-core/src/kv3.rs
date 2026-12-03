//! Source 2 KV3-style human-readable text parser and deterministic pretty-printer.
//!
//! Zero-dependency, pure Rust, WASM-safe.
//!
//! Syntax:
//! ```text
//! // world format:map version:1
//! {
//!     name = "hall"
//!     pos = vec3(0, 128, 64)
//!     tint = color(#ffd29c)
//!     list = [1, 2, 3,]
//! }
//! ```

use std::fmt;

/// Parsed KV3 document including optional `// world format:<fmt> version:<ver>` header.
#[derive(Clone, Debug, PartialEq)]
pub struct KvDocument {
    pub format: String,
    pub version: u16,
    pub root: KvValue,
}

impl KvDocument {
    pub fn new(format: impl Into<String>, version: u16, root: KvValue) -> Self {
        Self {
            format: format.into(),
            version,
            root,
        }
    }

    pub fn parse(src: &str) -> Result<Self, KvError> {
        parse_document(src)
    }

    pub fn to_kv3_string(&self) -> String {
        pretty_print_document(self)
    }
}

/// Dynamic KV3 value tree preserving deterministic field insertion order in objects.
#[derive(Clone, Debug, PartialEq)]
pub enum KvValue {
    Null,
    Bool(bool),
    Int(i64),
    Float(f64),
    Str(String),
    Vec3([f32; 3]),
    Color([f32; 4]),
    Array(Vec<KvValue>),
    Object(Vec<(String, KvValue)>),
}

impl KvValue {
    pub fn object(entries: Vec<(impl Into<String>, KvValue)>) -> Self {
        Self::Object(entries.into_iter().map(|(k, v)| (k.into(), v)).collect())
    }

    pub fn get(&self, key: &str) -> Option<&KvValue> {
        match self {
            Self::Object(entries) => entries.iter().rev().find(|(k, _)| k == key).map(|(_, v)| v),
            _ => None,
        }
    }

    pub fn as_bool(&self) -> Option<bool> {
        match self {
            Self::Bool(b) => Some(*b),
            _ => None,
        }
    }

    pub fn as_i64(&self) -> Option<i64> {
        match self {
            Self::Int(i) => Some(*i),
            _ => None,
        }
    }

    pub fn as_f64(&self) -> Option<f64> {
        match self {
            Self::Float(f) => Some(*f),
            Self::Int(i) => Some(*i as f64),
            _ => None,
        }
    }

    pub fn as_f32(&self) -> Option<f32> {
        self.as_f64().map(|f| f as f32)
    }

    pub fn as_str(&self) -> Option<&str> {
        match self {
            Self::Str(s) => Some(s.as_str()),
            _ => None,
        }
    }

    pub fn as_vec3(&self) -> Option<[f32; 3]> {
        match self {
            Self::Vec3(v) => Some(*v),
            _ => None,
        }
    }

    pub fn as_color(&self) -> Option<[f32; 4]> {
        match self {
            Self::Color(c) => Some(*c),
            _ => None,
        }
    }

    pub fn as_color_rgb(&self) -> Option<[f32; 3]> {
        match self {
            Self::Color(c) => Some([c[0], c[1], c[2]]),
            Self::Vec3(v) => Some(*v),
            _ => None,
        }
    }

    pub fn as_array(&self) -> Option<&[KvValue]> {
        match self {
            Self::Array(arr) => Some(arr.as_slice()),
            _ => None,
        }
    }

    pub fn as_object(&self) -> Option<&[(String, KvValue)]> {
        match self {
            Self::Object(obj) => Some(obj.as_slice()),
            _ => None,
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct KvError {
    pub message: String,
    pub offset: usize,
}

impl KvError {
    fn new(offset: usize, message: impl Into<String>) -> Self {
        Self {
            message: message.into(),
            offset,
        }
    }
}

impl fmt::Display for KvError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "KV3 parse error at byte {}: {}", self.offset, self.message)
    }
}

impl std::error::Error for KvError {}

/// Parses a KV3 document including optional `// world format:<fmt> version:<ver>` header.
pub fn parse_document(src: &str) -> Result<KvDocument, KvError> {
    let mut format = String::new();
    let mut version: u16 = 1;

    for line in src.lines().take(4) {
        let trimmed = line.trim();
        if let Some(rest) = trimmed.strip_prefix("//") {
            let tokens: Vec<&str> = rest.split_whitespace().collect();
            if tokens.first().copied() == Some("world") {
                for tok in &tokens[1..] {
                    if let Some(f) = tok.strip_prefix("format:") {
                        format = f.to_string();
                    } else if let Some(v) = tok.strip_prefix("version:")
                        && let Ok(parsed) = v.parse::<u16>()
                    {
                        version = parsed;
                    }
                }
                break;
            }
        }
    }

    let root = parse_value(src)?;
    Ok(KvDocument {
        format,
        version,
        root,
    })
}

/// Parses a single KV3 value (ignoring leading/trailing whitespace and comments).
pub fn parse_value(src: &str) -> Result<KvValue, KvError> {
    let mut parser = Parser::new(src);
    parser.skip_ws_and_comments();
    let val = parser.parse_value()?;
    parser.skip_ws_and_comments();
    if parser.pos < parser.bytes.len() {
        return Err(KvError::new(
            parser.pos,
            format!(
                "unexpected trailing character '{}'",
                parser.peek_char().unwrap_or('?')
            ),
        ));
    }
    Ok(val)
}

/// Pretty-prints a full `KvDocument` with `// world format:<fmt> version:<ver>` header.
pub fn pretty_print_document(doc: &KvDocument) -> String {
    let mut out = String::with_capacity(512);
    if !doc.format.is_empty() {
        out.push_str(&format!(
            "// world format:{} version:{}\n",
            doc.format, doc.version
        ));
    }
    emit_value(&mut out, &doc.root, 0);
    out.push('\n');
    out
}

/// Pretty-prints a standalone `KvValue`.
pub fn pretty_print_value(val: &KvValue) -> String {
    let mut out = String::with_capacity(256);
    emit_value(&mut out, val, 0);
    out
}

// --- Pretty-printer ---

fn emit_value(out: &mut String, val: &KvValue, indent: usize) {
    match val {
        KvValue::Null => out.push_str("null"),
        KvValue::Bool(b) => out.push_str(if *b { "true" } else { "false" }),
        KvValue::Int(i) => out.push_str(&i.to_string()),
        KvValue::Float(f) => emit_float64(out, *f),
        KvValue::Str(s) => emit_quoted_string(out, s),
        KvValue::Vec3(v) => {
            out.push_str("vec3(");
            emit_compact_f32(out, v[0]);
            out.push_str(", ");
            emit_compact_f32(out, v[1]);
            out.push_str(", ");
            emit_compact_f32(out, v[2]);
            out.push(')');
        }
        KvValue::Color(c) => emit_color(out, *c),
        KvValue::Array(items) => {
            if items.is_empty() {
                out.push_str("[]");
                return;
            }
            let all_simple = items.len() <= 8
                && items
                    .iter()
                    .all(|v| !matches!(v, KvValue::Array(_) | KvValue::Object(_)));
            if all_simple {
                out.push('[');
                for (i, item) in items.iter().enumerate() {
                    if i > 0 {
                        out.push_str(", ");
                    }
                    emit_value(out, item, indent);
                }
                out.push(']');
                return;
            }
            out.push_str("[\n");
            for item in items {
                push_indent(out, indent + 1);
                if let KvValue::Object(entries) = item
                    && is_compact_object(entries)
                {
                    emit_compact_object(out, entries);
                } else {
                    emit_value(out, item, indent + 1);
                }
                out.push('\n');
            }
            push_indent(out, indent);
            out.push(']');
        }
        KvValue::Object(entries) => {
            if entries.is_empty() {
                out.push_str("{}");
                return;
            }
            out.push_str("{\n");
            for (k, v) in entries {
                push_indent(out, indent + 1);
                emit_key(out, k);
                out.push_str(" = ");
                emit_value(out, v, indent + 1);
                out.push('\n');
            }
            push_indent(out, indent);
            out.push('}');
        }
    }
}

fn push_indent(out: &mut String, indent: usize) {
    for _ in 0..indent {
        out.push('\t');
    }
}

fn is_compact_object(entries: &[(String, KvValue)]) -> bool {
    if entries.len() > 8 {
        return false;
    }
    entries.iter().all(|(_, v)| match v {
        KvValue::Object(_) => false,
        KvValue::Array(a) => a.len() <= 4 && a.iter().all(|x| !matches!(x, KvValue::Object(_) | KvValue::Array(_))),
        _ => true,
    })
}

fn emit_compact_object(out: &mut String, entries: &[(String, KvValue)]) {
    out.push_str("{ ");
    for (i, (k, v)) in entries.iter().enumerate() {
        if i > 0 {
            out.push(' ');
        }
        emit_key(out, k);
        out.push_str(" = ");
        emit_value(out, v, 0);
    }
    out.push_str(" }");
}

fn emit_key(out: &mut String, key: &str) {
    if is_valid_ident(key) {
        out.push_str(key);
    } else {
        emit_quoted_string(out, key);
    }
}

fn is_valid_ident(s: &str) -> bool {
    let mut chars = s.chars();
    let Some(first) = chars.next() else {
        return false;
    };
    if !(first.is_ascii_alphabetic() || first == '_') {
        return false;
    }
    chars.all(|c| c.is_ascii_alphanumeric() || c == '_')
}

fn emit_quoted_string(out: &mut String, s: &str) {
    out.push('"');
    for ch in s.chars() {
        match ch {
            '\\' => out.push_str("\\\\"),
            '"' => out.push_str("\\\""),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            other => out.push(other),
        }
    }
    out.push('"');
}

fn emit_float64(out: &mut String, f: f64) {
    if !f.is_finite() {
        out.push_str("0.0");
        return;
    }
    let clean = if f.abs() < 1e-12 { 0.0 } else { f };
    let rounded = (clean * 10_000.0).round() / 10_000.0;
    if (rounded - rounded.round()).abs() < 1e-9 && rounded.abs() < 1e12 {
        out.push_str(&format!("{:.1}", rounded));
    } else {
        let s = format!("{:.4}", rounded);
        let trimmed = s.trim_end_matches('0');
        if trimmed.ends_with('.') {
            out.push_str(trimmed);
            out.push('0');
        } else {
            out.push_str(trimmed);
        }
    }
}

fn emit_compact_f32(out: &mut String, f: f32) {
    if !f.is_finite() {
        out.push('0');
        return;
    }
    let clean = if f.abs() < 1e-6 { 0.0 } else { f };
    let rounded = (clean * 1000.0).round() / 1000.0;
    if (rounded - rounded.round()).abs() < 1e-5 && rounded.abs() < 1e7 {
        out.push_str(&format!("{}", rounded.round() as i64));
    } else {
        let s = format!("{:.3}", rounded);
        let trimmed = s.trim_end_matches('0').trim_end_matches('.');
        out.push_str(trimmed);
    }
}

fn emit_color(out: &mut String, c: [f32; 4]) {
    let in_unit = c.iter().all(|&x| (0.0..=1.0).contains(&x));
    if in_unit {
        let r = (c[0] * 255.0).round().clamp(0.0, 255.0) as u8;
        let g = (c[1] * 255.0).round().clamp(0.0, 255.0) as u8;
        let b = (c[2] * 255.0).round().clamp(0.0, 255.0) as u8;
        let a = (c[3] * 255.0).round().clamp(0.0, 255.0) as u8;
        if a == 255 {
            out.push_str(&format!("color(#{r:02x}{g:02x}{b:02x})"));
        } else {
            out.push_str(&format!("color(#{r:02x}{g:02x}{b:02x}{a:02x})"));
        }
    } else {
        // HDR color values > 1.0 use numeric constructor to preserve precision.
        out.push_str("color(");
        emit_compact_f32(out, c[0]);
        out.push_str(", ");
        emit_compact_f32(out, c[1]);
        out.push_str(", ");
        emit_compact_f32(out, c[2]);
        if (c[3] - 1.0).abs() > 1e-4 {
            out.push_str(", ");
            emit_compact_f32(out, c[3]);
        }
        out.push(')');
    }
}

// --- Recursive-Descent Parser ---

struct Parser<'a> {
    src: &'a str,
    bytes: &'a [u8],
    pos: usize,
}

impl<'a> Parser<'a> {
    fn new(src: &'a str) -> Self {
        Self {
            src,
            bytes: src.as_bytes(),
            pos: 0,
        }
    }

    fn peek(&self) -> Option<u8> {
        self.bytes.get(self.pos).copied()
    }

    fn peek_char(&self) -> Option<char> {
        self.src[self.pos..].chars().next()
    }

    fn skip_ws_and_comments(&mut self) {
        while self.pos < self.bytes.len() {
            let b = self.bytes[self.pos];
            if matches!(b, b' ' | b'\t' | b'\n' | b'\r' | b',') {
                self.pos += 1;
            } else if b == b'/' && self.pos + 1 < self.bytes.len() {
                let next = self.bytes[self.pos + 1];
                if next == b'/' {
                    self.pos += 2;
                    while self.pos < self.bytes.len() && self.bytes[self.pos] != b'\n' {
                        self.pos += 1;
                    }
                } else if next == b'*' {
                    self.pos += 2;
                    while self.pos + 1 < self.bytes.len()
                        && !(self.bytes[self.pos] == b'*' && self.bytes[self.pos + 1] == b'/')
                    {
                        self.pos += 1;
                    }
                    self.pos = (self.pos + 2).min(self.bytes.len());
                } else {
                    break;
                }
            } else {
                break;
            }
        }
    }

    fn parse_value(&mut self) -> Result<KvValue, KvError> {
        self.skip_ws_and_comments();
        let Some(b) = self.peek() else {
            return Err(KvError::new(self.pos, "unexpected end of input"));
        };
        match b {
            b'{' => self.parse_object(),
            b'[' => self.parse_array(),
            b'"' => self.parse_string().map(KvValue::Str),
            b'-' | b'0'..=b'9' => self.parse_number(),
            _ => {
                let start = self.pos;
                let word = self.parse_ident();
                match word {
                    "true" => Ok(KvValue::Bool(true)),
                    "false" => Ok(KvValue::Bool(false)),
                    "null" => Ok(KvValue::Null),
                    "vec3" => self.parse_vec3(),
                    "color" => self.parse_color(),
                    "" => Err(KvError::new(
                        start,
                        format!(
                            "unexpected character '{}'",
                            self.peek_char().unwrap_or('?')
                        ),
                    )),
                    other => Err(KvError::new(
                        start,
                        format!("unexpected identifier '{other}'"),
                    )),
                }
            }
        }
    }

    fn parse_object(&mut self) -> Result<KvValue, KvError> {
        let open_pos = self.pos;
        self.pos += 1; // '{'
        let mut entries = Vec::new();
        loop {
            self.skip_ws_and_comments();
            let Some(b) = self.peek() else {
                return Err(KvError::new(open_pos, "unterminated object '{'"));
            };
            if b == b'}' {
                self.pos += 1;
                return Ok(KvValue::Object(entries));
            }
            let key = if b == b'"' {
                self.parse_string()?
            } else {
                let k = self.parse_ident().to_string();
                if k.is_empty() {
                    return Err(KvError::new(self.pos, "expected object key"));
                }
                k
            };
            self.skip_ws_and_comments();
            match self.peek() {
                Some(b'=') | Some(b':') => self.pos += 1,
                _ => {
                    return Err(KvError::new(
                        self.pos,
                        format!("expected '=' or ':' after key '{key}'"),
                    ));
                }
            }
            let val = self.parse_value()?;
            entries.push((key, val));
        }
    }

    fn parse_array(&mut self) -> Result<KvValue, KvError> {
        let open_pos = self.pos;
        self.pos += 1; // '['
        let mut items = Vec::new();
        loop {
            self.skip_ws_and_comments();
            let Some(b) = self.peek() else {
                return Err(KvError::new(open_pos, "unterminated array '['"));
            };
            if b == b']' {
                self.pos += 1;
                return Ok(KvValue::Array(items));
            }
            items.push(self.parse_value()?);
        }
    }

    fn parse_string(&mut self) -> Result<String, KvError> {
        let open_pos = self.pos;
        self.pos += 1; // opening '"'
        let mut out = String::new();
        while self.pos < self.bytes.len() {
            let b = self.bytes[self.pos];
            if b == b'"' {
                self.pos += 1;
                return Ok(out);
            }
            if b == b'\\' {
                self.pos += 1;
                let Some(esc) = self.peek() else {
                    return Err(KvError::new(open_pos, "unterminated escape in string"));
                };
                match esc {
                    b'n' => out.push('\n'),
                    b't' => out.push('\t'),
                    b'r' => out.push('\r'),
                    b'"' => out.push('"'),
                    b'\\' => out.push('\\'),
                    other => out.push(other as char),
                }
                self.pos += 1;
            } else {
                let ch = self.src[self.pos..].chars().next().unwrap();
                out.push(ch);
                self.pos += ch.len_utf8();
            }
        }
        Err(KvError::new(open_pos, "unterminated string literal"))
    }

    fn parse_number(&mut self) -> Result<KvValue, KvError> {
        let start = self.pos;
        let mut is_float = false;
        if self.peek() == Some(b'-') {
            self.pos += 1;
        }
        while self.pos < self.bytes.len() {
            let b = self.bytes[self.pos];
            if b.is_ascii_digit() {
                self.pos += 1;
            } else if matches!(b, b'.' | b'e' | b'E')
                || (matches!(b, b'+' | b'-')
                    && self.pos > start
                    && matches!(self.bytes[self.pos - 1], b'e' | b'E'))
            {
                is_float = true;
                self.pos += 1;
            } else {
                break;
            }
        }
        let tok = &self.src[start..self.pos];
        if is_float {
            let f: f64 = tok
                .parse()
                .map_err(|_| KvError::new(start, format!("invalid float '{tok}'")))?;
            Ok(KvValue::Float(f))
        } else {
            let i: i64 = tok
                .parse()
                .map_err(|_| KvError::new(start, format!("invalid integer '{tok}'")))?;
            Ok(KvValue::Int(i))
        }
    }

    fn parse_ident(&mut self) -> &'a str {
        let start = self.pos;
        while self.pos < self.bytes.len() {
            let b = self.bytes[self.pos];
            if b.is_ascii_alphanumeric() || b == b'_' || b == b'-' {
                self.pos += 1;
            } else {
                break;
            }
        }
        &self.src[start..self.pos]
    }

    fn parse_vec3(&mut self) -> Result<KvValue, KvError> {
        self.skip_ws_and_comments();
        if self.peek() != Some(b'(') {
            return Err(KvError::new(self.pos, "expected '(' after vec3"));
        }
        self.pos += 1;
        let mut nums = [0.0f32; 3];
        for slot in &mut nums {
            self.skip_ws_and_comments();
            let val = self.parse_number()?;
            *slot = val
                .as_f32()
                .ok_or_else(|| KvError::new(self.pos, "expected number in vec3"))?;
        }
        self.skip_ws_and_comments();
        if self.peek() != Some(b')') {
            return Err(KvError::new(self.pos, "expected ')' closing vec3"));
        }
        self.pos += 1;
        Ok(KvValue::Vec3(nums))
    }

    fn parse_color(&mut self) -> Result<KvValue, KvError> {
        self.skip_ws_and_comments();
        if self.peek() != Some(b'(') {
            return Err(KvError::new(self.pos, "expected '(' after color"));
        }
        self.pos += 1;
        self.skip_ws_and_comments();
        if self.peek() == Some(b'#') {
            self.pos += 1;
            let hex_start = self.pos;
            while self.pos < self.bytes.len() && self.bytes[self.pos].is_ascii_hexdigit() {
                self.pos += 1;
            }
            let hex = &self.src[hex_start..self.pos];
            let rgba = parse_hex_color(hex)
                .ok_or_else(|| KvError::new(hex_start, format!("invalid hex color '#{hex}'")))?;
            self.skip_ws_and_comments();
            if self.peek() != Some(b')') {
                return Err(KvError::new(self.pos, "expected ')' after color hex"));
            }
            self.pos += 1;
            return Ok(KvValue::Color(rgba));
        }

        let mut nums = Vec::with_capacity(4);
        loop {
            self.skip_ws_and_comments();
            if self.peek() == Some(b')') {
                self.pos += 1;
                break;
            }
            let n = self.parse_number()?;
            nums.push(
                n.as_f32()
                    .ok_or_else(|| KvError::new(self.pos, "expected number in color()"))?,
            );
            if nums.len() > 4 {
                return Err(KvError::new(self.pos, "too many components in color()"));
            }
        }
        match nums.as_slice() {
            [r, g, b] => Ok(KvValue::Color([*r, *g, *b, 1.0])),
            [r, g, b, a] => Ok(KvValue::Color([*r, *g, *b, *a])),
            _ => Err(KvError::new(
                self.pos,
                "color() expects #rrggbb, #rrggbbaa, or 3-4 floats",
            )),
        }
    }
}

fn parse_hex_color(hex: &str) -> Option<[f32; 4]> {
    let parse_byte = |s: &str| u8::from_str_radix(s, 16).ok().map(|v| v as f32 / 255.0);
    match hex.len() {
        6 => Some([
            parse_byte(&hex[0..2])?,
            parse_byte(&hex[2..4])?,
            parse_byte(&hex[4..6])?,
            1.0,
        ]),
        8 => Some([
            parse_byte(&hex[0..2])?,
            parse_byte(&hex[2..4])?,
            parse_byte(&hex[4..6])?,
            parse_byte(&hex[6..8])?,
        ]),
        _ => None,
    }
}
