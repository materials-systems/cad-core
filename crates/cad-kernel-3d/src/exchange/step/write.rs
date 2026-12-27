//! AP214 millimetre B-Rep writer.

use std::collections::BTreeMap;

use crate::api::KernelError;
use crate::geom::{CurveRec, SurfaceRec};
use crate::math::{Frame, Point3, Vec3, MODEL_TOL_MM};
use crate::topo::{
    Body, BodyKind, CoedgeId, EdgeId, FaceId, LoopId, LoopKind, Model, ShellId, VertexId,
};

pub fn write_step(model: &Model, name: Option<&str>) -> Result<String, KernelError> {
    if model.solids.is_empty() && model.sheets.is_empty() {
        return Err(KernelError::invalid_input(
            "STEP export: model has no solids or sheets",
        ));
    }
    let mut w = Writer::new();
    w.write_file(model, name)
}

struct Writer {
    next: i64,
    lines: Vec<String>,
    points: BTreeMap<[i64; 3], i64>,
    dirs: BTreeMap<[i64; 3], i64>,
    verts: BTreeMap<u32, i64>,
    edges: BTreeMap<u32, i64>,
    surfs: BTreeMap<u32, i64>,
}

impl Writer {
    fn new() -> Self {
        Self {
            next: 1,
            lines: Vec::new(),
            points: BTreeMap::new(),
            dirs: BTreeMap::new(),
            verts: BTreeMap::new(),
            edges: BTreeMap::new(),
            surfs: BTreeMap::new(),
        }
    }

    fn alloc(&mut self) -> i64 {
        let id = self.next;
        self.next += 1;
        id
    }

    fn emit(&mut self, body: String) -> i64 {
        let id = self.alloc();
        self.lines.push(format!("#{id}={body};"));
        id
    }

    fn write_file(&mut self, model: &Model, name: Option<&str>) -> Result<String, KernelError> {
        let app = self.emit(
            "APPLICATION_CONTEXT('core data for automotive mechanical design processes')"
                .into(),
        );
        self.emit(format!(
            "APPLICATION_PROTOCOL_DEFINITION('international standard','automotive_design',2010,#{app})"
        ));
        let prod_ctx = self.emit(format!("PRODUCT_CONTEXT('',#{app},'mechanical')"));
        let def_ctx = self.emit(format!(
            "PRODUCT_DEFINITION_CONTEXT('part definition',#{app},'design')"
        ));

        let length = self.emit(
            "(LENGTH_UNIT()NAMED_UNIT(*)SI_UNIT(.MILLI.,.METRE.))".into(),
        );
        let angle = self.emit("(NAMED_UNIT(*)PLANE_ANGLE_UNIT()SI_UNIT($,.RADIAN.))".into());
        let solid_ang =
            self.emit("(NAMED_UNIT(*)SI_UNIT($,.STERADIAN.)SOLID_ANGLE_UNIT())".into());
        let uncert = self.emit(format!(
            "UNCERTAINTY_MEASURE_WITH_UNIT(LENGTH_MEASURE(1.E-6),#{length},'distance_accuracy_value','confusion accuracy')"
        ));
        let ctx = self.emit(format!(
            "(GEOMETRIC_REPRESENTATION_CONTEXT(3)GLOBAL_UNCERTAINTY_ASSIGNED_CONTEXT((#{uncert}))GLOBAL_UNIT_ASSIGNED_CONTEXT((#{length},#{angle},#{solid_ang}))REPRESENTATION_CONTEXT('Context #1','3D'))"
        ));
        let origin = self.axis2(&Frame::world_xy())?;

        let bodies: Vec<&Body> = model.bodies.iter().collect();

        if bodies.is_empty() {
            self.write_unnamed_topology(model, name, prod_ctx, def_ctx, ctx, origin)?;
        } else {
            for (i, body) in bodies.iter().enumerate() {
                let default = match body.kind {
                    BodyKind::Sheet => "Sheet",
                    BodyKind::Compound => "Compound",
                    BodyKind::Solid => "Solid",
                };
                let n = if !body.name.is_empty() {
                    body.name.as_str()
                } else if let Some(n) = name {
                    n
                } else if bodies.len() == 1 {
                    default
                } else {
                    default
                };
                let label = if bodies.len() > 1 && body.name.is_empty() && name.is_none() {
                    format!("{default}_{}", i + 1)
                } else if bodies.len() > 1 && body.name.is_empty() && name.is_some() {
                    format!("{n}_{}", i + 1)
                } else {
                    n.to_string()
                };
                self.write_body(model, body, &label, prod_ctx, def_ctx, ctx, origin)?;
            }
        }

        let mut file = String::from(
            "ISO-10303-21;\nHEADER;\nFILE_DESCRIPTION(('cad-kernel-3d STEP AP214'),'2;1');\nFILE_NAME('cad-kernel-3d.step','2026-01-01T00:00:00',('cad-kernel-3d'),(''),'cad-kernel-3d','cad-kernel-3d','');\nFILE_SCHEMA(('AUTOMOTIVE_DESIGN { 1 0 10303 214 1 1 1 1 }'));\nENDSEC;\nDATA;\n",
        );
        for line in &self.lines {
            file.push_str(line);
            file.push('\n');
        }
        file.push_str("ENDSEC;\nEND-ISO-10303-21;\n");
        Ok(file)
    }

