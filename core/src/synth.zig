//! Made-up walls with known answers, for testing that the inference finds them.

const std = @import("std");
const wall = @import("wall.zig");
const transport = @import("transport.zig");
const infer = @import("infer.zig");

pub const Leak = struct { x: f64, y: f64, tau: f64, rate: f64, variant: usize };
pub const Shape = enum { rising, condensation, dry };

pub fn defaultSetup() infer.Setup {
    return .{ .w = 3.0, .h = 2.4, .material = 0, .meter_sd = 1.2, .external = false, .cold_left = false, .cold_right = false, .window = null, .pipe = null };
}

/// An evenly spaced survey, 20 cm in from the edges, all on day 0.
pub fn surveyGrid(s: infer.Setup, nx: usize, ny: usize, buf: []infer.Reading) []infer.Reading {
    var k: usize = 0;
    for (0..ny) |j| for (0..nx) |i| {
        const fx = @as(f64, @floatFromInt(i)) / @as(f64, @floatFromInt(nx - 1));
        const fy = @as(f64, @floatFromInt(j)) / @as(f64, @floatFromInt(ny - 1));
        buf[k] = .{ .x = 0.2 + fx * (s.w - 0.4), .y = 0.2 + fy * (s.h - 0.4), .value = 0, .day = 0 };
        k += 1;
    };
    return buf[0..k];
}

pub fn cellOf(g: wall.Grid, x: f64, y: f64) usize {
    const i: usize = @min(g.nx - 1, @as(usize, @intFromFloat(x / g.hx)));
    const j: usize = @min(g.ny - 1, @as(usize, @intFromFloat(y / g.hy)));
    return j * g.nx + i;
}

/// Readings a real leak would produce, with meter noise.
pub fn leakReadings(e: *infer.Engine, s: infer.Setup, t: Leak, pts: []infer.Reading, noise: f64, seed: u64) []infer.Reading {
    var prng = std.Random.DefaultPrng.init(seed);
    const rnd = prng.random();
    const g = wall.makeGrid(s.w, s.h) catch unreachable;
    const base = wall.presets[s.material];
    const m = wall.variant(base, t.variant);
    const dt = transport.stableStep(g, m);
    transport.build(&e.op, g, m, dt);
    const src = cellOf(g, t.x, t.y);
    for (pts) |*p| {
        const steps: usize = @intFromFloat(@round((p.day + t.tau) / dt));
        transport.forward(&e.op, g, src, t.rate, steps, &e.va, &e.vb);
        const st = wall.stencil(g, p.x, p.y);
        var v: f64 = base.dry_mean;
        for (st.idx, st.wt) |idx, wt| v += wt * e.va[idx];
        p.value = std.math.clamp(v + noise * rnd.floatNorm(f64), 0.0, 100.0);
    }
    return pts;
}

/// Readings from rising damp, condensation or a dry wall.
pub fn shapeReadings(e: *infer.Engine, s: infer.Setup, pts: []infer.Reading, kind: Shape, scale: f64, amp: f64, noise: f64, seed: u64) []infer.Reading {
    var prng = std.Random.DefaultPrng.init(seed);
    const rnd = prng.random();
    const base = wall.presets[s.material];
    e.setup = s;
    for (pts) |*p| {
        const shape = switch (kind) {
            .rising => @exp(-p.y / scale),
            .condensation => e.coldness(p.x, p.y, scale),
            .dry => 0,
        };
        p.value = std.math.clamp(base.dry_mean + amp * shape + noise * rnd.floatNorm(f64), 0.0, 100.0);
    }
    return pts;
}

/// Is cell u inside the highest-probability region holding `target`?
pub fn inHpd(p: []const f64, u: usize, target: f64) bool {
    var lo: f64 = 0;
    var hi: f64 = 0;
    for (p) |v| hi = @max(hi, v);
    for (0..60) |_| {
        const mid = 0.5 * (lo + hi);
        var s: f64 = 0;
        for (p) |v| {
            if (v >= mid) s += v;
        }
        if (s >= target) lo = mid else hi = mid;
    }
    return p[u] >= lo;
}
