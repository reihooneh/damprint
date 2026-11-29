const std = @import("std");
const wall = @import("wall.zig");
const transport = @import("transport.zig");
const adjoint = @import("adjoint.zig");
const ev = @import("evidence.zig");
const infer = @import("infer.zig");
const synth = @import("synth.zig");

const testing = std.testing;

fn newEngine() !*infer.Engine {
    return try testing.allocator.create(infer.Engine);
}

test "grid stays within its cell budget for every allowed wall" {
    var w: f64 = wall.min_w;
    while (w <= wall.max_w) : (w += 0.37) {
        var h: f64 = wall.min_h;
        while (h <= wall.max_h) : (h += 0.29) {
            const g = try wall.makeGrid(w, h);
            try testing.expect(g.cells() <= wall.max_cells);
            try testing.expect(g.nx >= 6 and g.ny >= 6);
            try testing.expectApproxEqAbs(w, g.hx * @as(f64, @floatFromInt(g.nx)), 1e-12);
        }
    }
    try testing.expectError(error.InvalidSize, wall.makeGrid(0.1, 2));
    try testing.expectError(error.InvalidSize, wall.makeGrid(3, 40));
    try testing.expectError(error.InvalidSize, wall.makeGrid(std.math.nan(f64), 2));
    try testing.expectError(error.InvalidSize, wall.makeGrid(std.math.inf(f64), 2));
}

test "interpolation weights are a partition of unity" {
    const g = try wall.makeGrid(3.1, 2.4);
    const pts = [_][2]f64{ .{ 0, 0 }, .{ 3.1, 2.4 }, .{ 1.234, 0.77 }, .{ 0.01, 2.39 } };
    for (pts) |p| {
        const st = wall.stencil(g, p[0], p[1]);
        var s: f64 = 0;
        for (st.wt) |x| {
            try testing.expect(x >= 0);
            s += x;
        }
        try testing.expectApproxEqAbs(1.0, s, 1e-12);
    }
}

test "transport conserves water when nothing dries, and never goes negative" {
    const g = try wall.makeGrid(2.0, 1.5);
    const op = try testing.allocator.create(transport.Operator);
    defer testing.allocator.destroy(op);
    for (wall.presets) |base| {
        var mm = base;
        mm.drying = 0;
        transport.build(op, g, mm, transport.stableStep(g, mm));
        // Every column of M sums to one: what leaves a cell arrives somewhere.
        var col: [wall.max_cells]f64 = @splat(0);
        for (0..op.n) |u| {
            var k = op.row_start[u];
            while (k < op.row_start[u + 1]) : (k += 1) {
                try testing.expect(op.val[k] >= 0);
                col[op.col[k]] += op.val[k];
            }
        }
        for (col[0..op.n]) |c| try testing.expectApproxEqAbs(1.0, c, 1e-12);
    }

}

test "water slides down and collects along the floor" {
    const g = try wall.makeGrid(1.0, 2.0);
    const m = wall.presets[0];
    const op = try testing.allocator.create(transport.Operator);
    defer testing.allocator.destroy(op);
    transport.build(op, g, m, transport.stableStep(g, m));
    var c: [wall.max_cells]f64 = undefined;
    var tmp: [wall.max_cells]f64 = undefined;
    const src = (g.ny - 4) * g.nx + g.nx / 2; // near the top, in the middle
    transport.forward(op, g, src, 1.0, 400, &c, &tmp);
    var above: f64 = 0;
    var below: f64 = 0;
    for (0..g.ny) |j| for (0..g.nx) |i| {
        const v = c[j * g.nx + i];
        if (j > g.ny - 4) above += v else if (j < g.ny - 4) below += v;
    };
    try testing.expect(below > above);
}

test "backwards runs agree exactly with forwards runs" {
    const g = try wall.makeGrid(1.6, 1.2);
    const m = wall.presets[1];
    const op = try testing.allocator.create(transport.Operator);
    defer testing.allocator.destroy(op);
    const dt = transport.stableStep(g, m);
    transport.build(op, g, m, dt);
    const n = g.cells();
    const st = wall.stencil(g, 0.71, 0.43);
    const lags = [_]usize{ 3, 17, 17, 60 };
    const out = try testing.allocator.alloc(f64, lags.len * n);
    defer testing.allocator.free(out);
    var a: [wall.max_cells]f64 = undefined;
    var b: [wall.max_cells]f64 = undefined;
    var cum: [wall.max_cells]f64 = undefined;
    adjoint.sensitivities(op, g, st, &lags, out, &a, &b, &cum);
    var c: [wall.max_cells]f64 = undefined;
    for ([_]usize{ 0, n / 3, n / 2 + 1, n - 1 }) |src| {
        for (lags, 0..) |lag, t| {
            transport.forward(op, g, src, 1.0, lag, &c, &b);
            var r: f64 = 0;
            for (st.idx, st.wt) |idx, wt| r += wt * c[idx];
            try testing.expectApproxEqRel(r, out[t * n + src], 1e-10);
        }
    }
}