    fn write_unnamed_topology(
        &mut self,
        model: &Model,
        name: Option<&str>,
        prod_ctx: i64,
        def_ctx: i64,
        ctx: i64,
        origin: i64,
    ) -> Result<(), KernelError> {
        let dummy = Body {
            kind: if !model.solids.is_empty() {
                BodyKind::Solid
            } else {
                BodyKind::Sheet
            },
            solids: (0..model.solids.len() as u32)
                .map(crate::topo::SolidId)
                .collect(),
            sheets: (0..model.sheets.len() as u32)
                .map(crate::topo::SheetId)
                .collect(),
            name: String::new(),
        };
        let label = name.unwrap_or(if dummy.kind == BodyKind::Sheet {
            "Sheet"
        } else {
            "Solid"
        });
        self.write_body(model, &dummy, label, prod_ctx, def_ctx, ctx, origin)
    }

    fn write_body(
        &mut self,
        model: &Model,
        body: &Body,
        name: &str,
        prod_ctx: i64,
        def_ctx: i64,
        ctx: i64,
        origin: i64,
    ) -> Result<(), KernelError> {
        let ident = step_string(name);
        let prod = self.emit(format!("PRODUCT({ident},{ident},'',(#{prod_ctx}))"));
        self.emit(format!(
            "PRODUCT_RELATED_PRODUCT_CATEGORY('part',$,(#{prod}))"
        ));
        let pdf = self.emit(format!("PRODUCT_DEFINITION_FORMATION('','',#{prod})"));
        let pd = self.emit(format!(
            "PRODUCT_DEFINITION('design','',#{pdf},#{def_ctx})"
        ));
        let pds = self.emit(format!("PRODUCT_DEFINITION_SHAPE('','',#{pd})"));

        let mut items = vec![origin];
        for &sid in &body.solids {
            let solid = model
                .solids
                .get(sid.0 as usize)
                .ok_or_else(|| KernelError::invalid_input("STEP export: missing solid"))?;
            let outer = self.write_closed_shell(model, solid.outer)?;
            let brep = if solid.voids.is_empty() {
                self.emit(format!("MANIFOLD_SOLID_BREP('',#{outer})"))
            } else {
                let mut oriented = Vec::new();
                for &vid in &solid.voids {
                    let inner = self.write_closed_shell(model, vid)?;
                    oriented.push(self.emit(format!(
                        "ORIENTED_CLOSED_SHELL('',*,*,#{inner},.F.)"
                    )));
                }
                let list = join_ids(&oriented);
                self.emit(format!("BREP_WITH_VOIDS('',#{outer},({list}))"))
            };
            items.push(brep);
        }
        for &shid in &body.sheets {
            let sheet = model
                .sheets
                .get(shid.0 as usize)
                .ok_or_else(|| KernelError::invalid_input("STEP export: missing sheet"))?;
            let shell = model
                .shells
                .get(sheet.shell.0 as usize)
                .ok_or_else(|| KernelError::invalid_input("STEP export: missing sheet shell"))?;
            let sh = self.write_shell(model, sheet.shell, shell.closed)?;
            items.push(self.emit(format!("SHELL_BASED_SURFACE_MODEL('',(#{sh}))")));
        }
        if items.len() == 1 {
            return Err(KernelError::invalid_input(
                "STEP export: body has no solids or sheets",
            ));
        }
        let item_list = join_ids(&items);
        let has_solid = !body.solids.is_empty();
        let repr = if has_solid {
            self.emit(format!(
                "ADVANCED_BREP_SHAPE_REPRESENTATION('',({item_list}),#{ctx})"
            ))
        } else {
            self.emit(format!(
                "MANIFOLD_SURFACE_SHAPE_REPRESENTATION('',({item_list}),#{ctx})"
            ))
        };
        self.emit(format!("SHAPE_DEFINITION_REPRESENTATION(#{pds},#{repr})"));
        Ok(())
    }

