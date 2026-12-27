//! Assemblies and instances: shared B-Rep referenced by transform, never copied
//! until an explicit flatten.

use serde::{Deserialize, Serialize};

use cad_geom_curves::{Point3, Vec3};

use crate::api::KernelError;
use crate::math::{Mat4, MODEL_TOL_MM};
use crate::mesh::{
    tessellate, EdgePolyline, FaceGroup, MeshBuffers, TessellateOptions, VertexPosition,
};
use crate::ops::boolean::{assemble_pieces, FacePiece};
use crate::ops::builder::append_model;
use crate::ops::mass::{mass_properties, MassProperties};
use crate::ops::pieces::face_to_piece;
use crate::ops::transform::transform_model;
use crate::provenance::{escape_id_part, EntityId, FeatureRole, Provenance};
use crate::topo::{
    Assembly, AssemblyId, BodyId, Instance, InstanceId, InstanceTarget, Model, Transform3,
};

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct CreateAssemblyInput {
    pub model: Model,
    pub name: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct AddInstanceInput {
    pub model: Model,
    pub assembly_id: u32,
    pub name: String,
    pub target: InstanceTarget,
    #[serde(default)]
    pub transform: Transform3,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct RemoveInstanceInput {
    pub model: Model,
    pub assembly_id: u32,
    pub instance_id: u32,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct TransformInstanceInput {
    pub model: Model,
    pub instance_id: u32,
    pub transform: Transform3,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct LinearPatternInstancesInput {
    pub model: Model,
    pub assembly_id: u32,
    pub target: InstanceTarget,
    pub count: u32,
    pub spacing: f64,
    pub direction: [f64; 3],
    #[serde(default)]
    pub name_prefix: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct CircularPatternInstancesInput {
    pub model: Model,
    pub assembly_id: u32,
    pub target: InstanceTarget,
    pub count: u32,
    pub angle: f64,
    pub axis_origin: [f64; 3],
    pub axis_direction: [f64; 3],
    #[serde(default)]
    pub name_prefix: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct AssemblyRefInput {
    pub model: Model,
    pub assembly_id: u32,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct TessellateAssemblyInput {
    pub model: Model,
    pub assembly_id: u32,
    #[serde(default)]
    pub options: Option<TessellateOptions>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct AssemblyEdit {
    pub model: Model,
    pub assembly_id: Option<u32>,
    pub instance_id: Option<u32>,
}

fn asm_prov(name: &str) -> Provenance {
    Provenance::Feature {
        feature_id: name.into(),
        source: None,
        role: FeatureRole::Assembly,
    }
}

fn inst_prov(assembly: &str, name: &str) -> Provenance {
    Provenance::Feature {
        feature_id: assembly.into(),
        source: Some(name.into()),
        role: FeatureRole::Instance {
            name: name.into(),
        },
    }
}

pub fn create_assembly(model: &Model, name: &str) -> Result<(Model, AssemblyId), KernelError> {
    if name.trim().is_empty() {
        return Err(KernelError::invalid_input("assembly name must be non-empty"));
    }
    let mut out = model.clone();
    let id = AssemblyId(out.assemblies.len() as u32);
    let prov = asm_prov(name);
    out.assemblies.push(Assembly {
        name: name.into(),
        instances: Vec::new(),
        provenance: prov,
        stable_id: EntityId(format!("a:asm/{}", escape_id_part(name))),
    });
    Ok((out, id))
}

pub fn add_instance(
    model: &Model,
    assembly_id: AssemblyId,
    name: &str,
    target: InstanceTarget,
    transform: Transform3,
) -> Result<(Model, InstanceId), KernelError> {
    let mut out = model.clone();
    validate_target(&out, target)?;
    let asm_idx = assembly_id.0 as usize;
    if asm_idx >= out.assemblies.len() {
        return Err(KernelError::invalid_input(format!(
            "unknown assembly {}",
            assembly_id.0
        )));
    }
    if instance_would_cycle(&out, assembly_id, target) {
        return Err(KernelError::invalid_input(
            "cyclic assembly reference is not allowed",
        ));
    }
    let asm_name = out.assemblies[asm_idx].name.clone();
    let inst_name = if name.trim().is_empty() {
        format!("i{}", out.instances.len())
    } else {
        name.to_string()
    };
    let id = InstanceId(out.instances.len() as u32);
    let prov = inst_prov(&asm_name, &inst_name);
    out.instances.push(Instance {
        name: inst_name.clone(),
        target,
        transform,
        provenance: prov,
        stable_id: EntityId(format!(
            "i:asm/{}/{}",
            escape_id_part(&asm_name),
            escape_id_part(&inst_name)
        )),
    });
    out.assemblies[asm_idx].instances.push(id);
    Ok((out, id))
}

pub fn remove_instance(
    model: &Model,
    assembly_id: AssemblyId,
    instance_id: InstanceId,
) -> Result<Model, KernelError> {
    let mut out = model.clone();
    let asm_idx = assembly_id.0 as usize;
    if asm_idx >= out.assemblies.len() {
        return Err(KernelError::invalid_input(format!(
            "unknown assembly {}",
            assembly_id.0
        )));
    }
    let before = out.assemblies[asm_idx].instances.len();
    out.assemblies[asm_idx]
        .instances
        .retain(|id| *id != instance_id);
    if out.assemblies[asm_idx].instances.len() == before {
        return Err(KernelError::invalid_input(format!(
            "instance {} is not in assembly {}",
            instance_id.0, assembly_id.0
        )));
    }
    Ok(out)
}

pub fn transform_instance(
    model: &Model,
    instance_id: InstanceId,
    transform: Transform3,
) -> Result<Model, KernelError> {
    let mut out = model.clone();
    let idx = instance_id.0 as usize;
    if idx >= out.instances.len() {
        return Err(KernelError::invalid_input(format!(
            "unknown instance {}",
            instance_id.0
        )));
    }
    out.instances[idx].transform = transform;
    Ok(out)
}

pub fn linear_pattern_instances(
    model: &Model,
    assembly_id: AssemblyId,
    target: InstanceTarget,
    count: u32,
    spacing: f64,
    direction: Vec3,
    name_prefix: &str,
) -> Result<Model, KernelError> {
    if count < 1 {
        return Err(KernelError::invalid_input("pattern count must be >= 1"));
    }
    if !spacing.is_finite() || (count > 1 && spacing.abs() <= MODEL_TOL_MM) {
        return Err(KernelError::invalid_input(
            "pattern spacing must be non-zero and finite",
        ));
    }
    let dir = direction
        .normalized()
        .map_err(|_| KernelError::invalid_input("pattern direction is zero"))?;
    let prefix = if name_prefix.is_empty() {
        "lin"
    } else {
        name_prefix
    };
    let mut out = model.clone();
    for i in 0..count {
        let t = Transform3::translation(
            dir.x * spacing * i as f64,
            dir.y * spacing * i as f64,
            dir.z * spacing * i as f64,
        );
        let name = format!("{prefix}-{i}");
        let (next, _) = add_instance(&out, assembly_id, &name, target, t)?;
        out = next;
    }
    Ok(out)
}

pub fn circular_pattern_instances(
    model: &Model,
    assembly_id: AssemblyId,
    target: InstanceTarget,
    count: u32,
    angle: f64,
    origin: Point3,
    axis: Vec3,
    name_prefix: &str,
) -> Result<Model, KernelError> {
    if count < 1 {
        return Err(KernelError::invalid_input("pattern count must be >= 1"));
    }
    if !angle.is_finite() || (count > 1 && angle.abs() <= 1e-15) {
        return Err(KernelError::invalid_input(
            "pattern angle must be non-zero and finite",
        ));
    }
    let prefix = if name_prefix.is_empty() {
        "circ"
    } else {
        name_prefix
    };
    let mut out = model.clone();
    for i in 0..count {
        let m = Mat4::rotation_about(origin, axis, angle * i as f64);
        let t = Transform3::from_matrix(m.m);
        let name = format!("{prefix}-{i}");
        let (next, _) = add_instance(&out, assembly_id, &name, target, t)?;
        out = next;
    }
    Ok(out)
}

/// Instantiate referenced bodies (composing nested assembly transforms) into
/// a B-Rep-only model. Geometry is copied only in this explicit step.
pub fn flatten_assembly(model: &Model, assembly_id: AssemblyId) -> Result<Model, KernelError> {
    let placements = collect_placements(model, assembly_id, Mat4::identity())?;
    if placements.is_empty() {
        return Err(KernelError::invalid_input("assembly has no body instances"));
    }
    let mut out: Option<Model> = None;
    for (body, xf) in placements {
        let proto = extract_body(model, body)?;
        let moved = transform_model(&proto, xf)?;
        out = Some(match out {
            None => moved,
            Some(acc) => append_model(&acc, &moved)?,
        });
    }
    out.ok_or_else(|| KernelError::invalid_input("assembly has no body instances"))
}

pub fn assembly_mass_properties(
    model: &Model,
    assembly_id: AssemblyId,
) -> Result<MassProperties, KernelError> {
    let placements = collect_placements(model, assembly_id, Mat4::identity())?;
    if placements.is_empty() {
        return Ok(MassProperties {
            volume: 0.0,
            surface_area: 0.0,
            bbox_min: [0.0, 0.0, 0.0],
            bbox_max: [0.0, 0.0, 0.0],
        });
    }
    let mut volume = 0.0;
    let mut surface_area = 0.0;
    let (mut bbox_min, mut bbox_max) = ([f64::INFINITY; 3], [f64::NEG_INFINITY; 3]);
    for (body, xf) in placements {
        let proto = extract_body(model, body)?;
        let mass = mass_properties(&proto)?;
        let det = xf.determinant3().abs();
        volume += mass.volume * det;
        // Uniform-scale approximation of area; rigid det=1 keeps area.
        let area_scale = if det > 0.0 { det.powf(2.0 / 3.0) } else { 0.0 };
        surface_area += mass.surface_area * area_scale;
        expand_transformed_bbox(&mut bbox_min, &mut bbox_max, mass.bbox_min, mass.bbox_max, xf);
    }
    if !bbox_min[0].is_finite() {
        bbox_min = [0.0, 0.0, 0.0];
        bbox_max = [0.0, 0.0, 0.0];
    }
    Ok(MassProperties {
        volume,
        surface_area,
        bbox_min,
        bbox_max,
    })
}

pub fn assembly_bbox(
    model: &Model,
    assembly_id: AssemblyId,
) -> Result<([f64; 3], [f64; 3]), KernelError> {
    let mass = assembly_mass_properties(model, assembly_id)?;
    Ok((mass.bbox_min, mass.bbox_max))
}

/// Tessellate each unique body once, then emit transformed copies tagged with
/// instance stable ids. Does not duplicate B-Rep in the model.
pub fn tessellate_assembly(
    model: &Model,
    assembly_id: AssemblyId,
    opts: TessellateOptions,
) -> Result<MeshBuffers, KernelError> {
    let leaves = collect_leaf_instances(model, assembly_id, Mat4::identity())?;
    let mut cache: Vec<(u32, MeshBuffers)> = Vec::new();
    let mut mesh = MeshBuffers::default();
    for (inst_id, body, xf) in leaves {
        let proto = if let Some((_, m)) = cache.iter().find(|(b, _)| *b == body.0) {
            m.clone()
        } else {
            let extracted = extract_body(model, body)?;
            let m = tessellate(&extracted, opts)?;
            cache.push((body.0, m.clone()));
            m
        };
        let inst_sid = model
            .instances
            .get(inst_id.0 as usize)
            .map(|i| i.stable_id.clone());
        append_transformed_mesh(&mut mesh, &proto, xf, inst_sid);
    }
    Ok(mesh)
}

pub fn create_assembly_from_input(input: &CreateAssemblyInput) -> Result<AssemblyEdit, KernelError> {
    let (model, id) = create_assembly(&input.model, &input.name)?;
    Ok(AssemblyEdit {
        model,
        assembly_id: Some(id.0),
        instance_id: None,
    })
}

pub fn add_instance_from_input(input: &AddInstanceInput) -> Result<AssemblyEdit, KernelError> {
    let (model, id) = add_instance(
        &input.model,
        AssemblyId(input.assembly_id),
        &input.name,
        input.target,
        input.transform,
    )?;
    Ok(AssemblyEdit {
        model,
        assembly_id: Some(input.assembly_id),
        instance_id: Some(id.0),
    })
}

pub fn remove_instance_from_input(input: &RemoveInstanceInput) -> Result<AssemblyEdit, KernelError> {
    let model = remove_instance(
        &input.model,
        AssemblyId(input.assembly_id),
        InstanceId(input.instance_id),
    )?;
    Ok(AssemblyEdit {
        model,
        assembly_id: Some(input.assembly_id),
        instance_id: None,
    })
}

pub fn transform_instance_from_input(
    input: &TransformInstanceInput,
) -> Result<AssemblyEdit, KernelError> {
    let model = transform_instance(&input.model, InstanceId(input.instance_id), input.transform)?;
    Ok(AssemblyEdit {
        model,
        assembly_id: None,
        instance_id: Some(input.instance_id),
    })
}

pub fn linear_pattern_instances_from_input(
    input: &LinearPatternInstancesInput,
) -> Result<AssemblyEdit, KernelError> {
    let model = linear_pattern_instances(
        &input.model,
        AssemblyId(input.assembly_id),
        input.target,
        input.count,
        input.spacing,
        Vec3::new(input.direction[0], input.direction[1], input.direction[2]),
        &input.name_prefix,
    )?;
    Ok(AssemblyEdit {
        model,
        assembly_id: Some(input.assembly_id),
        instance_id: None,
    })
}

pub fn circular_pattern_instances_from_input(
    input: &CircularPatternInstancesInput,
) -> Result<AssemblyEdit, KernelError> {
    let model = circular_pattern_instances(
        &input.model,
        AssemblyId(input.assembly_id),
        input.target,
        input.count,
        input.angle,
        Point3::new(
            input.axis_origin[0],
            input.axis_origin[1],
            input.axis_origin[2],
        ),
        Vec3::new(
            input.axis_direction[0],
            input.axis_direction[1],
            input.axis_direction[2],
        ),
        &input.name_prefix,
    )?;
    Ok(AssemblyEdit {
        model,
        assembly_id: Some(input.assembly_id),
        instance_id: None,
    })
}

pub fn flatten_from_input(input: &AssemblyRefInput) -> Result<Model, KernelError> {
    flatten_assembly(&input.model, AssemblyId(input.assembly_id))
}

pub fn assembly_mass_from_input(input: &AssemblyRefInput) -> Result<MassProperties, KernelError> {
    assembly_mass_properties(&input.model, AssemblyId(input.assembly_id))
}

pub fn tessellate_assembly_from_input(
    input: &TessellateAssemblyInput,
) -> Result<MeshBuffers, KernelError> {
    tessellate_assembly(
        &input.model,
        AssemblyId(input.assembly_id),
        input.options.unwrap_or_default(),
    )
}

fn validate_target(model: &Model, target: InstanceTarget) -> Result<(), KernelError> {
    match target {
        InstanceTarget::Body { id } => {
            if id.0 as usize >= model.bodies.len() {
                Err(KernelError::invalid_input(format!(
                    "unknown body {}",
                    id.0
                )))
            } else {
                Ok(())
            }
        }
        InstanceTarget::Assembly { id } => {
            if id.0 as usize >= model.assemblies.len() {
                Err(KernelError::invalid_input(format!(
                    "unknown assembly {}",
                    id.0
                )))
            } else {
                Ok(())
            }
        }
    }
}

/// True if placing `target` inside `parent` would create a cycle.
pub fn instance_would_cycle(model: &Model, parent: AssemblyId, target: InstanceTarget) -> bool {
    let InstanceTarget::Assembly { id: child } = target else {
        return false;
    };
    if child == parent {
        return true;
    }
    reaches(model, child, parent)
}

fn reaches(model: &Model, from: AssemblyId, goal: AssemblyId) -> bool {
    let n = model.assemblies.len();
    let start = from.0 as usize;
    let goal_i = goal.0 as usize;
    if start >= n || goal_i >= n {
        return false;
    }
    let mut stack = vec![start];
    let mut seen = vec![false; n];
    seen[start] = true;
    while let Some(cur) = stack.pop() {
        if cur == goal_i {
            return true;
        }
        for iid in &model.assemblies[cur].instances {
            let Some(inst) = model.instances.get(iid.0 as usize) else {
                continue;
            };
            let InstanceTarget::Assembly { id } = inst.target else {
                continue;
            };
            let c = id.0 as usize;
            if c >= n {
                continue;
            }
            if !seen[c] {
                seen[c] = true;
                stack.push(c);
            }
        }
    }
    false
}

fn collect_placements(
    model: &Model,
    assembly_id: AssemblyId,
    xf: Mat4,
) -> Result<Vec<(BodyId, Mat4)>, KernelError> {
    collect_placements_inner(model, assembly_id, xf, &mut Vec::new())
}

fn collect_placements_inner(
    model: &Model,
    assembly_id: AssemblyId,
    xf: Mat4,
    stack: &mut Vec<u32>,
) -> Result<Vec<(BodyId, Mat4)>, KernelError> {
    let idx = assembly_id.0;
    if stack.contains(&idx) {
        return Err(KernelError::invalid_input(
            "cyclic assembly reference is not allowed",
        ));
    }
    if idx as usize >= model.assemblies.len() {
        return Err(KernelError::invalid_input(format!(
            "unknown assembly {idx}"
        )));
    }
    stack.push(idx);
    let mut out = Vec::new();
    let inst_ids = model.assemblies[idx as usize].instances.clone();
    for iid in inst_ids {
        let inst = model.instances.get(iid.0 as usize).ok_or_else(|| {
            KernelError::invalid_input(format!("missing instance {}", iid.0))
        })?;
        let composed = xf * Mat4 { m: inst.transform.matrix };
        match inst.target {
            InstanceTarget::Body { id } => out.push((id, composed)),
            InstanceTarget::Assembly { id } => {
                out.extend(collect_placements_inner(model, id, composed, stack)?);
            }
        }
    }
    stack.pop();
    Ok(out)
}

fn collect_leaf_instances(
    model: &Model,
    assembly_id: AssemblyId,
    xf: Mat4,
) -> Result<Vec<(InstanceId, BodyId, Mat4)>, KernelError> {
    collect_leaf_inner(model, assembly_id, xf, &mut Vec::new())
}

fn collect_leaf_inner(
    model: &Model,
    assembly_id: AssemblyId,
    xf: Mat4,
    stack: &mut Vec<u32>,
) -> Result<Vec<(InstanceId, BodyId, Mat4)>, KernelError> {
    let idx = assembly_id.0;
    if stack.contains(&idx) {
        return Err(KernelError::invalid_input(
            "cyclic assembly reference is not allowed",
        ));
    }
    if idx as usize >= model.assemblies.len() {
        return Err(KernelError::invalid_input(format!(
            "unknown assembly {idx}"
        )));
    }
    stack.push(idx);
    let mut out = Vec::new();
    let inst_ids = model.assemblies[idx as usize].instances.clone();
    for iid in inst_ids {
        let inst = model.instances.get(iid.0 as usize).ok_or_else(|| {
            KernelError::invalid_input(format!("missing instance {}", iid.0))
        })?;
        let composed = xf * Mat4 { m: inst.transform.matrix };
        match inst.target {
            InstanceTarget::Body { id } => out.push((iid, id, composed)),
            InstanceTarget::Assembly { id } => {
                out.extend(collect_leaf_inner(model, id, composed, stack)?);
            }
        }
    }
    stack.pop();
    Ok(out)
}

fn extract_body(model: &Model, body: BodyId) -> Result<Model, KernelError> {
    let b = model.bodies.get(body.0 as usize).ok_or_else(|| {
        KernelError::invalid_input(format!("unknown body {}", body.0))
    })?;
    // Single-body models already are the prototype; cloning avoids a
    // piece-rebuild that can cancel flux. Assemblies are stripped so
    // transform/flatten operate on B-Rep only.
    if model.bodies.len() == 1 {
        let mut proto = model.clone();
        proto.assemblies.clear();
        proto.instances.clear();
        return Ok(proto);
    }
    let mut face_ids = Vec::new();
    for sid in &b.solids {
        let solid = model.solids.get(sid.0 as usize).ok_or_else(|| {
            KernelError::invalid_input(format!("missing solid {}", sid.0))
        })?;
        collect_shell_faces(model, solid.outer, &mut face_ids);
        for v in &solid.voids {
            collect_shell_faces(model, *v, &mut face_ids);
        }
    }
    for sh in &b.sheets {
        let sheet = model.sheets.get(sh.0 as usize).ok_or_else(|| {
            KernelError::invalid_input(format!("missing sheet {}", sh.0))
        })?;
        collect_shell_faces(model, sheet.shell, &mut face_ids);
    }
    if face_ids.is_empty() {
        // Single-body models store all faces on body 0.
        if model.bodies.len() == 1 {
            let mut proto = model.clone();
            proto.assemblies.clear();
            proto.instances.clear();
            return Ok(proto);
        }
        return Err(KernelError::invalid_input("body has no faces"));
    }
    let mut pieces: Vec<FacePiece> = Vec::new();
    for fid in face_ids {
        pieces.push(face_to_piece(model, fid)?);
    }
    let as_sheet = b.solids.is_empty();
    assemble_pieces(&pieces, as_sheet)
}

fn collect_shell_faces(model: &Model, shell: crate::topo::ShellId, out: &mut Vec<crate::topo::FaceId>) {
    if let Some(s) = model.shells.get(shell.0 as usize) {
        for f in &s.faces {
            if !out.contains(f) {
                out.push(*f);
            }
        }
    }
}

fn expand_transformed_bbox(
    bbox_min: &mut [f64; 3],
    bbox_max: &mut [f64; 3],
    mn: [f64; 3],
    mx: [f64; 3],
    xf: Mat4,
) {
    for &x in &[mn[0], mx[0]] {
        for &y in &[mn[1], mx[1]] {
            for &z in &[mn[2], mx[2]] {
                let p = xf.transform_point(Point3::new(x, y, z));
                bbox_min[0] = bbox_min[0].min(p.x);
                bbox_min[1] = bbox_min[1].min(p.y);
                bbox_min[2] = bbox_min[2].min(p.z);
                bbox_max[0] = bbox_max[0].max(p.x);
                bbox_max[1] = bbox_max[1].max(p.y);
                bbox_max[2] = bbox_max[2].max(p.z);
            }
        }
    }
}

fn append_transformed_mesh(
    dst: &mut MeshBuffers,
    src: &MeshBuffers,
    xf: Mat4,
    instance_id: Option<EntityId>,
) {
    let voff = (dst.positions.len() / 3) as u32;
    let tri_base = (dst.indices.len() / 3) as u32;
    for chunk in src.positions.chunks(3) {
        if chunk.len() < 3 {
            break;
        }
        let p = xf.transform_point(Point3::new(
            chunk[0] as f64,
            chunk[1] as f64,
            chunk[2] as f64,
        ));
        dst.positions.push(p.x as f32);
        dst.positions.push(p.y as f32);
        dst.positions.push(p.z as f32);
    }
    for idx in &src.indices {
        dst.indices.push(idx + voff);
    }
    for g in &src.face_groups {
        dst.face_groups.push(FaceGroup {
            tri_start: g.tri_start + tri_base,
            tri_count: g.tri_count,
            face_id: g.face_id.clone(),
            instance_id: instance_id.clone(),
        });
    }
    for e in &src.edge_polylines {
        let mut positions = Vec::with_capacity(e.positions.len());
        for chunk in e.positions.chunks(3) {
            if chunk.len() < 3 {
                break;
            }
            let p = xf.transform_point(Point3::new(
                chunk[0] as f64,
                chunk[1] as f64,
                chunk[2] as f64,
            ));
            positions.push(p.x as f32);
            positions.push(p.y as f32);
            positions.push(p.z as f32);
        }
        dst.edge_polylines.push(EdgePolyline {
            positions,
            edge_id: e.edge_id.clone(),
            instance_id: instance_id.clone(),
        });
    }
    for v in &src.vertices {
        let p = xf.transform_point(Point3::new(
            v.position[0] as f64,
            v.position[1] as f64,
            v.position[2] as f64,
        ));
        dst.vertices.push(VertexPosition {
            position: [p.x as f32, p.y as f32, p.z as f32],
            vertex_id: v.vertex_id.clone(),
            instance_id: instance_id.clone(),
        });
    }
}

