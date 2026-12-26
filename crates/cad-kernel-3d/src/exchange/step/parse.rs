//! ISO 10303-21 physical-file parser (DATA section only).

use std::collections::BTreeMap;

use crate::api::KernelError;

/// One parsed STEP value.
#[derive(Clone, Debug, PartialEq)]
pub enum Value {
    Ref(i64),
    Number(f64),
    String(String),
    Enum(String),
    List(Vec<Value>),
    Typed(String, Vec<Value>),
    Unset,
    Derived,
}

impl Value {
    pub fn as_ref_id(&self) -> Option<i64> {
        match self {
            Value::Ref(id) => Some(*id),
            _ => None,
        }
    }

    pub fn as_f64(&self) -> Option<f64> {
        match self {
            Value::Number(x) => Some(*x),
            Value::Typed(_, args) if args.len() == 1 => args[0].as_f64(),
            _ => None,
        }
    }

    pub fn as_str(&self) -> Option<&str> {
        match self {
            Value::String(s) => Some(s),
            _ => None,
        }
    }

    pub fn as_enum(&self) -> Option<&str> {
        match self {
            Value::Enum(s) => Some(s),
            _ => None,
        }
    }

    pub fn as_bool(&self) -> Option<bool> {
        match self.as_enum()?.to_ascii_uppercase().as_str() {
            "T" => Some(true),
            "F" => Some(false),
            _ => None,
        }
    }

    pub fn as_list(&self) -> Option<&[Value]> {
        match self {
            Value::List(v) => Some(v),
            _ => None,
        }
    }
}

/// One simple record, or one part of a complex (ANDOR) instance.
#[derive(Clone, Debug, PartialEq)]
pub struct SimpleEntity {
    pub ty: String,
    pub args: Vec<Value>,
}

/// A `#id = … ;` instance. Complex instances have several [`SimpleEntity`] parts.
#[derive(Clone, Debug, PartialEq)]
pub struct Entity {
    pub id: i64,
    pub parts: Vec<SimpleEntity>,
}

impl Entity {
    pub fn has_type(&self, ty: &str) -> bool {
        let u = ty.to_ascii_uppercase();
        self.parts.iter().any(|p| p.ty == u)
    }

    pub fn part(&self, ty: &str) -> Option<&SimpleEntity> {
        let u = ty.to_ascii_uppercase();
        self.parts.iter().find(|p| p.ty == u)
    }

    pub fn types(&self) -> Vec<&str> {
        self.parts.iter().map(|p| p.ty.as_str()).collect()
    }

    pub fn first(&self) -> Option<&SimpleEntity> {
        self.parts.first()
    }
}

/// Parse the DATA section of an ISO 10303-21 file.
pub fn parse_step(text: &str) -> Result<BTreeMap<i64, Entity>, KernelError> {
    let stripped = strip_comments(text);
    let data = data_section(&stripped)?;
    let mut p = Parser {
        src: data,
        i: 0,
    };
    p.skip_ws();
    if p.consume_ident_ci("DATA") {
        p.skip_ws();
        p.expect(';')?;
    }
    let mut out = BTreeMap::new();
    loop {
        p.skip_ws();
        if p.eof() {
            break;
        }
        if p.consume_ident_ci("ENDSEC") {
            p.skip_ws();
            let _ = p.consume(';');
            break;
        }
        if p.peek() != Some('#') {
            return Err(KernelError::invalid_input(format!(
                "STEP parse: expected #id at byte {}",
                p.i
            )));
        }
        let ent = p.parse_instance()?;
        out.insert(ent.id, ent);
    }
    Ok(out)
}

fn strip_comments(text: &str) -> String {
    let bytes = text.as_bytes();
    let mut out = String::with_capacity(text.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'/' && i + 1 < bytes.len() && bytes[i + 1] == b'*' {
            i += 2;
            while i + 1 < bytes.len() && !(bytes[i] == b'*' && bytes[i + 1] == b'/') {
                i += 1;
            }
            i = (i + 2).min(bytes.len());
            out.push(' ');
            continue;
        }
        out.push(bytes[i] as char);
        i += 1;
    }
    out
}

fn data_section(text: &str) -> Result<&str, KernelError> {
    let upper = text.to_ascii_uppercase();
    let start = upper
        .find("DATA;")
        .ok_or_else(|| KernelError::invalid_input("STEP file has no DATA section"))?;
    Ok(&text[start..])
}

struct Parser<'a> {
    src: &'a str,
    i: usize,
}

impl<'a> Parser<'a> {
    fn eof(&self) -> bool {
        self.i >= self.src.len()
    }

    fn peek(&self) -> Option<char> {
        self.src[self.i..].chars().next()
    }

    fn bump(&mut self) -> Option<char> {
        let mut ch = self.src[self.i..].chars();
        let c = ch.next()?;
        self.i += c.len_utf8();
        Some(c)
    }