    fn write_closed_shell(&mut self, model: &Model, shid: ShellId) -> Result<i64, KernelError> {
        self.write_shell(model, shid, true)
    }

    fn write_shell(
        &mut self,
        model: &Model,
        shid: ShellId,
        closed: bool,
    ) -> Result<i64, KernelError> {
        let shell = model
            .shells
            .get(shid.0 as usize)
            .ok_or_else(|| KernelError::invalid_input("STEP export: missing shell"))?;
        let mut faces = Vec::new();
        for &fid in &shell.faces {
            faces.push(self.write_face(model, fid)?);
        }
        let list = join_ids(&faces);
        let ty = if closed {
            "CLOSED_SHELL"
        } else {
            "OPEN_SHELL"
        };
        Ok(self.emit(format!("{ty}('',({list}))")))
    }

    fn write_face(&mut self, model: &Model, fid: FaceId) -> Result<i64, KernelError> {
        let face = model
            .faces
            .get(fid.0 as usize)
            .ok_or_else(|| KernelError::invalid_input("STEP export: missing face"))?;
        let sid = face
            .surface
            .ok_or_else(|| KernelError::invalid_input("STEP export: face has no surface"))?;
        let surf = self.write_surface(model, sid.0)?;
        let mut bounds = Vec::new();
        for &lid in &face.loops {
            bounds.push(self.write_bound(model, lid)?);
        }
        let list = join_ids(&bounds);
        let sense = if face.reversed { ".F." } else { ".T." };
        Ok(self.emit(format!("ADVANCED_FACE('',({list}),#{surf},{sense})")))
    }

    fn write_bound(&mut self, model: &Model, lid: LoopId) -> Result<i64, KernelError> {
        let loop_ = model
            .loops
            .get(lid.0 as usize)
            .ok_or_else(|| KernelError::invalid_input("STEP export: missing loop"))?;
        let mut oes = Vec::new();
        for (eid, rev) in walk_loop(model, loop_.first)? {
            let edge = self.write_edge(model, eid)?;
            let sense = if rev { ".F." } else { ".T." };
            oes.push(self.emit(format!("ORIENTED_EDGE('',*,*,#{edge},{sense})")));
        }
        let list = join_ids(&oes);
        let el = self.emit(format!("EDGE_LOOP('',({list}))"));
        let ty = match loop_.kind {
            LoopKind::Outer => "FACE_OUTER_BOUND",
            LoopKind::Inner => "FACE_BOUND",
        };
        Ok(self.emit(format!("{ty}('',#{el},.T.)")))
    }

    fn write_edge(&mut self, model: &Model, eid: EdgeId) -> Result<i64, KernelError> {
        if let Some(&id) = self.edges.get(&eid.0) {
            return Ok(id);
        }
        let e = model
            .edges
            .get(eid.0 as usize)
            .ok_or_else(|| KernelError::invalid_input("STEP export: missing edge"))?;
        let vs = self.write_vertex(model, e.start)?;
        let ve = self.write_vertex(model, e.end)?;
        let curve = match e.curve.and_then(|id| model.curves.get(id.0 as usize)) {
            Some(c) => self.write_curve(c)?,
            None => {
                let a = model
                    .vertex_point(e.start)
                    .ok_or_else(|| KernelError::invalid_input("STEP export: missing vertex"))?;
                let b = model
                    .vertex_point(e.end)
                    .ok_or_else(|| KernelError::invalid_input("STEP export: missing vertex"))?;
                self.write_line_ab(a, b)?
            }
        };
        let id = self.emit(format!("EDGE_CURVE('',#{vs},#{ve},#{curve},.T.)"));
        self.edges.insert(eid.0, id);
        Ok(id)
    }

