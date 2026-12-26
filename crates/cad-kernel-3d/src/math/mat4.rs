//! 4×4 affine matrices, column-major, millimetres.

use std::ops::Mul;

use cad_geom_curves::{Point3, Vec3};

/// Column-major 4×4 matrix. Translation lives in the last column (`m[12..15]`).
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Mat4 {
    pub m: [f64; 16],
}

impl Mat4 {
    pub fn identity() -> Self {
        Self {
            m: [
                1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0,
            ],
        }
    }

    pub fn translation(v: Vec3) -> Self {
        let mut m = Self::identity();
        m.m[12] = v.x;
        m.m[13] = v.y;
        m.m[14] = v.z;
        m
    }

    pub fn transform_point(self, p: Point3) -> Point3 {
        let x = self.m[0] * p.x + self.m[4] * p.y + self.m[8] * p.z + self.m[12];
        let y = self.m[1] * p.x + self.m[5] * p.y + self.m[9] * p.z + self.m[13];
        let z = self.m[2] * p.x + self.m[6] * p.y + self.m[10] * p.z + self.m[14];
        Point3::new(x, y, z)
    }

    pub fn transform_vec(self, v: Vec3) -> Vec3 {
        let x = self.m[0] * v.x + self.m[4] * v.y + self.m[8] * v.z;
        let y = self.m[1] * v.x + self.m[5] * v.y + self.m[9] * v.z;
        let z = self.m[2] * v.x + self.m[6] * v.y + self.m[10] * v.z;
        Vec3::new(x, y, z)
    }

    /// Linear part determinant (ignores translation). Negative means orientation-reversing.
    pub fn determinant3(self) -> f64 {
        let a = self.m[0];
        let b = self.m[4];
        let c = self.m[8];
        let d = self.m[1];
        let e = self.m[5];
        let f = self.m[9];
        let g = self.m[2];
        let h = self.m[6];
        let i = self.m[10];
        a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g)
    }

    /// Rotation about the origin by `angle` radians around unit axis `axis`.
    pub fn rotation(axis: Vec3, angle: f64) -> Self {
        let k = match axis.normalized() {
            Ok(v) => v,
            Err(_) => return Self::identity(),
        };
        let c = angle.cos();
        let s = angle.sin();
        let t = 1.0 - c;
        let x = k.x;
        let y = k.y;
        let z = k.z;
        let mut m = Self::identity();
        m.m[0] = t * x * x + c;
        m.m[1] = t * x * y + s * z;
        m.m[2] = t * x * z - s * y;
        m.m[4] = t * x * y - s * z;
        m.m[5] = t * y * y + c;
        m.m[6] = t * y * z + s * x;
        m.m[8] = t * x * z + s * y;
        m.m[9] = t * y * z - s * x;
        m.m[10] = t * z * z + c;
        m
    }

    /// Rotation about `origin` by `angle` radians around `axis`.
    pub fn rotation_about(origin: Point3, axis: Vec3, angle: f64) -> Self {
        let to_origin = Self::translation(Vec3::new(-origin.x, -origin.y, -origin.z));
        let rot = Self::rotation(axis, angle);
        let from_origin = Self::translation(origin.to_vec());
        from_origin * rot * to_origin
    }

    /// Reflection through the plane at `origin` with unit normal `normal`.
    pub fn mirror_plane(origin: Point3, normal: Vec3) -> Self {
        let n = match normal.normalized() {
            Ok(v) => v,
            Err(_) => return Self::identity(),
        };
        // Householder on the linear part: I - 2 n n^T, then fix origin.
        let mut lin = Self::identity();
        lin.m[0] = 1.0 - 2.0 * n.x * n.x;
        lin.m[1] = -2.0 * n.y * n.x;
        lin.m[2] = -2.0 * n.z * n.x;
        lin.m[4] = -2.0 * n.x * n.y;
        lin.m[5] = 1.0 - 2.0 * n.y * n.y;
        lin.m[6] = -2.0 * n.z * n.y;
        lin.m[8] = -2.0 * n.x * n.z;
        lin.m[9] = -2.0 * n.y * n.z;
        lin.m[10] = 1.0 - 2.0 * n.z * n.z;
        let to_origin = Self::translation(Vec3::new(-origin.x, -origin.y, -origin.z));
        let from_origin = Self::translation(origin.to_vec());
        from_origin * lin * to_origin
    }
}

impl Mul for Mat4 {
    type Output = Self;

    fn mul(self, other: Self) -> Self {
        let mut m = [0.0; 16];
        for col in 0..4 {
            for row in 0..4 {
                let mut s = 0.0;
                for k in 0..4 {
                    s += self.m[k * 4 + row] * other.m[col * 4 + k];
                }
                m[col * 4 + row] = s;
            }
        }
        Self { m }
    }
}

impl Default for Mat4 {
    fn default() -> Self {
        Self::identity()
    }
}