test "closed-form evidence matches brute-force integration" {
    const y = [_]f64{ 12, 15, 22, 18, 11 };
    const sd = [_]f64{ 1.5, 1.5, 2, 1.7, 1.5 };
    const s = [_]f64{ 0.1, 0.5, 1.4, 0.9, 0.0 };
    const p = ev.Prior{ .b_mean = 11, .b_sd = 3, .a_scale = 6 };
    const d = ev.DataStats.init(&y, &sd);
    var sws: f64 = 0;
    var swss: f64 = 0;
    var swsy: f64 = 0;
    for (s, y, sd) |sk, yk, sg| {
        sws += sk / (sg * sg);
        swss += sk * sk / (sg * sg);
        swsy += sk * yk / (sg * sg);
    }
    const fit = ev.withShape(d, p, sws, swss, swsy);
    // Riemann sum over b in [-10, 32], a in [0, 40].
    var total: f64 = 0;
    var ea: f64 = 0;
    const db: f64 = 0.02;
    const da: f64 = 0.02;
    var b: f64 = -10;
    while (b < 32) : (b += db) {
        var a: f64 = da / 2.0;
        while (a < 40) : (a += da) {
            var ll: f64 = 0;
            for (s, y, sd) |sk, yk, sg| {
                const r = yk - b - a * sk;
                ll += -0.5 * r * r / (sg * sg) - 0.5 * @log(2 * std.math.pi * sg * sg);
            }
            const pb = @exp(-0.5 * (b - p.b_mean) * (b - p.b_mean) / (p.b_sd * p.b_sd)) / (p.b_sd * @sqrt(2 * std.math.pi));
            const pa = 2 * @exp(-0.5 * a * a / (p.a_scale * p.a_scale)) / (p.a_scale * @sqrt(2 * std.math.pi));
            const w = @exp(ll) * pb * pa * db * da;
            total += w;
            ea += w * a;
        }
    }
    try testing.expectApproxEqRel(@log(total), fit.log_z, 2e-3);
    try testing.expectApproxEqRel(ea / total, fit.a, 2e-3);
    const dry = ev.dryOnly(d, p);
    try testing.expect(std.math.isFinite(dry.log_z));
}

test "erfc and normal tail helpers are accurate and stable" {
    try testing.expectApproxEqAbs(1.0, ev.erfc(0), 1e-7);
    try testing.expectApproxEqRel(0.157299207050285, ev.erfc(1), 1e-6);
    try testing.expectApproxEqRel(1.842700792949715, ev.erfc(-1), 1e-6);
    try testing.expectApproxEqRel(@log(0.5), ev.logPhi(0), 1e-6);
    // Far tails stay finite and continuous across the switch-over point.
    try testing.expect(std.math.isFinite(ev.logPhi(-40)));
    try testing.expectApproxEqRel(ev.logPhi(-7.999), ev.logPhi(-8.001), 1e-3);
    try testing.expectApproxEqRel(ev.millsRatio(-7.999), ev.millsRatio(-8.001), 1e-3);
    try testing.expectApproxEqAbs(0.05, ev.chiSquareTail(18.307, 10), 3e-3);
}

test "smallest hole is exact against brute force" {
    var prng = std.Random.DefaultPrng.init(7);
    const rnd = prng.random();
    const g = try wall.makeGrid(1.0, 0.8);
    const n = g.cells();
    for (0..5) |_| {
        var p: [wall.max_cells]f64 = undefined;
        var tot: f64 = 0;
        for (0..n) |u| {
            p[u] = std.math.pow(f64, rnd.float(f64), 6);
            tot += p[u];
        }
        for (0..n) |u| p[u] /= tot;
        var r: infer.Rect = undefined;
        const got = infer.smallestHole(g, p[0..n], 0.6, &r);
        try testing.expect(got >= 0.6);
        const got_area = @round((r.x1 - r.x0) / g.hx) * @round((r.y1 - r.y0) / g.hy);
        var best: f64 = 1e9;
        for (0..g.nx) |ia| for (ia + 1..g.nx + 1) |ib| for (0..g.ny) |j0| for (j0 + 1..g.ny + 1) |j1| {
            var s: f64 = 0;
            for (j0..j1) |j| for (ia..ib) |i| {
                s += p[j * g.nx + i];
            };
            if (s >= 0.6) best = @min(best, @as(f64, @floatFromInt((ib - ia) * (j1 - j0))));
        };
        try testing.expectEqual(best, got_area);
    }
}