    fn write_vertex(&mut self, model: &Model, vid: VertexId) -> Result<i64, KernelError> {
        if let Some(&id) = self.verts.get(&vid.0) {
            return Ok(id);
        }
        let p = model
            .vertex_point(vid)
            .ok_or_else(|| KernelError::invalid_input("STEP export: missing vertex"))?;
        let pt = self.point(p)?;
        let id = self.emit(format!("VERTEX_POINT('',#{pt})"));
        self.verts.insert(vid.0, id);
        Ok(id)
    }

    fn write_curve(&mut self, c: &CurveRec) -> Result<i64, KernelError> {
        match c {
            CurveRec::Line { origin, direction } => {
                let o = Point3::new(origin[0], origin[1], origin[2]);
                let d = Vec3::new(direction[0], direction[1], direction[2]);
                let n = d
                    .normalized()
                    .map_err(|e| KernelError::degenerate(e.to_string()))?;
                self.write_line(o, n)
            }
            CurveRec::Circle {
                origin: _,
                radius,
                ..
            } => {
                let f = c
                    .frame()
                    .ok_or_else(|| KernelError::degenerate("circle has no frame"))?;
                let pl = self.axis2(&f)?;
                Ok(self.emit(format!("CIRCLE('',#{pl},{})", fmt_real(*radius))))
            }
            CurveRec::Arc {
                origin: _,
                radius,
                ..
            } => {
                let f = c
                    .frame()
                    .ok_or_else(|| KernelError::degenerate("arc has no frame"))?;
                let pl = self.axis2(&f)?;
                Ok(self.emit(format!("CIRCLE('',#{pl},{})", fmt_real(*radius))))
            }
            CurveRec::Ellipse {
                origin: _,
                x_radius,
                y_radius,
                ..
            } => {
                let f = c
                    .frame()
                    .ok_or_else(|| KernelError::degenerate("ellipse has no frame"))?;
                let pl = self.axis2(&f)?;
                Ok(self.emit(format!(
                    "ELLIPSE('',#{pl},{},{})",
                    fmt_real(*x_radius),
                    fmt_real(*y_radius)
                )))
            }
            CurveRec::Nurbs { .. } => self.write_nurbs_curve(c),
        }
    }

    fn write_line_ab(&mut self, a: Point3, b: Point3) -> Result<i64, KernelError> {
        let d = (b - a)
            .normalized()
            .map_err(|e| KernelError::degenerate(e.to_string()))?;
        self.write_line(a, d)
    }

    fn write_line(&mut self, origin: Point3, dir: Vec3) -> Result<i64, KernelError> {
        let p = self.point(origin)?;
        let d = self.direction(dir)?;
        let v = self.emit(format!("VECTOR('',#{d},1.)"));
        Ok(self.emit(format!("LINE('',#{p},#{v})")))
    }

    fn write_surface(&mut self, model: &Model, sid: u32) -> Result<i64, KernelError> {
        if let Some(&id) = self.surfs.get(&sid) {
            return Ok(id);
        }
        let rec = model
            .surfaces
            .get(sid as usize)
            .ok_or_else(|| KernelError::invalid_input("STEP export: missing surface"))?;
        let id = match rec {
            SurfaceRec::Plane { .. } => {
                let pl = self.axis2(&rec.frame())?;
                self.emit(format!("PLANE('',#{pl})"))
            }
            SurfaceRec::Cylinder { radius, .. } => {
                let pl = self.axis2(&rec.frame())?;
                self.emit(format!(
                    "CYLINDRICAL_SURFACE('',#{pl},{})",
                    fmt_real(*radius)
                ))
            }
            SurfaceRec::Cone {
                radius,
                semi_angle,
                ..
            } => {
                let pl = self.axis2(&rec.frame())?;
                self.emit(format!(
                    "CONICAL_SURFACE('',#{pl},{},{})",
                    fmt_real(*radius),
                    fmt_real(*semi_angle)
                ))
            }
            SurfaceRec::Sphere { radius, .. } => {
                let pl = self.axis2(&rec.frame())?;
                self.emit(format!(
                    "SPHERICAL_SURFACE('',#{pl},{})",
                    fmt_real(*radius)
                ))
            }
            SurfaceRec::Torus {
                major_radius,
                minor_radius,
                ..
            } => {
                let pl = self.axis2(&rec.frame())?;
                self.emit(format!(
                    "TOROIDAL_SURFACE('',#{pl},{},{})",
                    fmt_real(*major_radius),
                    fmt_real(*minor_radius)
                ))
            }
            SurfaceRec::Nurbs { .. } => self.write_nurbs_surface(rec)?,
        };
        self.surfs.insert(sid, id);
        Ok(id)
    }

