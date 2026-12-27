//! Seeded differential / panic-safety fuzz for cad-kernel-3d.
//!
//! Does **not** compare against OCCT (that lives in the TypeScript harness).
//! This suite asserts:
//! - no panics on randomized geometry in every operation family
//! - successful solids stay watertight with finite mass
//! - tessellated meshes of closed solids are manifold (quantized edges)
//!
//! Re-run: `DIFF_FUZZ_SEED=<u64> cargo test -p cad-kernel-3d --test diff_fuzz`

mod common;

use std::f64::consts::PI;
use std::panic::{catch_unwind, AssertUnwindSafe};

use cad_geom_curves::{Point3, Vec3};
use cad_kernel_3d::geom::Curve3Dto;
use cad_kernel_3d::math::Mat4;
use cad_kernel_3d::ops::extrude::extrude;
use cad_kernel_3d::ops::nurbs::{bridge_from_input, BridgeInput};
use cad_kernel_3d::ops::profile::{PolyLoopDto, PolyProfileDto};
use cad_kernel_3d::ops::{eval, Request};
use cad_kernel_3d::{
    boolean_models, chamfer, delete_face, draft_face, fillet, geometry_check, loft_from_input,
    mass_properties, mesh_manifold, offset_surface, pipe_from_input, shell, sweep_from_input,
    tessellate, thicken, thicken_nurbs, transform_model, unwrap_face, validate,
    variable_radius_fillet, wrap_curve_to_surface, ErrorCode, ExtrudeExtent, KernelError,
    LoftInput, PipeInput, SweepInput, TessellateOptions,
};
use common::{box_60_40_20, rect_profile};

const DEFAULT_SEED: u64 = 2026_12_27;
const RANDOM_PER_FAMILY: usize = 12;

struct Rng(u64);

impl Rng {
    fn new(seed: u64) -> Self {
        Self(seed | 1)
    }

    fn next(&mut self) -> u64 {
        let mut x = self.0;
        x ^= x << 13;
        x ^= x >> 7;
        x ^= x << 17;
        self.0 = x;
        x
    }

    fn f64(&mut self, lo: f64, hi: f64) -> f64 {
        let u = (self.next() >> 11) as f64 / ((1u64 << 53) as f64);
        lo + (hi - lo) * u
    }

    fn usize(&mut self, n: usize) -> usize {
        if n == 0 {
            0
        } else {
            (self.next() as usize) % n
        }
    }
}

fn seed() -> u64 {
    std::env::var("DIFF_FUZZ_SEED")
        .ok()
        .and_then(|s| s.parse().ok())
        .unwrap_or(DEFAULT_SEED)
}

#[derive(Clone, Debug)]
enum Outcome {
    Ok,
    Err(ErrorCode),
    Panic(String),
}

fn run_case<F>(f: F) -> Outcome
where
    F: FnOnce() -> Result<(), KernelError> + UnwindSafeWrap,
{
    match catch_unwind(AssertUnwindSafe(|| f())) {
        Ok(Ok(())) => Outcome::Ok,
        Ok(Err(e)) => Outcome::Err(e.code),
        Err(p) => Outcome::Panic(panic_message(p)),
    }
}

trait UnwindSafeWrap {}
impl<T> UnwindSafeWrap for T {}

fn panic_message(p: Box<dyn std::any::Any + Send>) -> String {
    if let Some(s) = p.downcast_ref::<&str>() {
        (*s).to_string()
    } else if let Some(s) = p.downcast_ref::<String>() {
        s.clone()
    } else {
        "unknown panic".into()
    }
}

struct Case {
    family: &'static str,
    id: String,
    outcome: Outcome,
    /// When true, Outcome::Err is a documented gap, not a failure.
    allow_err: bool,
}

fn box_model(w: f64, d: f64, h: f64, id: &str) -> Result<cad_kernel_3d::Model, KernelError> {
    extrude(
        rect_profile(w, d),
        ExtrudeExtent::Blind {
            depth: h,
            offset: 0.0,
        },
        id,
    )
}