    fn skip_ws(&mut self) {
        while let Some(c) = self.peek() {
            if c.is_whitespace() {
                self.bump();
            } else {
                break;
            }
        }
    }

    fn expect(&mut self, c: char) -> Result<(), KernelError> {
        self.skip_ws();
        if self.peek() != Some(c) {
            return Err(KernelError::invalid_input(format!(
                "STEP parse: expected {c:?} at byte {}",
                self.i
            )));
        }
        self.bump();
        Ok(())
    }

    fn consume(&mut self, c: char) -> bool {
        if self.peek() == Some(c) {
            self.bump();
            true
        } else {
            false
        }
    }

    fn consume_ident_ci(&mut self, ident: &str) -> bool {
        let rest = &self.src[self.i..];
        if rest.len() < ident.len() {
            return false;
        }
        if rest[..ident.len()].eq_ignore_ascii_case(ident) {
            let after = rest[ident.len()..].chars().next();
            if after.map(|c| c.is_ascii_alphanumeric() || c == '_').unwrap_or(false)
            {
                return false;
            }
            self.i += ident.len();
            true
        } else {
            false
        }
    }

    fn parse_instance(&mut self) -> Result<Entity, KernelError> {
        self.expect('#')?;
        let id = self.parse_int_id()?;
        self.skip_ws();
        self.expect('=')?;
        self.skip_ws();
        let parts = if self.peek() == Some('(') {
            // Could be a complex instance `( TYPE(…) TYPE(…) )`.
            self.parse_complex_or_fail()?
        } else {
            vec![self.parse_simple()?]
        };
        self.skip_ws();
        self.expect(';')?;
        Ok(Entity { id, parts })
    }

    fn parse_complex_or_fail(&mut self) -> Result<Vec<SimpleEntity>, KernelError> {
        // Look ahead: complex instances are `( IDENT(` … `)`.
        let save = self.i;
        self.bump(); // (
        self.skip_ws();
        if self.peek().map(|c| c.is_ascii_alphabetic() || c == '_').unwrap_or(false) {
            let mut parts = Vec::new();
            loop {
                self.skip_ws();
                if self.consume(')') {
                    break;
                }
                parts.push(self.parse_simple()?);
                self.skip_ws();
            }
            if parts.is_empty() {
                return Err(KernelError::invalid_input("STEP parse: empty complex instance"));
            }
            Ok(parts)
        } else {
            self.i = save;
            Err(KernelError::invalid_input(
                "STEP parse: instance body is a list, not a type",
            ))
        }
    }

    fn parse_simple(&mut self) -> Result<SimpleEntity, KernelError> {
        self.skip_ws();
        let ty = self.parse_ident()?;
        self.skip_ws();
        self.expect('(')?;
        let args = self.parse_arg_list(')')?;
        Ok(SimpleEntity {
            ty: ty.to_ascii_uppercase(),
            args,
        })
    }

    fn parse_arg_list(&mut self, end: char) -> Result<Vec<Value>, KernelError> {
        let mut args = Vec::new();
        loop {
            self.skip_ws();
            if self.consume(end) {
                break;
            }
            if self.consume(',') {
                continue;
            }
            args.push(self.parse_value()?);
            self.skip_ws();
            if self.consume(',') {
                continue;
            }
            if self.consume(end) {
                break;
            }
            return Err(KernelError::invalid_input(format!(
                "STEP parse: expected ',' or {end:?} at byte {}",
                self.i
            )));
        }
        Ok(args)
    }

    fn parse_value(&mut self) -> Result<Value, KernelError> {
        self.skip_ws();
        match self.peek() {
            Some('#') => {
                self.bump();
                Ok(Value::Ref(self.parse_int_id()?))
            }
            Some('$') => {
                self.bump();
                Ok(Value::Unset)
            }
            Some('*') => {
                self.bump();
                Ok(Value::Derived)
            }
            Some('.') => {
                // Enum .T. or a leading-dot number (non-standard, accepted).
                let save = self.i;
                self.bump();
                if self.peek().map(|c| c.is_ascii_alphabetic() || c == '_').unwrap_or(false)
                {
                    let name = self.parse_ident()?;
                    self.expect('.')?;
                    Ok(Value::Enum(name.to_ascii_uppercase()))
                } else {
                    self.i = save;
                    Ok(Value::Number(self.parse_number()?))
                }
            }
            Some('\'') => Ok(Value::String(self.parse_string()?)),
            Some('(') => {
                self.bump();
                Ok(Value::List(self.parse_arg_list(')')?))
            }
            Some(c) if c.is_ascii_alphabetic() || c == '_' => {
                let ident = self.parse_ident()?;
                self.skip_ws();
                if self.consume('(') {
                    let args = self.parse_arg_list(')')?;
                    Ok(Value::Typed(ident.to_ascii_uppercase(), args))
                } else {
                    Err(KernelError::invalid_input(format!(
                        "STEP parse: unexpected identifier {ident} at byte {}",
                        self.i
                    )))
                }
            }
            Some(c) if c == '+' || c == '-' || c.is_ascii_digit() => {
                Ok(Value::Number(self.parse_number()?))
            }
            other => Err(KernelError::invalid_input(format!(
                "STEP parse: unexpected {other:?} at byte {}",
                self.i
            ))),
        }
    }