test "configure rejects bad input" {
    const e = try newEngine();
    defer testing.allocator.destroy(e);
    var s = synth.defaultSetup();
    const good = [_]infer.Reading{ .{ .x = 1, .y = 1, .value = 20, .day = 0 }, .{ .x = 2, .y = 1, .value = 12, .day = 0 }, .{ .x = 1.5, .y = 0.5, .value = 14, .day = 0 } };
    try e.configure(s, &good);
    var bad = good;
    bad[0].value = std.math.nan(f64);
    try testing.expectError(error.InvalidReading, e.configure(s, &bad));
    bad = good;
    bad[1].x = -0.01;
    try testing.expectError(error.InvalidReading, e.configure(s, &bad));
    bad = good;
    bad[2].day = 31;
    try testing.expectError(error.InvalidReading, e.configure(s, &bad));
    try testing.expectError(error.TooFewReadings, e.configure(s, good[0..2]));
    s.material = 9;
    try testing.expectError(error.InvalidMaterial, e.configure(s, &good));
    s = synth.defaultSetup();
    s.meter_sd = std.math.inf(f64);
    try testing.expectError(error.InvalidMeter, e.configure(s, &good));
    s = synth.defaultSetup();
    s.window = .{ .x0 = 0.5, .y0 = 0.5, .x1 = 0.55, .y1 = 2 };
    try testing.expectError(error.InvalidFeature, e.configure(s, &good));
    s.window = .{ .x0 = 0.5, .y0 = 0.5, .x1 = 1.5, .y1 = 1.5 };
    try testing.expectError(error.InvalidReading, e.configure(s, &good));
}

test "a synthetic leak is diagnosed as a leak and found" {
    const e = try newEngine();
    defer testing.allocator.destroy(e);
    var buf: [infer.max_readings]infer.Reading = undefined;
    const s = synth.defaultSetup();
    const truth = synth.Leak{ .x = 1.9, .y = 1.3, .tau = 10, .rate = 1.0, .variant = 2 };
    const rs = synth.leakReadings(e, s, truth, synth.surveyGrid(s, 6, 4, &buf), 1.2, 11);
    try e.configure(s, rs);
    e.run();
    const r = &e.result;
    try testing.expect(r.model_prob[0] > 0.9);
    // The truth sits inside the 90 % region, and the hole covers it.
    const g = e.grid;
    const u = synth.cellOf(g, truth.x, truth.y);
    try testing.expect(synth.inHpd(r.leak_map[0..g.cells()], u, 0.9));
    try testing.expect(r.hpd_area < 0.6 * g.w * g.h);
}

test "rising damp and condensation are told apart from a leak" {
    const e = try newEngine();
    defer testing.allocator.destroy(e);
    var buf: [infer.max_readings]infer.Reading = undefined;
    var s = synth.defaultSetup();
    s.material = 1;
    const pts = synth.surveyGrid(s, 6, 5, &buf);
    const rd = synth.shapeReadings(e, s, pts, .rising, 0.3, 18, 1.0, 5);
    try e.configure(s, rd);
    e.run();
    try testing.expect(e.result.model_prob[1] > 0.8);

    s = synth.defaultSetup();
    s.external = true;
    s.cold_right = true;
    const pts2 = synth.surveyGrid(s, 6, 5, &buf);
    const cd = synth.shapeReadings(e, s, pts2, .condensation, 0.2, 14, 1.0, 6);
    try e.configure(s, cd);
    e.run();
    try testing.expect(e.result.model_prob[2] > 0.8);

    const pts3 = synth.surveyGrid(s, 6, 5, &buf);
    const dr = synth.shapeReadings(e, s, pts3, .dry, 0.2, 0, 1.0, 8);
    try e.configure(s, dr);
    e.run();
    try testing.expect(e.result.model_prob[3] > 0.6);
}