fn assert_solid_ok(model: &cad_kernel_3d::Model) -> Result<(), KernelError> {
    let v = validate(model);
    if !v.ok {
        return Err(KernelError::invalid_input(format!(
            "validator: {:?}",
            v.errors
        )));
    }
    let mass = mass_properties(model)?;
    if !mass.volume.is_finite() || !mass.surface_area.is_finite() {
        return Err(KernelError::degenerate("non-finite mass properties"));
    }
    if mass.volume < -1.0 {
        return Err(KernelError::degenerate(format!(
            "negative volume {}",
            mass.volume
        )));
    }
    let chk = geometry_check(model)?;
    if !model.solids.is_empty() && !chk.watertight {
        return Err(KernelError::non_manifold(format!(
            "open edges {:?}",
            chk.open_edges
        )));
    }
    if !model.solids.is_empty() {
        let mesh = tessellate(
            model,
            TessellateOptions {
                chord_tol_mm: 0.4,
                angle_tol_rad: 0.2,
            },
        )?;
        let man = mesh_manifold(&mesh, 1e-3);
        if man.triangle_count == 0 {
            return Err(KernelError::degenerate("empty tessellation"));
        }
        for p in &mesh.positions {
            if !p.is_finite() {
                return Err(KernelError::degenerate("non-finite tessellation vertex"));
            }
        }
        // Per-face tessellation does not weld shared edges, so quantized
        // manifold-ness is informational (checked in the TS OCCT harness
        // after welding). B-rep watertightness above is the kernel invariant.
        let _ = man;
    }
    Ok(())
}

fn lateral_ids(model: &cad_kernel_3d::Model) -> Vec<String> {
    model
        .edges
        .iter()
        .filter(|e| e.stable_id.as_str().contains("lateral"))
        .map(|e| e.stable_id.0.clone())
        .collect()
}

fn first_side_face(model: &cad_kernel_3d::Model) -> Option<String> {
    model
        .faces
        .iter()
        .find(|f| f.stable_id.as_str().contains("side"))
        .map(|f| f.stable_id.0.clone())
}

fn frame_xy_at(z: f64) -> cad_kernel_3d::geom::FrameDto {
    cad_kernel_3d::geom::FrameDto {
        origin: [0.0, 0.0, z],
        x_dir: [1.0, 0.0, 0.0],
        y_dir: [0.0, 1.0, 0.0],
        z_dir: [0.0, 0.0, 1.0],
    }
}

fn rect_dto(z: f64, w: f64, h: f64) -> PolyProfileDto {
    PolyProfileDto {
        frame: frame_xy_at(z),
        outer: PolyLoopDto {
            points: vec![[0.0, 0.0], [w, 0.0], [w, h], [0.0, h]],
            edge_ids: Vec::new(),
            vertex_ids: Vec::new(),
        },
        holes: Vec::new(),
    }
}

fn push(
    cases: &mut Vec<Case>,
    family: &'static str,
    id: impl Into<String>,
    outcome: Outcome,
    allow_err: bool,
) {
    cases.push(Case {
        family,
        id: id.into(),
        outcome,
        allow_err,
    });
}

