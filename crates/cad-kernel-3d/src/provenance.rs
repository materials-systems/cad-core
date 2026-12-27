//! Face/edge/vertex naming across operations and direct edits.
//!
//! Ids are derived from provenance, not from geometry hashes, so they survive
//! parameter changes. Rules are recorded in `DECISIONS.md`. This module
//! implements the id *scheme*; operations that attach provenance land in Phase 1.

use serde::{Deserialize, Serialize};

/// Stable entity id. Canonical string, path-like, `/`-separated.
#[derive(Clone, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub struct EntityId(pub String);

impl EntityId {
    pub fn as_str(&self) -> &str {
        &self.0
    }
}

impl std::fmt::Display for EntityId {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.0)
    }
}

/// Escape `/` so feature ids cannot break the path grammar.
pub fn escape_id_part(s: &str) -> String {
    s.replace('%', "%25").replace('/', "%2F")
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Cap {
    Top,
    Bottom,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum FeatureRole {
    Cap {
        which: Cap,
    },
    Side {
        profile_edge_id: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        segment: Option<u32>,
    },
    ProfileEdge {
        profile_edge_id: String,
    },
    ProfileEdgeTop {
        profile_edge_id: String,
    },
    LateralEdge {
        profile_vertex_id: String,
    },
    ProfileVertex {
        profile_vertex_id: String,
    },
    ProfileVertexTop {
        profile_vertex_id: String,
    },
    /// Start or end cap of a partial revolve.
    SweepCap {
        which: Cap,
    },
    Fillet {
        source_edge_id: String,
    },
    /// Spherical / NURBS patch at a 3-edge corner (Phase 7b).
    CornerBlend {
        source_edge_ids: Vec<String>,
    },
    Chamfer {
        source_edge_id: String,
    },
    ShellInner {
        source_face_id: String,
    },
    ShellRim {
        source_face_id: String,
    },
    ThickenCap {
        which: Cap,
    },
    ThickenSide {
        source_edge_id: String,
    },
    /// Named assembly (Phase 7). Geometry is referenced, not copied.
    Assembly,
    /// Placed instance inside an assembly.
    Instance {
        name: String,
    },
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum DirectEditRole {
    Offset {
        source_face: String,
    },
    Split {
        source_face: String,
        split_key: String,
    },
    Merge {
        sources: Vec<String>,
    },
    Moved,
    Draft {
        source_face: String,
    },
}

/// Origin of a topology entity.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum Provenance {
    Feature {
        feature_id: String,
        source: Option<String>,
        role: FeatureRole,
    },
    DirectEdit {
        edit_id: String,
        sources: Vec<String>,
        role: DirectEditRole,
    },
}

pub fn face_id_feature_cap(feature_id: &str, cap: Cap) -> EntityId {
    let feat = escape_id_part(feature_id);
    let which = match cap {
        Cap::Top => "top",
        Cap::Bottom => "bottom",
    };
    EntityId(format!("f:feat/{feat}/cap/{which}"))
}

pub fn face_id_feature_side(feature_id: &str, profile_edge_id: &str) -> EntityId {
    face_id_feature_side_seg(feature_id, profile_edge_id, None)
}

pub fn face_id_feature_side_seg(
    feature_id: &str,
    profile_edge_id: &str,
    segment: Option<u32>,
) -> EntityId {
    match segment {
        Some(k) => EntityId(format!(
            "f:feat/{}/side/{}/{}",
            escape_id_part(feature_id),
            escape_id_part(profile_edge_id),
            k
        )),
        None => EntityId(format!(
            "f:feat/{}/side/{}",
            escape_id_part(feature_id),
            escape_id_part(profile_edge_id)
        )),
    }
}

pub fn edge_id_feature_profile(feature_id: &str, profile_edge_id: &str) -> EntityId {
    EntityId(format!(
        "e:feat/{}/profile/{}",
        escape_id_part(feature_id),
        escape_id_part(profile_edge_id)
    ))
}

pub fn edge_id_feature_profile_top(feature_id: &str, profile_edge_id: &str) -> EntityId {
    EntityId(format!(
        "e:feat/{}/profile_top/{}",
        escape_id_part(feature_id),
        escape_id_part(profile_edge_id)
    ))
}

pub fn edge_id_feature_lateral(feature_id: &str, profile_vertex_id: &str) -> EntityId {
    EntityId(format!(
        "e:feat/{}/lateral/{}",
        escape_id_part(feature_id),
        escape_id_part(profile_vertex_id)
    ))
}

pub fn vertex_id_feature_profile(feature_id: &str, profile_vertex_id: &str) -> EntityId {
    EntityId(format!(
        "v:feat/{}/profile/{}",
        escape_id_part(feature_id),
        escape_id_part(profile_vertex_id)
    ))
}

pub fn vertex_id_feature_profile_top(feature_id: &str, profile_vertex_id: &str) -> EntityId {
    EntityId(format!(
        "v:feat/{}/profile_top/{}",
        escape_id_part(feature_id),
        escape_id_part(profile_vertex_id)
    ))
}

pub fn edge_id_edit_moved(edit_id: &str, source_edge: &EntityId) -> EntityId {
    EntityId(format!(
        "e:edit/{}/moved/{}",
        escape_id_part(edit_id),
        escape_id_part(source_edge.as_str())
    ))
}

/// A face that survives a direct edit keeps its previous id.
pub fn surviving_id(previous: EntityId) -> EntityId {
    previous
}

pub fn face_id_edit_offset(edit_id: &str, source_face: &EntityId) -> EntityId {
    EntityId(format!(
        "f:edit/{}/offset/{}",
        escape_id_part(edit_id),
        escape_id_part(source_face.as_str())
    ))
}

pub fn face_id_edit_split(edit_id: &str, source_face: &EntityId, split_key: &str) -> EntityId {
    EntityId(format!(
        "f:edit/{}/split/{}/{}",
        escape_id_part(edit_id),
        escape_id_part(source_face.as_str()),
        escape_id_part(split_key)
    ))
}

pub fn face_id_edit_merge(edit_id: &str, sources: &mut [EntityId]) -> EntityId {
    sources.sort_by(|a, b| a.0.cmp(&b.0));
    let joined = sources
        .iter()
        .map(|s| escape_id_part(s.as_str()))
        .collect::<Vec<_>>()
        .join("+");
    EntityId(format!(
        "f:edit/{}/merge/{}",
        escape_id_part(edit_id),
        joined
    ))
}

impl Provenance {
    /// Derive a stable id for a face from this provenance record.
    pub fn face_id(&self) -> EntityId {
        match self {
            Provenance::Feature {
                feature_id,
                role: FeatureRole::Cap { which },
                ..
            } => face_id_feature_cap(feature_id, *which),
            Provenance::Feature {
                feature_id,
                role:
                    FeatureRole::Side {
                        profile_edge_id,
                        segment,
                    },
                ..
            } => face_id_feature_side_seg(feature_id, profile_edge_id, *segment),
            Provenance::Feature {
                feature_id,
                role: FeatureRole::SweepCap { which },
                ..
            } => {
                let feat = escape_id_part(feature_id);
                let which = match which {
                    Cap::Top => "end",
                    Cap::Bottom => "start",
                };
                EntityId(format!("f:feat/{feat}/sweep/{which}"))
            }
            Provenance::Feature {
                feature_id,
                role: FeatureRole::Fillet { source_edge_id },
                ..
            } => EntityId(format!(
                "f:feat/{}/fillet/{}",
                escape_id_part(feature_id),
                escape_id_part(source_edge_id)
            )),
            Provenance::Feature {
                feature_id,
                role: FeatureRole::CornerBlend { source_edge_ids },
                ..
            } => {
                let mut ids = source_edge_ids.clone();
                ids.sort();
                EntityId(format!(
                    "f:feat/{}/corner/{}",
                    escape_id_part(feature_id),
                    ids.iter()
                        .map(|s| escape_id_part(s))
                        .collect::<Vec<_>>()
                        .join("+")
                ))
            }
            Provenance::Feature {
                feature_id,
                role: FeatureRole::Chamfer { source_edge_id },
                ..
            } => EntityId(format!(
                "f:feat/{}/chamfer/{}",
                escape_id_part(feature_id),
                escape_id_part(source_edge_id)
            )),
            Provenance::Feature {
                feature_id,
                role: FeatureRole::ShellInner { source_face_id },
                ..
            } => EntityId(format!(
                "f:feat/{}/shell_inner/{}",
                escape_id_part(feature_id),
                escape_id_part(source_face_id)
            )),
            Provenance::Feature {
                feature_id,
                role: FeatureRole::ShellRim { source_face_id },
                ..
            } => EntityId(format!(
                "f:feat/{}/shell_rim/{}",
                escape_id_part(feature_id),
                escape_id_part(source_face_id)
            )),
            Provenance::Feature {
                feature_id,
                role: FeatureRole::ThickenCap { which },
                ..
            } => face_id_feature_cap(feature_id, *which),
            Provenance::Feature {
                feature_id,
                role: FeatureRole::ThickenSide { source_edge_id },
                ..
            } => face_id_feature_side(feature_id, source_edge_id),
            Provenance::DirectEdit {
                edit_id,
                role: DirectEditRole::Draft { source_face },
                ..
            } => EntityId(format!(
                "f:edit/{}/draft/{}",
                escape_id_part(edit_id),
                escape_id_part(source_face)
            )),
            Provenance::DirectEdit {
                edit_id,
                role: DirectEditRole::Offset { source_face },
                ..
            } => face_id_edit_offset(edit_id, &EntityId(source_face.clone())),
            Provenance::DirectEdit {
                edit_id,
                role:
                    DirectEditRole::Split {
                        source_face,
                        split_key,
                    },
                ..
            } => face_id_edit_split(edit_id, &EntityId(source_face.clone()), split_key),
            Provenance::DirectEdit {
                edit_id,
                role: DirectEditRole::Merge { sources },
                ..
            } => {
                let mut ids: Vec<EntityId> = sources.iter().cloned().map(EntityId).collect();
                face_id_edit_merge(edit_id, &mut ids)
            }
            Provenance::Feature {
                feature_id, role, ..
            } => EntityId(format!("f:feat/{}/{:?}", escape_id_part(feature_id), role)),
            Provenance::DirectEdit { edit_id, .. } => {
                EntityId(format!("f:edit/{}/moved", escape_id_part(edit_id)))
            }
        }
    }

    /// Derive a stable id for an edge from this provenance record.
    pub fn edge_id(&self) -> EntityId {
        match self {
            Provenance::Feature {
                feature_id,
                role: FeatureRole::ProfileEdge { profile_edge_id },
                ..
            } => edge_id_feature_profile(feature_id, profile_edge_id),
            Provenance::Feature {
                feature_id,
                role: FeatureRole::ProfileEdgeTop { profile_edge_id },
                ..
            } => edge_id_feature_profile_top(feature_id, profile_edge_id),
            Provenance::Feature {
                feature_id,
                role: FeatureRole::LateralEdge { profile_vertex_id },
                ..
            } => edge_id_feature_lateral(feature_id, profile_vertex_id),
            Provenance::Feature {
                feature_id, role, ..
            } => EntityId(format!("e:feat/{}/{:?}", escape_id_part(feature_id), role)),
            Provenance::DirectEdit {
                edit_id, sources, ..
            } => {
                let src = sources.first().cloned().unwrap_or_default();
                edge_id_edit_moved(edit_id, &EntityId(src))
            }
        }
    }

    /// Derive a stable id for a vertex from this provenance record.
    pub fn vertex_id(&self) -> EntityId {
        match self {
            Provenance::Feature {
                feature_id,
                role: FeatureRole::ProfileVertex { profile_vertex_id },
                ..
            } => vertex_id_feature_profile(feature_id, profile_vertex_id),
            Provenance::Feature {
                feature_id,
                role: FeatureRole::ProfileVertexTop { profile_vertex_id },
                ..
            } => vertex_id_feature_profile_top(feature_id, profile_vertex_id),
            Provenance::Feature {
                feature_id, role, ..
            } => EntityId(format!("v:feat/{}/{:?}", escape_id_part(feature_id), role)),
            Provenance::DirectEdit { edit_id, .. } => {
                EntityId(format!("v:edit/{}/moved", escape_id_part(edit_id)))
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn feature_ids_are_stable_and_escaped() {
        assert_eq!(
            face_id_feature_cap("extrude-1", Cap::Top).as_str(),
            "f:feat/extrude-1/cap/top"
        );
        assert_eq!(
            face_id_feature_side("a/b", "e3").as_str(),
            "f:feat/a%2Fb/side/e3"
        );
        assert_eq!(
            edge_id_feature_profile("extrude-1", "e3").as_str(),
            "e:feat/extrude-1/profile/e3"
        );
    }

    #[test]
    fn surviving_face_keeps_id() {
        let id = face_id_feature_side("ex", "e1");
        assert_eq!(surviving_id(id.clone()), id);
    }

    #[test]
    fn split_and_merge_ids() {
        let src = face_id_feature_side("ex", "e1");
        assert_eq!(
            face_id_edit_split("off-9", &src, "2").as_str(),
            "f:edit/off-9/split/f:feat%2Fex%2Fside%2Fe1/2"
        );
        let mut srcs = [EntityId("f:b".into()), EntityId("f:a".into())];
        assert_eq!(
            face_id_edit_merge("m1", &mut srcs).as_str(),
            "f:edit/m1/merge/f:a+f:b"
        );
    }

    #[test]
    fn provenance_derives_face_id() {
        let p = Provenance::Feature {
            feature_id: "ex".into(),
            source: Some("sketch:e3".into()),
            role: FeatureRole::Side {
                profile_edge_id: "e3".into(),
                segment: None,
            },
        };
        assert_eq!(p.face_id().as_str(), "f:feat/ex/side/e3");
        let fillet = Provenance::Feature {
            feature_id: "fil-1".into(),
            source: Some("e:feat/ex/lateral/v0".into()),
            role: FeatureRole::Fillet {
                source_edge_id: "e:feat/ex/lateral/v0".into(),
            },
        };
        assert_eq!(
            fillet.face_id().as_str(),
            "f:feat/fil-1/fillet/e:feat%2Fex%2Flateral%2Fv0"
        );
        let chamfer = Provenance::Feature {
            feature_id: "ch-1".into(),
            source: Some("e1".into()),
            role: FeatureRole::Chamfer {
                source_edge_id: "e1".into(),
            },
        };
        assert_eq!(chamfer.face_id().as_str(), "f:feat/ch-1/chamfer/e1");
        let draft = Provenance::DirectEdit {
            edit_id: "dr-1".into(),
            sources: vec!["f:feat/ex/side/e3".into()],
            role: DirectEditRole::Draft {
                source_face: "f:feat/ex/side/e3".into(),
            },
        };
        assert_eq!(
            draft.face_id().as_str(),
            "f:edit/dr-1/draft/f:feat%2Fex%2Fside%2Fe3"
        );
    }
}