    fn axis2(&mut self, frame: &Frame) -> Result<i64, KernelError> {
        let loc = self.point(frame.origin)?;
        let ax = self.direction(frame.z_dir)?;
        let rf = self.direction(frame.x_dir)?;
        Ok(self.emit(format!("AXIS2_PLACEMENT_3D('',#{loc},#{ax},#{rf})")))
    }

    fn point(&mut self, p: Point3) -> Result<i64, KernelError> {
        if !p.is_finite() {
            return Err(KernelError::degenerate("non-finite point in STEP export"));
        }
        let key = quant3(p.x, p.y, p.z);
        if let Some(&id) = self.points.get(&key) {
            return Ok(id);
        }
        let id = self.emit(format!(
            "CARTESIAN_POINT('',({},{},{}))",
            fmt_real(p.x),
            fmt_real(p.y),
            fmt_real(p.z)
        ));
        self.points.insert(key, id);
        Ok(id)
    }

    fn direction(&mut self, v: Vec3) -> Result<i64, KernelError> {
        let n = v
            .normalized()
            .map_err(|e| KernelError::degenerate(e.to_string()))?;
        let key = quant3(n.x, n.y, n.z);
        if let Some(&id) = self.dirs.get(&key) {
            return Ok(id);
        }
        let id = self.emit(format!(
            "DIRECTION('',({},{},{}))",
            fmt_real(n.x),
            fmt_real(n.y),
            fmt_real(n.z)
        ));
        self.dirs.insert(key, id);
        Ok(id)
    }

    fn write_nurbs_curve(&mut self, c: &CurveRec) -> Result<i64, KernelError> {
        let n = c.as_nurbs().ok_or_else(|| {
            KernelError::degenerate("STEP export: invalid NURBS curve")
        })?;
        let mut pts = Vec::with_capacity(n.control_points.len());
        for p in &n.control_points {
            pts.push(self.point(*p)?);
        }
        let (mults, knots) = knot_mults(&n.knots);
        let pts_s = join_ids(&pts);
        let mults_s = join_ints(&mults);
        let knots_s = join_reals(&knots);
        let closed = if n.is_closed() { ".T." } else { ".F." };
        if n.is_rational() {
            let w = join_reals(&n.weights);
            Ok(self.emit(format!(
                "(BOUNDED_CURVE()B_SPLINE_CURVE({degree},({pts_s}),.UNSPECIFIED.,{closed},.F.)B_SPLINE_CURVE_WITH_KNOTS(({mults_s}),({knots_s}),.UNSPECIFIED.)CURVE()GEOMETRIC_REPRESENTATION_ITEM()RATIONAL_B_SPLINE_CURVE(({w}))REPRESENTATION_ITEM(''))",
                degree = n.degree
            )))
        } else {
            Ok(self.emit(format!(
                "B_SPLINE_CURVE_WITH_KNOTS('',{degree},({pts_s}),.UNSPECIFIED.,{closed},.F.,({mults_s}),({knots_s}),.UNSPECIFIED.)",
                degree = n.degree
            )))
        }
    }

    fn write_nurbs_surface(&mut self, rec: &SurfaceRec) -> Result<i64, KernelError> {
        let s = rec.as_nurbs().ok_or_else(|| {
            KernelError::degenerate("STEP export: invalid NURBS surface")
        })?;
        let mut rows = Vec::with_capacity(s.nv());
        for row in &s.control_points {
            let mut ids = Vec::with_capacity(row.len());
            for p in row {
                ids.push(self.point(*p)?);
            }
            rows.push(format!("({})", join_ids(&ids)));
        }
        let net = rows.join(",");
        let (um, uk) = knot_mults(&s.knots_u);
        let (vm, vk) = knot_mults(&s.knots_v);
        if s.is_rational() {
            let mut wrows = Vec::new();
            for row in &s.weights {
                wrows.push(format!("({})", join_reals(row)));
            }
            Ok(self.emit(format!(
                "(BOUNDED_SURFACE()B_SPLINE_SURFACE({du},{dv},({net}),.UNSPECIFIED.,.F.,.F.,.F.)B_SPLINE_SURFACE_WITH_KNOTS(({um}),({vm}),({uk}),({vk}),.UNSPECIFIED.)GEOMETRIC_REPRESENTATION_ITEM()RATIONAL_B_SPLINE_SURFACE(({w}))REPRESENTATION_ITEM('')SURFACE())",
                du = s.degree_u,
                dv = s.degree_v,
                um = join_ints(&um),
                vm = join_ints(&vm),
                uk = join_reals(&uk),
                vk = join_reals(&vk),
                w = wrows.join(","),
            )))
        } else {
            Ok(self.emit(format!(
                "B_SPLINE_SURFACE_WITH_KNOTS('',{du},{dv},({net}),.UNSPECIFIED.,.F.,.F.,.F.,({um}),({vm}),({uk}),({vk}),.UNSPECIFIED.)",
                du = s.degree_u,
                dv = s.degree_v,
                um = join_ints(&um),
                vm = join_ints(&vm),
                uk = join_reals(&uk),
                vk = join_reals(&vk),
            )))
        }
    }
}