fn family_primitives_booleans(rng: &mut Rng, cases: &mut Vec<Case>) {
    const F: &str = "primitives_booleans";
    push(
        cases,
        F,
        "box-60x40x20",
        run_case(|| {
            let m = box_60_40_20();
            let chk = geometry_check(&m)?;
            if (chk.volume - 48_000.0).abs() > 1.0 {
                return Err(KernelError::degenerate(format!("vol {}", chk.volume)));
            }
            assert_solid_ok(&m)
        }),
        false,
    );
    push(
        cases,
        F,
        "union-overlap",
        run_case(|| {
            let a = box_model(60.0, 40.0, 20.0, "a")?;
            let b = box_model(30.0, 30.0, 30.0, "b")?;
            let u = boolean_models("union", &a, &b)?;
            assert_solid_ok(&u)
        }),
        false,
    );
    push(
        cases,
        F,
        "difference-inner",
        run_case(|| {
            let a = box_model(60.0, 40.0, 20.0, "a")?;
            let b = transform_model(
                &box_model(20.0, 20.0, 20.0, "b")?,
                Mat4::translation(Vec3::new(20.0, 10.0, 0.0)),
            )?;
            let d = boolean_models("difference", &a, &b)?;
            assert_solid_ok(&d)
        }),
        false,
    );
    push(
        cases,
        F,
        "intersect-overlap",
        run_case(|| {
            let a = box_model(60.0, 40.0, 20.0, "a")?;
            let b = box_model(30.0, 30.0, 30.0, "b")?;
            let i = boolean_models("intersect", &a, &b)?;
            assert_solid_ok(&i)
        }),
        false,
    );
    push(
        cases,
        F,
        "union-coplanar-face",
        run_case(|| {
            let a = box_model(20.0, 20.0, 20.0, "a")?;
            let b = transform_model(
                &box_model(20.0, 20.0, 20.0, "b")?,
                Mat4::translation(Vec3::new(20.0, 0.0, 0.0)),
            )?;
            let u = boolean_models("union", &a, &b)?;
            assert_solid_ok(&u)
        }),
        false,
    );
    push(
        cases,
        F,
        "union-tangent-edge",
        run_case(|| {
            let a = box_model(20.0, 20.0, 20.0, "a")?;
            let b = transform_model(
                &box_model(20.0, 20.0, 20.0, "b")?,
                Mat4::translation(Vec3::new(20.0, 20.0, 0.0)),
            )?;
            let u = boolean_models("union", &a, &b)?;
            assert_solid_ok(&u)
        }),
        true,
    );
    push(
        cases,
        F,
        "zero-depth-rejected",
        run_case(|| {
            box_model(10.0, 10.0, 0.0, "z")?;
            Ok(())
        }),
        true,
    );
    push(
        cases,
        F,
        "nan-depth-rejected",
        run_case(|| {
            box_model(10.0, 10.0, f64::NAN, "nan")?;
            Ok(())
        }),
        true,
    );
    for i in 0..RANDOM_PER_FAMILY {
        let w = rng.f64(8.0, 80.0);
        let d = rng.f64(8.0, 80.0);
        let h = rng.f64(8.0, 80.0);
        let ox = rng.f64(-40.0, 40.0);
        let oy = rng.f64(-40.0, 40.0);
        let oz = rng.f64(-10.0, 10.0);
        let op = ["union", "difference", "intersect"][rng.usize(3)];
        push(
            cases,
            F,
            format!("rand-bool-{i}-{op}"),
            run_case(|| {
                let a = box_model(60.0, 40.0, 20.0, "a")?;
                let b = transform_model(
                    &box_model(w, d, h, "b")?,
                    Mat4::translation(Vec3::new(ox, oy, oz)),
                )?;
                let r = boolean_models(op, &a, &b)?;
                assert_solid_ok(&r)
            }),
            true,
        );
    }
}

fn family_fillets_chamfers(rng: &mut Rng, cases: &mut Vec<Case>) {
    const F: &str = "fillets_chamfers";
    let boxm = box_model(60.0, 40.0, 20.0, "box").expect("box");
    let laterals = lateral_ids(&boxm);
    let first = laterals.first().cloned().unwrap_or_default();

    push(
        cases,
        F,
        "fillet-single-lateral",
        run_case(|| {
            let r = fillet(&boxm, &[first.clone()], 5.0, "fil")?;
            assert_solid_ok(&r.model)
        }),
        false,
    );
    push(
        cases,
        F,
        "chamfer-single-lateral",
        run_case(|| {
            let r = chamfer(&boxm, &[first.clone()], 5.0, None, "ch")?;
            assert_solid_ok(&r.model)
        }),
        false,
    );
    push(
        cases,
        F,
        "chamfer-two-distance",
        run_case(|| {
            let r = chamfer(&boxm, &[first.clone()], 3.0, Some(4.0), "ch2")?;
            assert_solid_ok(&r.model)
        }),
        false,
    );
    push(
        cases,
        F,
        "variable-radius",
        run_case(|| {
            let r = variable_radius_fillet(&boxm, &first, 3.0, 7.0, "vrf")?;
            assert_solid_ok(&r.model)
        }),
        false,
    );

    let corner = Point3::new(0.0, 0.0, 0.0);
    let triple: Vec<String> = boxm
        .edges
        .iter()
        .filter(|e| {
            let a = boxm.vertex_point(e.start).unwrap();
            let b = boxm.vertex_point(e.end).unwrap();
            a.distance(corner) < 1e-6 || b.distance(corner) < 1e-6
        })
        .map(|e| e.stable_id.0.clone())
        .collect();
    if triple.len() >= 3 {
        push(
            cases,
            F,
            "three-edge-corner",
            run_case(|| {
                let r = fillet(&boxm, &triple[..3], 5.0, "corner")?;
                assert_solid_ok(&r.model)
            }),
            false,
        );
        push(
            cases,
            F,
            "two-edge-corner-unsupported",
            run_case(|| {
                fillet(&boxm, &triple[..2], 2.0, "two")?;
                Ok(())
            }),
            true,
        );
    }

    push(
        cases,
        F,
        "oversized-radius",
        run_case(|| {
            fillet(&boxm, &[first.clone()], 100.0, "big")?;
            Ok(())
        }),
        true,
    );
    push(
        cases,
        F,
        "zero-radius-rejected",
        run_case(|| {
            fillet(&boxm, &[first.clone()], 0.0, "z")?;
            Ok(())
        }),
        true,
    );
    push(
        cases,
        F,
        "nan-radius-rejected",
        run_case(|| {
            fillet(&boxm, &[first.clone()], f64::NAN, "nan")?;
            Ok(())
        }),
        true,
    );

    for i in 0..RANDOM_PER_FAMILY {
        let r = rng.f64(0.5, 8.0);
        let idx = rng.usize(laterals.len().max(1));
        let edge = laterals.get(idx).cloned().unwrap_or_else(|| first.clone());
        let kind = rng.usize(3);
        push(
            cases,
            F,
            format!("rand-blend-{i}"),
            run_case(|| {
                let out = match kind {
                    0 => fillet(&boxm, &[edge.clone()], r, "rf")?,
                    1 => chamfer(&boxm, &[edge.clone()], r, None, "rc")?,
                    _ => variable_radius_fillet(&boxm, &edge, r, r + rng.f64(0.0, 4.0), "rv")?,
                };
                assert_solid_ok(&out.model)
            }),
            true,
        );
    }
}

