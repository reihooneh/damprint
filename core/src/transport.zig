//! How water moves through the wall once it is in it.
//!
//! dC/dt = D (d2C/dx2 + d2C/dy2) + v dC/dy - lambda C + source
//!
//! Spreading (D), a slow slide downwards under gravity (v), and drying into the
//! room (lambda). The floor, ceiling and both ends of the wall let no water
//! through, so water running down collects along the skirting, as it does.
//!
//! The update is explicit and written as a sparse matrix M:
//!     C[n + 1] = M C[n] + dt * source
//! Keeping M as an actual matrix means its transpose is exact, which is what
//! the backwards (adjoint) runs in `adjoint.zig` rely on.

const std = @import("std");
const wall = @import("wall.zig");

pub const max_nnz: usize = wall.max_cells * 5;

pub const Operator = struct {
    n: usize,
    dt: f64,
    row_start: [wall.max_cells + 1]u32,
    col: [max_nnz]u32,
    val: [max_nnz]f64,

    /// y = M x
    pub fn apply(self: *const Operator, x: []const f64, y: []f64) void {
        for (0..self.n) |u| {
            var s: f64 = 0;
            var k = self.row_start[u];
            while (k < self.row_start[u + 1]) : (k += 1) s += self.val[k] * x[self.col[k]];
            y[u] = s;
        }
    }

    /// y = M^T x
    pub fn applyTranspose(self: *const Operator, x: []const f64, y: []f64) void {
        @memset(y[0..self.n], 0);
        for (0..self.n) |u| {
            const xu = x[u];
            if (xu == 0) continue;
            var k = self.row_start[u];
            while (k < self.row_start[u + 1]) : (k += 1) y[self.col[k]] += self.val[k] * xu;
        }
    }
};

/// Largest time step (days) that keeps every entry of M non-negative with a
/// margin, so moisture can never go below zero and the scheme cannot ring.
pub fn stableStep(g: wall.Grid, m: wall.Material) f64 {
    const rate = 2 * m.diffusivity / (g.hx * g.hx) + 2 * m.diffusivity / (g.hy * g.hy) + m.drift / g.hy + m.drying;
    return @min(0.5, 0.9 / rate);
}

pub fn build(op: *Operator, g: wall.Grid, m: wall.Material, dt: f64) void {
    const kx = dt * m.diffusivity / (g.hx * g.hx);
    const ky = dt * m.diffusivity / (g.hy * g.hy);
    const kv = dt * m.drift / g.hy;
    op.n = g.cells();
    op.dt = dt;
    var nnz: u32 = 0;
    for (0..g.ny) |j| {
        for (0..g.nx) |i| {
            const u = j * g.nx + i;
            op.row_start[u] = nnz;
            var out: f64 = dt * m.drying;
            // The order of entries does not matter; keep it fixed for reproducibility.
            if (j > 0) {
                op.col[nnz] = @intCast(u - g.nx);
                op.val[nnz] = ky;
                nnz += 1;
                out += ky + kv; // spreads down and slides down
            }
            if (i > 0) {
                op.col[nnz] = @intCast(u - 1);
                op.val[nnz] = kx;
                nnz += 1;
                out += kx;
            }
            const self_at = nnz;
            op.col[nnz] = @intCast(u);
            nnz += 1;
            if (i + 1 < g.nx) {
                op.col[nnz] = @intCast(u + 1);
                op.val[nnz] = kx;
                nnz += 1;
                out += kx;
            }
            if (j + 1 < g.ny) {
                op.col[nnz] = @intCast(u + g.nx);
                op.val[nnz] = ky + kv; // spreads in from above and slides in from above
                nnz += 1;
                out += ky;
            }
            op.val[self_at] = 1 - out;
        }
    }
    op.row_start[op.n] = nnz;
}

/// Run a constant leak of `rate` (% WME * m^2 / day) in cell `src` for
/// `steps` steps, starting from a dry wall. Leaves the rise in moisture in `c`.
pub fn forward(op: *const Operator, g: wall.Grid, src: usize, rate: f64, steps: usize, c: []f64, tmp: []f64) void {
    const n = op.n;
    @memset(c[0..n], 0);
    const add = op.dt * rate / g.cellArea();
    for (0..steps) |_| {
        op.apply(c[0..n], tmp[0..n]);
        tmp[src] += add;
        @memcpy(c[0..n], tmp[0..n]);
    }
}
