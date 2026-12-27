//! B-rep validator: structural ids, loop cycles, mate reciprocity,
//! per-entity tolerances, and assembly instance graphs.

use crate::math::MODEL_TOL_MM;
use crate::topo::{AssemblyId, CoedgeId, InstanceTarget, LoopId, Model};

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ValidationError {
    pub code: &'static str,
    pub message: String,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ValidationReport {
    pub ok: bool,
    pub errors: Vec<ValidationError>,
}

impl ValidationReport {
    fn err(code: &'static str, message: impl Into<String>) -> ValidationError {
        ValidationError {
            code,
            message: message.into(),
        }
    }
}

/// Check invariants on `model`. An empty model is valid.
pub fn validate(model: &Model) -> ValidationReport {
    let mut errors = Vec::new();

    let nv = model.vertices.len();
    let ne = model.edges.len();
    let nc = model.coedges.len();
    let nl = model.loops.len();
    let nf = model.faces.len();
    let nsh = model.shells.len();
    let nso = model.solids.len();
    let nsheet = model.sheets.len();

    for (i, v) in model.vertices.iter().enumerate() {
        check_tolerance("vertex", i, v.tolerance, &mut errors);
    }
    for (i, e) in model.edges.iter().enumerate() {
        check_tolerance("edge", i, e.tolerance, &mut errors);
        if e.start.0 as usize >= nv {
            errors.push(ValidationReport::err(
                "dangling_id",
                format!("edge {i} start vertex {} missing", e.start.0),
            ));
        }
        if e.end.0 as usize >= nv {
            errors.push(ValidationReport::err(
                "dangling_id",
                format!("edge {i} end vertex {} missing", e.end.0),
            ));
        }
        if e.start == e.end {
            // Allowed later for closed analytic edges; Phase 0 flags it if there
            // is no curve (a zero-length dummy).
            if e.curve.is_none() {
                errors.push(ValidationReport::err(
                    "degenerate",
                    format!("edge {i} has start == end and no curve"),
                ));
            }
        }
    }

    for (i, c) in model.coedges.iter().enumerate() {
        if c.edge.0 as usize >= ne {
            errors.push(ValidationReport::err(
                "dangling_id",
                format!("coedge {i} edge {} missing", c.edge.0),
            ));
        }
        if c.loop_id.0 as usize >= nl {
            errors.push(ValidationReport::err(
                "dangling_id",
                format!("coedge {i} loop {} missing", c.loop_id.0),
            ));
        }
        if c.next.0 as usize >= nc || c.prev.0 as usize >= nc {
            errors.push(ValidationReport::err(
                "dangling_id",
                format!("coedge {i} next/prev out of range"),
            ));
        }
        if let Some(m) = c.mate {
            if m.0 as usize >= nc {
                errors.push(ValidationReport::err(
                    "dangling_id",
                    format!("coedge {i} mate {} missing", m.0),
                ));
            }
        }
    }

    for (i, loop_) in model.loops.iter().enumerate() {
        if loop_.face.0 as usize >= nf {
            errors.push(ValidationReport::err(
                "dangling_id",
                format!("loop {i} face {} missing", loop_.face.0),
            ));
        }
        if loop_.first.0 as usize >= nc && nc > 0 {
            errors.push(ValidationReport::err(
                "dangling_id",
                format!("loop {i} first coedge {} missing", loop_.first.0),
            ));
        }
        if nc > 0 && (loop_.first.0 as usize) < nc {
            if let Some(msg) = check_loop_cycle(model, LoopId(i as u32), loop_.first) {
                errors.push(ValidationReport::err("loop_cycle", msg));
            }
        } else if nc == 0 {
            errors.push(ValidationReport::err(
                "dangling_id",
                format!("loop {i} has no coedges"),
            ));
        }
    }

    for (i, face) in model.faces.iter().enumerate() {
        check_tolerance("face", i, face.tolerance, &mut errors);
        if face.loops.is_empty() {
            errors.push(ValidationReport::err(
                "degenerate",
                format!("face {i} has no loops"),
            ));
        }
        for lid in &face.loops {
            if lid.0 as usize >= nl {
                errors.push(ValidationReport::err(
                    "dangling_id",
                    format!("face {i} loop {} missing", lid.0),
                ));
            }
        }
    }

    for (i, shell) in model.shells.iter().enumerate() {
        for fid in &shell.faces {
            if fid.0 as usize >= nf {
                errors.push(ValidationReport::err(
                    "dangling_id",
                    format!("shell {i} face {} missing", fid.0),
                ));
            }
        }
    }

    for (i, solid) in model.solids.iter().enumerate() {
        if solid.outer.0 as usize >= nsh {
            errors.push(ValidationReport::err(
                "dangling_id",
                format!("solid {i} outer shell {} missing", solid.outer.0),
            ));
        }
        for vid in &solid.voids {
            if vid.0 as usize >= nsh {
                errors.push(ValidationReport::err(
                    "dangling_id",
                    format!("solid {i} void shell {} missing", vid.0),
                ));
            }
        }
    }

    for (i, sheet) in model.sheets.iter().enumerate() {
        if sheet.shell.0 as usize >= nsh {
            errors.push(ValidationReport::err(
                "dangling_id",
                format!("sheet {i} shell {} missing", sheet.shell.0),
            ));
        }
    }

    // Mate reciprocity.
    for (i, c) in model.coedges.iter().enumerate() {
        if let Some(m) = c.mate {
            if let Some(mc) = model.coedges.get(m.0 as usize) {
                if mc.mate != Some(crate::topo::CoedgeId(i as u32)) {
                    errors.push(ValidationReport::err(
                        "mate",
                        format!("coedge {i} mate is not reciprocal"),
                    ));
                }
                if mc.edge != c.edge {
                    errors.push(ValidationReport::err(
                        "mate",
                        format!("coedge {i} mate does not share the same edge"),
                    ));
                }
            }
        }
    }

    for (i, body) in model.bodies.iter().enumerate() {
        for sid in &body.solids {
            if sid.0 as usize >= nso {
                errors.push(ValidationReport::err(
                    "dangling_id",
                    format!("body {i} solid {} missing", sid.0),
                ));
            }
        }
        for sid in &body.sheets {
            if sid.0 as usize >= nsheet {
                errors.push(ValidationReport::err(
                    "dangling_id",
                    format!("body {i} sheet {} missing", sid.0),
                ));
            }
        }
    }

    let nasm = model.assemblies.len();
    let ninst = model.instances.len();
    for (i, inst) in model.instances.iter().enumerate() {
        match inst.target {
            InstanceTarget::Body { id } => {
                if id.0 as usize >= model.bodies.len() {
                    errors.push(ValidationReport::err(
                        "dangling_id",
                        format!("instance {i} body {} missing", id.0),
                    ));
                }
            }
            InstanceTarget::Assembly { id } => {
                if id.0 as usize >= nasm {
                    errors.push(ValidationReport::err(
                        "dangling_id",
                        format!("instance {i} assembly {} missing", id.0),
                    ));
                }
            }
        }
    }
    for (i, asm) in model.assemblies.iter().enumerate() {
        for iid in &asm.instances {
            if iid.0 as usize >= ninst {
                errors.push(ValidationReport::err(
                    "dangling_id",
                    format!("assembly {i} instance {} missing", iid.0),
                ));
            }
        }
    }
    if assembly_has_cycle(model) {
        errors.push(ValidationReport::err(
            "cycle",
            "assembly instance graph contains a cycle",
        ));
    }

    // Closed shells should have a mate on every coedge.
    for (i, shell) in model.shells.iter().enumerate() {
        if !shell.closed {
            continue;
        }
        for fid in &shell.faces {
            if let Some(face) = model.faces.get(fid.0 as usize) {
                for lid in &face.loops {
                    if let Some(loop_) = model.loops.get(lid.0 as usize) {
                        let mut cur = loop_.first;
                        let start = cur;
                        let mut steps = 0;
                        loop {
                            if let Some(c) = model.coedges.get(cur.0 as usize) {
                                if c.mate.is_none() {
                                    errors.push(ValidationReport::err(
                                        "open_edge",
                                        format!("closed shell {i} has unmatched coedge {}", cur.0),
                                    ));
                                }
                                cur = c.next;
                            } else {
                                break;
                            }
                            steps += 1;
                            if cur == start || steps > model.coedges.len() {
                                break;
                            }
                        }
                    }
                }
            }
        }
    }

    ValidationReport {
        ok: errors.is_empty(),
        errors,
    }
}

fn check_tolerance(kind: &str, i: usize, t: f64, errors: &mut Vec<ValidationError>) {
    if !t.is_finite() {
        errors.push(ValidationReport::err(
            "tolerance",
            format!("{kind} {i} tolerance is not finite"),
        ));
    } else if t < MODEL_TOL_MM {
        errors.push(ValidationReport::err(
            "tolerance",
            format!("{kind} {i} tolerance {t} is below MODEL_TOL_MM ({MODEL_TOL_MM})"),
        ));
    }
}

fn assembly_has_cycle(model: &Model) -> bool {
    let n = model.assemblies.len();
    if n == 0 {
        return false;
    }
    for start in 0..n {
        let mut stack = vec![start];
        let mut seen = vec![false; n];
        seen[start] = true;
        while let Some(cur) = stack.pop() {
            for iid in &model.assemblies[cur].instances {
                let Some(inst) = model.instances.get(iid.0 as usize) else {
                    continue;
                };
                let InstanceTarget::Assembly { id: AssemblyId(child) } = inst.target else {
                    continue;
                };
                let child = child as usize;
                if child >= n {
                    continue;
                }
                if child == start {
                    return true;
                }
                if !seen[child] {
                    seen[child] = true;
                    stack.push(child);
                }
            }
        }
    }
    false
}

fn check_loop_cycle(model: &Model, loop_id: LoopId, first: CoedgeId) -> Option<String> {
    let n = model.coedges.len();
    if n == 0 {
        return Some("loop has no coedges".into());
    }
    let mut seen = vec![false; n];
    let mut cur = first;
    let mut steps = 0;
    loop {
        if cur.0 as usize >= n {
            return Some(format!("coedge {} missing in loop {}", cur.0, loop_id.0));
        }
        if seen[cur.0 as usize] {
            if cur == first {
                break;
            }
            return Some(format!("loop {} is not a single cycle", loop_id.0));
        }
        seen[cur.0 as usize] = true;
        let c = &model.coedges[cur.0 as usize];
        if c.loop_id != loop_id {
            return Some(format!(
                "coedge {} belongs to loop {}, expected {}",
                cur.0, c.loop_id.0, loop_id.0
            ));
        }
        let prev_of_next = model.coedges.get(c.next.0 as usize).map(|n| n.prev);
        if prev_of_next != Some(cur) {
            return Some(format!("coedge {} next/prev is not reciprocal", cur.0));
        }
        cur = c.next;
        steps += 1;
        if steps > n {
            return Some(format!("loop {} does not close", loop_id.0));
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::provenance::{Cap, FeatureRole, Provenance};
    use crate::topo::{Edge, Vertex, VertexId};

    fn dummy_prov() -> Provenance {
        Provenance::Feature {
            feature_id: "t".into(),
            source: None,
            role: FeatureRole::Cap { which: Cap::Top },
        }
    }

    #[test]
    fn empty_model_is_valid() {
        let r = validate(&Model::new());
        assert!(r.ok, "{:?}", r.errors);
    }

    #[test]
    fn dangling_vertex_is_invalid() {
        let mut m = Model::new();
        m.edges.push(Edge {
            curve: None,
            start: VertexId(0),
            end: VertexId(1),
            t_start: 0.0,
            t_end: 1.0,
            tolerance: 1e-6,
            provenance: dummy_prov(),
            stable_id: crate::provenance::EntityId("e:x".into()),
        });
        let r = validate(&m);
        assert!(!r.ok);
        assert!(r.errors.iter().any(|e| e.code == "dangling_id"));
    }

    #[test]
    fn vertex_tolerance_below_model_is_invalid() {
        let mut m = Model::new();
        let p = dummy_prov();
        m.vertices.push(Vertex {
            point: [0.0, 0.0, 0.0],
            tolerance: 1e-12,
            provenance: p,
            stable_id: crate::provenance::EntityId("v:a".into()),
        });
        let r = validate(&m);
        assert!(!r.ok);
        assert!(r.errors.iter().any(|e| e.code == "tolerance"));
    }

    #[test]
    fn two_vertices_no_edge_is_valid() {
        let mut m = Model::new();
        let p = dummy_prov();
        m.vertices.push(Vertex {
            point: [0.0, 0.0, 0.0],
            tolerance: 1e-6,
            provenance: p.clone(),
            stable_id: crate::provenance::EntityId("v:a".into()),
        });
        m.vertices.push(Vertex {
            point: [1.0, 0.0, 0.0],
            tolerance: 1e-6,
            provenance: p,
            stable_id: crate::provenance::EntityId("v:b".into()),
        });
        let r = validate(&m);
        assert!(r.ok, "{:?}", r.errors);
    }
}