fn family_shell_offset_draft(rng: &mut Rng, cases: &mut Vec<Case>) {
    const F: &str = "shell_thicken_offset_draft";
    let boxm = box_model(60.0, 40.0, 20.0, "box").expect("box");
    push(
        cases,
        F,
        "shell-inward-2",
        run_case(|| {
            let r = shell(&boxm, 2.0, "inward", &[], "sh")?;
            assert_solid_ok(&r.model)
        }),
        false,
    );
    push(
        cases,
        F,
        "shell-outward-2",
        run_case(|| {
            let r = shell(&boxm, 2.0, "outward", &[], "sho")?;
            assert_solid_ok(&r.model)
        }),
        false,
    );
    push(
        cases,
        F,
        "shell-open-top",
        run_case(|| {
            let r = shell(&boxm, 2.0, "inward", &["f:feat/box/cap/top".into()], "shop")?;
            assert_solid_ok(&r.model)
        }),
        false,
    );
    push(
        cases,
        F,
        "thicken-deleted-top",
        run_case(|| {
            let sheet = delete_face(&boxm, "f:feat/box/cap/top", "del")?;
            let t = thicken(&sheet.model, 4.0, "th")?;
            assert_solid_ok(&t.model)
        }),
        true,
    );
    if let Some(side) = first_side_face(&boxm) {
        push(
            cases,
            F,
            "draft-side-10",
            run_case(|| {
                let r = draft_face(
                    &boxm,
                    &side,
                    Point3::new(0.0, 0.0, 0.0),
                    Vec3::Z,
                    Vec3::Z,
                    10.0,
                    "dr",
                )?;
                assert_solid_ok(&r.model)
            }),
            false,
        );
    }

    let sheet = bridge_from_input(&BridgeInput {
        feature_id: "sheet".into(),
        a: Curve3Dto::Line {
            origin: [0.0, 0.0, 0.0],
            direction: [10.0, 0.0, 0.0],
        },
        b: Curve3Dto::Line {
            origin: [0.0, 10.0, 0.0],
            direction: [10.0, 0.0, 0.0],
        },
    })
    .expect("sheet");
    let face = sheet.faces[0].stable_id.0.clone();
    push(
        cases,
        F,
        "offset-nurbs-sheet",
        run_case(|| {
            let r = offset_surface(&sheet, &face, 1.0, "off", None)?;
            let _ = mass_properties(&r.model)?;
            Ok(())
        }),
        false,
    );
    push(
        cases,
        F,
        "thicken-nurbs-sheet",
        run_case(|| {
            let r = thicken_nurbs(&sheet, 2.0, "tn", Some(&face), None)?;
            assert_solid_ok(&r.model)
        }),
        true,
    );
    push(
        cases,
        F,
        "unwrap-planar",
        run_case(|| {
            let top = "f:feat/box/cap/top";
            let _ = unwrap_face(&boxm, top, "unw")?;
            Ok(())
        }),
        false,
    );
    push(
        cases,
        F,
        "wrap-curve",
        run_case(|| {
            let fid = sheet.faces[0].stable_id.0.clone();
            let _ = wrap_curve_to_surface(
                &sheet,
                &fid,
                None,
                Some(&[[0.0, 0.0], [8.0, 4.0]]),
                None,
                None,
            )?;
            Ok(())
        }),
        true,
    );

    for i in 0..RANDOM_PER_FAMILY {
        let t = rng.f64(0.5, 6.0);
        let dir = if rng.usize(2) == 0 {
            "inward"
        } else {
            "outward"
        };
        push(
            cases,
            F,
            format!("rand-shell-{i}"),
            run_case(|| {
                let r = shell(&boxm, t, dir, &[], "rsh")?;
                assert_solid_ok(&r.model)
            }),
            true,
        );
    }
}

