//! The WebAssembly face of the engine: one flat input buffer, one flat output
//! buffer, no imports. The page writes numbers into `input`, calls `run`, and
//! reads numbers back out of `output`. The layout is documented in
//! site/src/engine/layout.js and checked by tests on both sides.

const std = @import("std");
const wall = @import("wall.zig");
const infer = @import("infer.zig");
const synth = @import("synth.zig");

pub const layout_version: i32 = 1;
pub const header: usize = 18;
pub const input_len: usize = header + 4 * infer.max_readings;

pub const o_scalars: usize = 0;
pub const o_tau: usize = 24;
pub const o_variant: usize = o_tau + infer.n_tau;
pub const o_rise: usize = o_variant + wall.n_variants;
pub const o_cold: usize = o_rise + infer.rise_heights.len;
pub const o_resid: usize = o_cold + infer.cold_lengths.len;
pub const o_leak: usize = o_resid + infer.max_readings;
pub const o_fit: usize = o_leak + wall.max_cells;
pub const o_gain: usize = o_fit + wall.max_cells;
pub const o_mask: usize = o_gain + wall.max_cells;
pub const output_len: usize = o_mask + wall.max_cells;

var engine: infer.Engine = undefined;
var input: [input_len]f64 = undefined;
var output: [output_len]f64 = undefined;
var scratch: [infer.max_readings]infer.Reading = undefined;

export fn layoutVersion() i32 {
    return layout_version;
}
export fn inputPtr() [*]f64 {
    return &input;
}
export fn inputLen() i32 {
    return @intCast(input_len);
}
export fn outputPtr() [*]f64 {
    return &output;
}
export fn outputLen() i32 {
    return @intCast(output_len);
}
export fn maxReadings() i32 {
    return @intCast(infer.max_readings);
}
export fn maxCells() i32 {
    return @intCast(wall.max_cells);
}
export fn tauAt(i: i32) f64 {
    if (i < 0 or i >= infer.n_tau) return -1;
    return infer.taus[@intCast(i)];
}

fn flag(v: f64) bool {
    return v == 1;
}

/// Read the setup and readings out of `input`. Returns a negative code on a
/// malformed header; field ranges are checked later by `configure`.
fn parse(out: *infer.Setup) i32 {
    const n_f = input[17];
    if (!(n_f >= 0 and n_f <= @as(f64, @floatFromInt(infer.max_readings)) and n_f == @floor(n_f))) return -5;
    const mat_f = input[2];
    if (!(mat_f >= 0 and mat_f < @as(f64, @floatFromInt(wall.presets.len)) and mat_f == @floor(mat_f))) return -2;
    for ([_]usize{ 4, 5, 6, 7, 12 }) |i| if (!(input[i] == 0 or input[i] == 1)) return -8;
    const n: usize = @intFromFloat(n_f);
    for (0..n) |k| {
        const b = header + 4 * k;
        scratch[k] = .{ .x = input[b], .y = input[b + 1], .value = input[b + 2], .day = input[b + 3] };
    }
    out.* = .{
        .w = input[0],
        .h = input[1],
        .material = @intFromFloat(mat_f),
        .meter_sd = input[3],
        .external = flag(input[4]),
        .cold_left = flag(input[5]),
        .cold_right = flag(input[6]),
        .window = if (flag(input[7])) .{ .x0 = input[8], .y0 = input[9], .x1 = input[10], .y1 = input[11] } else null,
        .pipe = if (flag(input[12])) .{ .x0 = input[13], .y0 = input[14], .x1 = input[15], .y1 = input[16] } else null,
    };
    return @intCast(n);
}

fn code(err: infer.SetupError) i32 {
    return switch (err) {
        error.InvalidSize => -1,
        error.InvalidMaterial => -2,
        error.InvalidMeter => -3,
        error.InvalidReading => -4,
        error.TooManyReadings => -5,
        error.TooFewReadings => -6,
        error.InvalidFeature => -7,
    };
}