fn knot_mults(knots: &[f64]) -> (Vec<i32>, Vec<f64>) {
    let mut unique = Vec::new();
    let mut mults = Vec::new();
    for &k in knots {
        if unique
            .last()
            .is_some_and(|u: &f64| (k - *u).abs() <= 1e-15)
        {
            if let Some(m) = mults.last_mut() {
                *m += 1;
            }
        } else {
            unique.push(k);
            mults.push(1);
        }
    }
    (mults, unique)
}

fn join_ints(v: &[i32]) -> String {
    v.iter()
        .map(|x| x.to_string())
        .collect::<Vec<_>>()
        .join(",")
}

fn join_reals(v: &[f64]) -> String {
    v.iter().map(|x| fmt_real(*x)).collect::<Vec<_>>().join(",")
}

fn walk_loop(model: &Model, first: CoedgeId) -> Result<Vec<(EdgeId, bool)>, KernelError> {
    let mut out = Vec::new();
    let mut cur = first;
    let n = model.coedges.len();
    for _ in 0..=n {
        let c = model
            .coedges
            .get(cur.0 as usize)
            .ok_or_else(|| KernelError::invalid_input("STEP export: missing coedge"))?;
        out.push((c.edge, c.reversed));
        cur = c.next;
        if cur == first {
            return Ok(out);
        }
    }
    Err(KernelError::invalid_input("STEP export: loop does not close"))
}

fn join_ids(ids: &[i64]) -> String {
    ids.iter()
        .map(|id| format!("#{id}"))
        .collect::<Vec<_>>()
        .join(",")
}

fn step_string(s: &str) -> String {
    let mut out = String::from("'");
    for c in s.chars() {
        if c == '\'' {
            out.push_str("''");
        } else {
            out.push(c);
        }
    }
    out.push('\'');
    out
}

fn quant3(x: f64, y: f64, z: f64) -> [i64; 3] {
    let q = |v: f64| (v / MODEL_TOL_MM).round() as i64;
    [q(x), q(y), q(z)]
}

fn fmt_real(x: f64) -> String {
    if !x.is_finite() {
        return "0.".into();
    }
    if x.abs() < 1e-15 {
        return "0.".into();
    }
    let raw = if x.abs() >= 1e7 || x.abs() < 1e-6 {
        format!("{:.14E}", x).replace('e', "E")
    } else {
        format!("{:.14}", x)
    };
    if !raw.contains('.') && !raw.contains('E') {
        return format!("{raw}.");
    }
    if let Some(epos) = raw.find('E') {
        let (mant, exp) = raw.split_at(epos);
        let mant = trim_frac(mant);
        format!("{mant}{exp}")
    } else {
        trim_frac(&raw)
    }
}

fn trim_frac(s: &str) -> String {
    if let Some(dot) = s.find('.') {
        let (ip, frac) = s.split_at(dot + 1);
        let frac = frac.trim_end_matches('0');
        if frac.is_empty() {
            ip.to_string()
        } else {
            format!("{ip}{frac}")
        }
    } else {
        format!("{s}.")
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fmt_real_has_decimal() {
        assert_eq!(fmt_real(0.0), "0.");
        assert_eq!(fmt_real(20.0), "20.");
        assert!(fmt_real(1.5).starts_with("1.5"));
    }

    #[test]
    fn step_string_escapes_quotes() {
        assert_eq!(step_string("it's"), "'it''s'");
    }
}