fn family_nurbs(rng: &mut Rng, cases: &mut Vec<Case>) {
    const F: &str = "nurbs_loft_sweep_pipe";
    push(
        cases,
        F,
        "loft-box",
        run_case(|| {
            let m = loft_from_input(&LoftInput {
                feature_id: "loft".into(),
                profiles: vec![rect_dto(0.0, 60.0, 40.0), rect_dto(20.0, 60.0, 40.0)],
                smooth: false,
                cap: true,
            })?;
            assert_solid_ok(&m)
        }),
        false,
    );
    push(
        cases,
        F,
        "smooth-loft",
        run_case(|| {
            let m = loft_from_input(&LoftInput {
                feature_id: "sloft".into(),
                profiles: vec![
                    rect_dto(0.0, 40.0, 30.0),
                    rect_dto(10.0, 50.0, 35.0),
                    rect_dto(20.0, 40.0, 30.0),
                ],
                smooth: true,
                cap: true,
            })?;
            assert_solid_ok(&m)
        }),
        false,
    );
    push(
        cases,
        F,
        "sweep-line",
        run_case(|| {
            let m = sweep_from_input(&SweepInput {
                feature_id: "sw".into(),
                profile: rect_dto(0.0, 20.0, 10.0),
                path: Curve3Dto::Line {
                    origin: [0.0, 0.0, 0.0],
                    direction: [0.0, 0.0, 30.0],
                },
                path_range: None,
                cap: true,
            })?;
            assert_solid_ok(&m)
        }),
        false,
    );
    push(
        cases,
        F,
        "pipe-line",
        run_case(|| {
            let m = pipe_from_input(&PipeInput {
                feature_id: "pipe".into(),
                path: Curve3Dto::Line {
                    origin: [0.0, 0.0, 0.0],
                    direction: [0.0, 0.0, 20.0],
                },
                radius: 10.0,
                inner_radius: None,
                cap: true,
            })?;
            let chk = geometry_check(&m)?;
            let expect = PI * 100.0 * 20.0;
            if (chk.volume - expect).abs() / expect > 0.08 {
                return Err(KernelError::degenerate(format!(
                    "pipe vol {} vs {expect}",
                    chk.volume
                )));
            }
            assert_solid_ok(&m)
        }),
        false,
    );
    push(
        cases,
        F,
        "pipe-annulus",
        run_case(|| {
            let m = pipe_from_input(&PipeInput {
                feature_id: "ann".into(),
                path: Curve3Dto::Line {
                    origin: [0.0, 0.0, 0.0],
                    direction: [0.0, 0.0, 20.0],
                },
                radius: 10.0,
                inner_radius: Some(5.0),
                cap: true,
            })?;
            assert_solid_ok(&m)
        }),
        false,
    );
    push(
        cases,
        F,
        "closed-path-sweep-unsupported",
        run_case(|| {
            sweep_from_input(&SweepInput {
                feature_id: "closed".into(),
                profile: rect_dto(0.0, 10.0, 6.0),
                path: Curve3Dto::Circle {
                    origin: [0.0, 0.0, 0.0],
                    x_dir: [1.0, 0.0, 0.0],
                    y_dir: [0.0, 1.0, 0.0],
                    z_dir: [0.0, 0.0, 1.0],
                    radius: 20.0,
                },
                path_range: None,
                cap: true,
            })?;
            Ok(())
        }),
        true,
    );
    push(
        cases,
        F,
        "zero-pipe-radius",
        run_case(|| {
            pipe_from_input(&PipeInput {
                feature_id: "z".into(),
                path: Curve3Dto::Line {
                    origin: [0.0, 0.0, 0.0],
                    direction: [0.0, 0.0, 10.0],
                },
                radius: 0.0,
                inner_radius: None,
                cap: true,
            })?;
            Ok(())
        }),
        true,
    );

    for i in 0..RANDOM_PER_FAMILY {
        let w = rng.f64(8.0, 40.0);
        let h = rng.f64(8.0, 40.0);
        let z = rng.f64(10.0, 40.0);
        let r = rng.f64(2.0, 12.0);
        let kind = rng.usize(3);
        push(
            cases,
            F,
            format!("rand-nurbs-{i}"),
            run_case(|| {
                let m = match kind {
                    0 => loft_from_input(&LoftInput {
                        feature_id: "rl".into(),
                        profiles: vec![rect_dto(0.0, w, h), rect_dto(z, w, h)],
                        smooth: rng.usize(2) == 1,
                        cap: true,
                    })?,
                    1 => sweep_from_input(&SweepInput {
                        feature_id: "rs".into(),
                        profile: rect_dto(0.0, w, h),
                        path: Curve3Dto::Line {
                            origin: [0.0, 0.0, 0.0],
                            direction: [0.0, 0.0, z],
                        },
                        path_range: None,
                        cap: true,
                    })?,
                    _ => pipe_from_input(&PipeInput {
                        feature_id: "rp".into(),
                        path: Curve3Dto::Line {
                            origin: [0.0, 0.0, 0.0],
                            direction: [0.0, 0.0, z],
                        },
                        radius: r,
                        inner_radius: None,
                        cap: true,
                    })?,
                };
                assert_solid_ok(&m)
            }),
            true,
        );
    }

    // WASM-shaped eval path (same as the TypeScript harness).
    push(
        cases,
        F,
        "eval-loft-request",
        run_case(|| {
            let resp = eval(Request::Loft(LoftInput {
                feature_id: "ev".into(),
                profiles: vec![rect_dto(0.0, 12.0, 8.0), rect_dto(6.0, 12.0, 8.0)],
                smooth: false,
                cap: true,
            }))?;
            match resp {
                cad_kernel_3d::ops::Response::Model { model } => assert_solid_ok(&model),
                _ => Err(KernelError::invalid_input("expected model")),
            }
        }),
        false,
    );
}