    fn parse_ident(&mut self) -> Result<String, KernelError> {
        self.skip_ws();
        let start = self.i;
        match self.peek() {
            Some(c) if c.is_ascii_alphabetic() || c == '_' => {}
            _ => {
                return Err(KernelError::invalid_input(format!(
                    "STEP parse: expected identifier at byte {}",
                    self.i
                )))
            }
        }
        self.bump();
        while let Some(c) = self.peek() {
            if c.is_ascii_alphanumeric() || c == '_' {
                self.bump();
            } else {
                break;
            }
        }
        Ok(self.src[start..self.i].to_string())
    }

    fn parse_int_id(&mut self) -> Result<i64, KernelError> {
        self.skip_ws();
        let start = self.i;
        while let Some(c) = self.peek() {
            if c.is_ascii_digit() {
                self.bump();
            } else {
                break;
            }
        }
        if start == self.i {
            return Err(KernelError::invalid_input(format!(
                "STEP parse: expected entity id at byte {}",
                self.i
            )));
        }
        self.src[start..self.i]
            .parse()
            .map_err(|_| KernelError::invalid_input("STEP parse: entity id overflow"))
    }

    fn parse_number(&mut self) -> Result<f64, KernelError> {
        self.skip_ws();
        let start = self.i;
        if matches!(self.peek(), Some('+') | Some('-')) {
            self.bump();
        }
        let mut saw_digit = false;
        while let Some(c) = self.peek() {
            if c.is_ascii_digit() {
                saw_digit = true;
                self.bump();
            } else {
                break;
            }
        }
        if self.peek() == Some('.') {
            self.bump();
            while let Some(c) = self.peek() {
                if c.is_ascii_digit() {
                    saw_digit = true;
                    self.bump();
                } else {
                    break;
                }
            }
        }
        if matches!(self.peek(), Some('e') | Some('E')) {
            self.bump();
            if matches!(self.peek(), Some('+') | Some('-')) {
                self.bump();
            }
            while let Some(c) = self.peek() {
                if c.is_ascii_digit() {
                    self.bump();
                } else {
                    break;
                }
            }
        }
        if !saw_digit {
            return Err(KernelError::invalid_input(format!(
                "STEP parse: invalid number at byte {start}"
            )));
        }
        self.src[start..self.i]
            .parse()
            .map_err(|_| KernelError::invalid_input(format!("STEP parse: bad number at {start}")))
    }

    fn parse_string(&mut self) -> Result<String, KernelError> {
        // One or more `'…'` chunks concatenated by whitespace.
        let mut out = String::new();
        loop {
            self.skip_ws();
            if self.peek() != Some('\'') {
                break;
            }
            self.bump();
            loop {
                match self.bump() {
                    None => {
                        return Err(KernelError::invalid_input("STEP parse: unterminated string"))
                    }
                    Some('\'') => {
                        if self.peek() == Some('\'') {
                            self.bump();
                            out.push('\'');
                        } else {
                            break;
                        }
                    }
                    Some(c) => out.push(c),
                }
            }
            self.skip_ws();
            if self.peek() != Some('\'') {
                break;
            }
        }
        Ok(out)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_circle_and_complex_si_unit() {
        let text = r#"
ISO-10303-21;
HEADER;
FILE_DESCRIPTION(('x'),'2;1');
FILE_NAME('n','t',('a'),(''),'','','');
FILE_SCHEMA(('AUTOMOTIVE_DESIGN'));
ENDSEC;
DATA;
#10=CARTESIAN_POINT('it''s',(0.,1.E-3,-2.));
#11=(LENGTH_UNIT()NAMED_UNIT(*)SI_UNIT(.MILLI.,.METRE.));
#12=CIRCLE('',#10,5.);
ENDSEC;
END-ISO-10303-21;
"#;
        let ents = parse_step(text).unwrap();
        let p = ents.get(&10).unwrap();
        assert!(p.has_type("CARTESIAN_POINT"));
        let args = &p.first().unwrap().args;
        assert_eq!(args[0].as_str(), Some("it's"));
        let xyz = args[1].as_list().unwrap();
        assert!((xyz[1].as_f64().unwrap() - 0.001).abs() < 1e-15);
        assert!(ents.get(&11).unwrap().has_type("SI_UNIT"));
        assert!(ents.get(&11).unwrap().has_type("LENGTH_UNIT"));
        let c = ents.get(&12).unwrap();
        assert_eq!(c.first().unwrap().args[1].as_ref_id(), Some(10));
        assert!((c.first().unwrap().args[2].as_f64().unwrap() - 5.0).abs() < 1e-15);
    }
}
