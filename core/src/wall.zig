//! The wall: its size, what it is made of, and the grid the moisture lives on.
//!
//! Coordinates are metres. `x` runs left to right along the wall, `y` runs up
//! from the floor. Cell (i, j) has its centre at ((i + 0.5) * hx, (j + 0.5) * hy)
//! and its index is j * nx + i, so row 0 is the row touching the floor.

const std = @import("std");

pub const max_cells: usize = 1152;
pub const max_nx: usize = 64;
pub const max_ny: usize = 48;
pub const min_w: f64 = 0.5;
pub const max_w: f64 = 8.0;
pub const min_h: f64 = 0.5;
pub const max_h: f64 = 4.0;

/// Effective transport parameters for one wall build-up. These are lumped,
/// "how fast does a wet patch spread on this kind of wall" numbers, not
/// laboratory material properties. Units: metres and days.
pub const Material = struct {
    /// Spreading (capillary diffusion), m^2/day.
    diffusivity: f64,
    /// Downward drift from gravity, m/day.
    drift: f64,
    /// Drying back into the room, 1/day.
    drying: f64,
    /// Typical dry reading on a moisture meter (% WME) and its spread.
    dry_mean: f64,
    dry_sd: f64,
    /// Prior scale for a leak's strength, % WME * m^2 / day.
    leak_scale: f64,
};

pub const presets = [_]Material{
    // 0: plasterboard on timber or steel studs (the common Australian internal wall)
    .{ .diffusivity = 0.004, .drift = 0.04, .drying = 0.08, .dry_mean = 11.0, .dry_sd = 3.0, .leak_scale = 1.2 },
    // 1: rendered or bare brick / masonry
    .{ .diffusivity = 0.0015, .drift = 0.012, .drying = 0.03, .dry_mean = 14.0, .dry_sd = 4.0, .leak_scale = 0.6 },
    // 2: timber lining boards or panelling
    .{ .diffusivity = 0.0025, .drift = 0.02, .drying = 0.06, .dry_mean = 12.0, .dry_sd = 3.0, .leak_scale = 0.9 },
};

/// The uncertain part of a material: each preset is tried at these
/// multiples of its spreading and drift rate.
pub const diff_factors = [_]f64{ 0.5, 1.0, 2.0 };
pub const drift_factors = [_]f64{ 0.5, 2.0 };
pub const n_variants: usize = diff_factors.len * drift_factors.len;

pub fn variant(base: Material, v: usize) Material {
    var m = base;
    m.diffusivity = base.diffusivity * diff_factors[v / drift_factors.len];
    m.drift = base.drift * drift_factors[v % drift_factors.len];
    return m;
}

pub const Grid = struct {
    w: f64,
    h: f64,
    nx: usize,
    ny: usize,
    hx: f64,
    hy: f64,

    pub fn cells(self: Grid) usize {
        return self.nx * self.ny;
    }

    pub fn centreX(self: Grid, i: usize) f64 {
        return (@as(f64, @floatFromInt(i)) + 0.5) * self.hx;
    }

    pub fn centreY(self: Grid, j: usize) f64 {
        return (@as(f64, @floatFromInt(j)) + 0.5) * self.hy;
    }

    pub fn cellArea(self: Grid) f64 {
        return self.hx * self.hy;
    }
};

pub const GridError = error{InvalidSize};

/// Choose a grid of roughly square cells, about 1000 of them, never more
/// than `max_cells`, never fewer than 6 across either way.
pub fn makeGrid(w: f64, h: f64) GridError!Grid {
    if (!(w >= min_w and w <= max_w and h >= min_h and h <= max_h)) return error.InvalidSize;
    var cell = @max(0.06, @sqrt(w * h / 1000.0));
    while (true) {
        const nx = clampCount(@ceil(w / cell), 6, max_nx);
        const ny = clampCount(@ceil(h / cell), 6, max_ny);
        if (nx * ny <= max_cells) {
            return .{
                .w = w,
                .h = h,
                .nx = nx,
                .ny = ny,
                .hx = w / @as(f64, @floatFromInt(nx)),
                .hy = h / @as(f64, @floatFromInt(ny)),
            };
        }
        cell *= 1.05;
    }
}

fn clampCount(v: f64, lo: usize, hi: usize) usize {
    const n: usize = @intFromFloat(@max(1.0, v));
    return std.math.clamp(n, lo, hi);
}

/// Bilinear interpolation weights from cell centres to a point. Up to four
/// cells; unused slots have weight 0.
pub const Stencil = struct {
    idx: [4]usize,
    wt: [4]f64,
};

pub fn stencil(g: Grid, x: f64, y: f64) Stencil {
    const fx = std.math.clamp(x / g.hx - 0.5, 0.0, @as(f64, @floatFromInt(g.nx - 1)));
    const fy = std.math.clamp(y / g.hy - 0.5, 0.0, @as(f64, @floatFromInt(g.ny - 1)));
    const i_0: usize = @intFromFloat(@floor(fx));
    const j_0: usize = @intFromFloat(@floor(fy));
    const i_1 = @min(i_0 + 1, g.nx - 1);
    const j_1 = @min(j_0 + 1, g.ny - 1);
    const ax = fx - @as(f64, @floatFromInt(i_0));
    const ay = fy - @as(f64, @floatFromInt(j_0));
    return .{
        .idx = .{ j_0 * g.nx + i_0, j_0 * g.nx + i_1, j_1 * g.nx + i_0, j_1 * g.nx + i_1 },
        .wt = .{ (1 - ax) * (1 - ay), ax * (1 - ay), (1 - ax) * ay, ax * ay },
    };
}