test "the 90 % region is honest: it holds the leak about 90 % of the time" {
    const e = try newEngine();
    defer testing.allocator.destroy(e);
    var buf: [infer.max_readings]infer.Reading = undefined;
    var prng = std.Random.DefaultPrng.init(2026);
    const rnd = prng.random();
    var hits: usize = 0;
    const trials = 30;
    for (0..trials) |trial| {
        const s = synth.defaultSetup();
        const truth = synth.Leak{
            .x = 0.3 + rnd.float(f64) * (s.w - 0.6),
            .y = 0.3 + rnd.float(f64) * (s.h - 0.6),
            .tau = infer.taus[2 + rnd.uintLessThan(usize, 8)],
            .rate = 0.6 + rnd.float(f64) * 1.2,
            .variant = rnd.uintLessThan(usize, wall.n_variants),
        };
        const rs = synth.leakReadings(e, s, truth, synth.surveyGrid(s, 6, 4, &buf), 1.2, 100 + trial);
        try e.configure(s, rs);
        e.run();
        const u = synth.cellOf(e.grid, truth.x, truth.y);
        if (synth.inHpd(e.result.leak_map[0..e.grid.cells()], u, 0.9)) hits += 1;
    }
    // 90 % nominal; allow for 30 trials of sampling noise.
    try testing.expect(hits >= 23);
}

test "a second visit sharpens the start time" {
    const e = try newEngine();
    defer testing.allocator.destroy(e);
    var buf: [infer.max_readings]infer.Reading = undefined;
    const s = synth.defaultSetup();
    const truth = synth.Leak{ .x = 1.2, .y = 1.0, .tau = 14, .rate = 1.0, .variant = 2 };
    const one = synth.leakReadings(e, s, truth, synth.surveyGrid(s, 5, 4, &buf), 1.0, 3);
    try e.configure(s, one);
    e.run();
    const spread_one = entropy(&e.result.tau_post);
    var buf2: [infer.max_readings]infer.Reading = undefined;
    const pts = synth.surveyGrid(s, 5, 4, &buf2);
    const n1 = pts.len;
    for (0..n1) |k| {
        buf2[n1 + k] = buf2[k];
        buf2[n1 + k].day = 7;
    }
    const two = synth.leakReadings(e, s, truth, buf2[0 .. 2 * n1], 1.0, 3);
    try e.configure(s, two);
    e.run();
    try testing.expect(entropy(&e.result.tau_post) < spread_one);
}

test "the suggested next reading is where explanations disagree" {
    const e = try newEngine();
    defer testing.allocator.destroy(e);
    // Only three readings, all on the left: the right is unknown territory
    // only if the left is ambiguous. Check the suggestion is a valid cell with
    // positive gain and not on top of an existing reading.
    const s = synth.defaultSetup();
    const rs = [_]infer.Reading{ .{ .x = 0.4, .y = 1.0, .value = 19, .day = 0 }, .{ .x = 0.8, .y = 1.0, .value = 15, .day = 0 }, .{ .x = 0.6, .y = 0.4, .value = 13, .day = 0 }, .{ .x = 0.6, .y = 1.8, .value = 12, .day = 0 } };
    try e.configure(s, &rs);
    e.run();
    var maxg: f64 = 0;
    for (e.result.next_gain[0..e.grid.cells()]) |v| maxg = @max(maxg, v);
    try testing.expect(maxg > 0);
    for (rs) |r| try testing.expect(@abs(r.x - e.result.next_x) >= 0.1 or @abs(r.y - e.result.next_y) >= 0.1);
}

test "the largest valid input finishes and stays finite" {
    const e = try newEngine();
    defer testing.allocator.destroy(e);
    var s = synth.defaultSetup();
    s.w = wall.max_w;
    s.h = wall.max_h;
    var rs: [infer.max_readings]infer.Reading = undefined;
    for (0..infer.max_readings) |k| {
        const f: f64 = @floatFromInt(k);
        rs[k] = .{ .x = @mod(f * 0.731, s.w), .y = @mod(f * 0.377, s.h), .value = if (k % 7 == 0) 100 else 0, .day = infer.max_day };
    }
    try e.configure(s, &rs);
    e.run();
    var tot: f64 = 0;
    for (e.result.model_prob) |p| {
        try testing.expect(std.math.isFinite(p));
        tot += p;
    }
    try testing.expectApproxEqAbs(1.0, tot, 1e-9);
}

fn entropy(p: []const f64) f64 {
    var h: f64 = 0;
    for (p) |v| if (v > 0) {
        h -= v * @log(v);
    };
    return h;
}