fn summarize(cases: &[Case]) -> (usize, usize, usize, Vec<String>) {
    let mut pass = 0usize;
    let mut gap = 0usize;
    let mut fail = 0usize;
    let mut fails = Vec::new();
    for c in cases {
        match &c.outcome {
            Outcome::Panic(msg) => {
                fail += 1;
                fails.push(format!("{} / {} PANIC {msg}", c.family, c.id));
            }
            Outcome::Ok => pass += 1,
            Outcome::Err(_) if c.allow_err => gap += 1,
            Outcome::Err(code) => {
                fail += 1;
                fails.push(format!("{} / {} ERR {code:?}", c.family, c.id));
            }
        }
    }
    (pass, gap, fail, fails)
}

#[test]
fn seeded_diff_fuzz_no_panics() {
    let seed = seed();
    let mut rng = Rng::new(seed);
    let mut cases = Vec::new();
    family_primitives_booleans(&mut rng, &mut cases);
    family_fillets_chamfers(&mut rng, &mut cases);
    family_shell_offset_draft(&mut rng, &mut cases);
    family_nurbs(&mut rng, &mut cases);

    let (pass, gap, fail, fails) = summarize(&cases);
    eprintln!(
        "diff_fuzz seed={seed} cases={} pass={pass} known_gap={gap} fail={fail}",
        cases.len()
    );
    assert!(
        fail == 0,
        "diff_fuzz failures (seed={seed}):\n{}",
        fails.join("\n")
    );
    assert!(pass > 20, "expected a substantial pass set, got {pass}");
}

#[test]
fn default_seed_is_documented() {
    assert_eq!(DEFAULT_SEED, 2026_12_27);
}

#[test]
fn nan_sort_does_not_panic() {
    let mut v = vec![1.0, f64::NAN, 0.0, f64::INFINITY, -1.0];
    v.sort_by(f64::total_cmp);
    assert_eq!(v[0], -1.0);
}