/// Returns 0 on success, or a negative code naming what was wrong:
/// -1 size, -2 material, -3 meter, -4 a reading, -5 too many, -6 too few,
/// -7 window or pipe, -8 malformed header.
export fn run() i32 {
    var s: infer.Setup = undefined;
    const n = parse(&s);
    if (n < 0) return n;
    engine.configure(s, scratch[0..@intCast(n)]) catch |err| return code(err);
    engine.run();
    pack();
    return 0;
}

/// Fill in the values of the readings in `input` with what a leak at (x, y)
/// switched on `tau` days before day 0 would show, plus meter noise. This is
/// the same generator the tests use, so the page can run its own honesty check.
export fn synthLeak(x: f64, y: f64, tau: f64, rate: f64, variant: i32, noise: f64, seed: u32) i32 {
    var s: infer.Setup = undefined;
    const n = parse(&s);
    if (n < 0) return n;
    if (!(tau >= 0.5 and tau <= 120 and rate >= 0 and rate <= 20 and noise >= 0 and noise <= 10)) return -9;
    if (variant < 0 or variant >= wall.n_variants) return -9;
    const nn: usize = @intCast(n);
    for (scratch[0..nn]) |*r| r.value = 0;
    // Run the full input check first so the generator only sees sane walls.
    if (nn < 3) return -6;
    engine.configure(s, scratch[0..nn]) catch |err| return code(err);
    if (!(x >= 0 and x <= s.w and y >= 0 and y <= s.h)) return -9;
    const truth = synth.Leak{ .x = x, .y = y, .tau = tau, .rate = rate, .variant = @intCast(variant) };
    _ = synth.leakReadings(&engine, s, truth, scratch[0..nn], noise, seed);
    for (0..nn) |k| input[header + 4 * k + 2] = scratch[k].value;
    return 0;
}

fn pack() void {
    const r = &engine.result;
    const g = engine.grid;
    const n = g.cells();
    @memset(&output, 0);
    for (0..4) |i| {
        output[i] = r.model_prob[i];
        output[4 + i] = r.model_log_z[i];
    }
    output[8] = @floatFromInt(g.nx);
    output[9] = @floatFromInt(g.ny);
    output[10] = r.leak_rate;
    output[11] = r.dry_level;
    output[12] = @floatFromInt(r.best_cell);
    output[13] = @floatFromInt(r.best_tau);
    output[14] = @floatFromInt(r.best_variant);
    output[15] = r.fit_p;
    output[16] = r.next_x;
    output[17] = r.next_y;
    output[18] = r.hole.x0;
    output[19] = r.hole.y0;
    output[20] = r.hole.x1;
    output[21] = r.hole.y1;
    output[22] = r.hole_mass;
    output[23] = r.hpd_area;
    @memcpy(output[o_tau .. o_tau + infer.n_tau], &r.tau_post);
    @memcpy(output[o_variant .. o_variant + wall.n_variants], &r.variant_post);
    @memcpy(output[o_rise .. o_rise + infer.rise_heights.len], &r.rise_post);
    @memcpy(output[o_cold .. o_cold + infer.cold_lengths.len], &r.cold_post);
    @memcpy(output[o_resid .. o_resid + engine.n_read], r.residual[0..engine.n_read]);
    @memcpy(output[o_leak .. o_leak + n], r.leak_map[0..n]);
    @memcpy(output[o_fit .. o_fit + n], r.fit_field[0..n]);
    @memcpy(output[o_gain .. o_gain + n], r.next_gain[0..n]);
    for (0..n) |u| output[o_mask + u] = @floatFromInt(r.mask[u]);
}

comptime {
    std.debug.assert(o_tau >= 24);
}

/// Section offsets in `output`, in this order: tau, variant, rise, cold,
/// residual, leak map, fit field, gain, mask, total length.
export fn sectionOffset(i: i32) i32 {
    const all = [_]usize{ o_tau, o_variant, o_rise, o_cold, o_resid, o_leak, o_fit, o_gain, o_mask, output_len };
    if (i < 0 or i >= all.len) return -1;
    return @intCast(all[@intCast(i)]);
}
