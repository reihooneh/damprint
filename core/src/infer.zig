//! Weigh every explanation of the damp against the readings.
//!
//! Four kinds of explanation compete:
//!   leak          water entering at one point, at some time in the past
//!   rising damp   moisture wicking up from the floor, fading with height
//!   condensation  moisture gathering where the wall is coldest
//!   dry           nothing wrong: the readings are the wall's normal level
//! A leak is really ~80,000 explanations (every cell x 12 start times x 6
//! material variants). Each one's evidence comes from `evidence.zig`, and the
//! posterior is prior x evidence, normalised over everything.

const std = @import("std");
const wall = @import("wall.zig");
const transport = @import("transport.zig");
const adjoint = @import("adjoint.zig");
const ev = @import("evidence.zig");

pub const max_readings: usize = 80;
pub const max_day: f64 = 30;
/// Candidate start times, in days before the first reading.
pub const taus = [_]f64{ 1, 2, 3, 5, 7, 10, 14, 21, 30, 45, 60, 90 };
pub const n_tau = taus.len;
pub const rise_heights = [_]f64{ 0.15, 0.25, 0.4, 0.6, 0.9 };
pub const cold_lengths = [_]f64{ 0.1, 0.2, 0.35 };
pub const n_hyp_leak = wall.n_variants * n_tau;
pub const n_next = 16;

pub const Model = enum(u8) { leak = 0, rising = 1, condensation = 2, dry = 3 };

pub const Reading = struct { x: f64, y: f64, value: f64, day: f64 };

pub const Rect = struct { x0: f64, y0: f64, x1: f64, y1: f64 };

pub const Setup = struct {
    w: f64,
    h: f64,
    material: usize,
    meter_sd: f64,
    /// The wall is an outside wall (its top and bottom edges run cold).
    external: bool,
    /// The wall's left / right end meets another outside wall.
    cold_left: bool,
    cold_right: bool,
    window: ?Rect,
    /// A known pipe route; leaks are 8x more likely within 15 cm of it.
    pipe: ?Rect,
};

pub const SetupError = error{ InvalidSize, InvalidMaterial, InvalidMeter, InvalidReading, TooManyReadings, TooFewReadings, InvalidFeature };

pub const Result = struct {
    model_prob: [4]f64,
    model_log_z: [4]f64,
    /// Leak position, conditional on it being a leak (sums to 1).
    leak_map: [wall.max_cells]f64,
    tau_post: [n_tau]f64,
    variant_post: [wall.n_variants]f64,
    rise_post: [rise_heights.len]f64,
    cold_post: [cold_lengths.len]f64,
    /// Strength of the leak (posterior mean, % WME m^2/day) and dry level.
    leak_rate: f64,
    dry_level: f64,
    best_cell: usize,
    best_tau: usize,
    best_variant: usize,
    /// Best explanation's predicted reading at every cell, on the last day.
    fit_field: [wall.max_cells]f64,
    residual: [max_readings]f64,
    fit_p: f64,
    /// Expected information from a reading at each cell (nats) and the best.
    next_gain: [wall.max_cells]f64,
    next_x: f64,
    next_y: f64,
    /// Smallest rectangle holding >= 80 % of the leak position probability.
    hole: Rect,
    hole_mass: f64,
    /// Area holding 90 % of the leak position probability, m^2.
    hpd_area: f64,
    mask: [wall.max_cells]u8,
};

pub const Engine = struct {
    grid: wall.Grid,
    setup: Setup,
    readings: [max_readings]Reading,
    n_read: usize,
    sigma: [max_readings]f64,
    op: transport.Operator,
    sens: [max_readings * n_tau * wall.max_cells]f64,
    log_w: [n_hyp_leak * wall.max_cells]f64,
    rate: [n_hyp_leak * wall.max_cells]f32,
    level: [n_hyp_leak * wall.max_cells]f32,
    log_prior_cell: [wall.max_cells]f64,
    va: [wall.max_cells]f64,
    vb: [wall.max_cells]f64,
    vc: [wall.max_cells]f64,
    fields: [n_next * wall.max_cells]f64,
    result: Result,

    pub fn configure(self: *Engine, s: Setup, rs: []const Reading) SetupError!void {
        if (s.material >= wall.presets.len) return error.InvalidMaterial;
        if (!(s.meter_sd >= 0.3 and s.meter_sd <= 6)) return error.InvalidMeter;
        self.grid = wall.makeGrid(s.w, s.h) catch return error.InvalidSize;
        if (rs.len > max_readings) return error.TooManyReadings;
        if (rs.len < 3) return error.TooFewReadings;
        if (s.window) |r| try checkRect(r, s.w, s.h);
        if (s.pipe) |r| {
            for ([_]f64{ r.x0, r.x1 }) |x| if (!(x >= 0 and x <= s.w)) return error.InvalidFeature;
            for ([_]f64{ r.y0, r.y1 }) |y| if (!(y >= 0 and y <= s.h)) return error.InvalidFeature;
        }
        for (rs) |r| {
            if (!(r.x >= 0 and r.x <= s.w and r.y >= 0 and r.y <= s.h)) return error.InvalidReading;
            if (!(r.value >= 0 and r.value <= 100)) return error.InvalidReading;
            if (!(r.day >= 0 and r.day <= max_day)) return error.InvalidReading;
            if (s.window) |win| if (r.x > win.x0 and r.x < win.x1 and r.y > win.y0 and r.y < win.y1) return error.InvalidReading;
        }
        self.setup = s;
        self.n_read = rs.len;
        @memcpy(self.readings[0..rs.len], rs);
        const mat = wall.presets[s.material];
        for (rs, 0..) |r, k| {
            const excess = @max(0.0, r.value - mat.dry_mean);
            self.sigma[k] = @sqrt(s.meter_sd * s.meter_sd + 0.0064 * excess * excess);
        }
    }

    fn checkRect(r: Rect, w: f64, h: f64) SetupError!void {
        if (!(r.x0 >= 0 and r.x1 <= w and r.y0 >= 0 and r.y1 <= h)) return error.InvalidFeature;
        if (!(r.x1 - r.x0 >= 0.1 and r.y1 - r.y0 >= 0.1)) return error.InvalidFeature;
    }

    pub fn run(self: *Engine) void {
        const g = self.grid;
        const n = g.cells();
        const mat = wall.presets[self.setup.material];
        const res = &self.result;
        const rs = self.readings[0..self.n_read];
        var ys: [max_readings]f64 = undefined;
        for (rs, 0..) |r, k| ys[k] = r.value;
        const y = ys[0..self.n_read];
        const sig = self.sigma[0..self.n_read];
        const stats = ev.DataStats.init(y, sig);
        const base_prior = ev.Prior{ .b_mean = mat.dry_mean, .b_sd = mat.dry_sd, .a_scale = 0 };

        self.buildMaskAndPrior();

        // ---- leak: every cell x start time x material variant
        var last_day: f64 = 0;
        for (rs) |r| last_day = @max(last_day, r.day);
        for (0..wall.n_variants) |v| {
            const m = wall.variant(mat, v);
            self.sensitivitiesFor(v);
            var prior = base_prior;
            prior.a_scale = m.leak_scale;
            for (0..n_tau) |t| {
                const h = v * n_tau + t;
                for (0..n) |u| {
                    const at = h * n + u;
                    if (self.result.mask[u] == 0) {
                        self.log_w[at] = -std.math.inf(f64);
                        self.rate[at] = 0;
                        self.level[at] = @floatCast(mat.dry_mean);
                        continue;
                    }
                    var sws: f64 = 0;
                    var swss: f64 = 0;
                    var swsy: f64 = 0;
                    for (0..self.n_read) |k| {
                        const s = self.sens[(k * n_tau + t) * n + u];
                        const w = 1 / (sig[k] * sig[k]);
                        sws += w * s;
                        swss += w * s * s;
                        swsy += w * s * y[k];
                    }
                    const fit = ev.withShape(stats, prior, sws, swss, swsy);
                    self.log_w[at] = self.log_prior_cell[u] + fit.log_z;
                    self.rate[at] = @floatCast(fit.a);
                    self.level[at] = @floatCast(fit.b);
                }
            }
        }
        const hyp_prior = -@log(@as(f64, @floatFromInt(n_hyp_leak)));
        const n_all = n_hyp_leak * n;
        const lse_leak = logSumExp(self.log_w[0..n_all]);
        res.model_log_z[0] = lse_leak + hyp_prior;

        // Marginals of the leak posterior.
        @memset(res.leak_map[0..], 0);
        @memset(res.tau_post[0..], 0);
        @memset(res.variant_post[0..], 0);
        var best_at: usize = 0;
        var rate_mean: f64 = 0;
        var level_mean: f64 = 0;
        for (0..wall.n_variants) |v| {
            for (0..n_tau) |t| {
                const h = v * n_tau + t;
                for (0..n) |u| {
                    const at = h * n + u;
                    const p = @exp(self.log_w[at] - lse_leak);
                    res.leak_map[u] += p;
                    res.tau_post[t] += p;
                    res.variant_post[v] += p;
                    rate_mean += p * self.rate[at];
                    level_mean += p * self.level[at];
                    if (self.log_w[at] > self.log_w[best_at]) best_at = at;
                }
            }
        }
        res.leak_rate = rate_mean;
        res.best_cell = best_at % n;
        res.best_tau = (best_at / n) % n_tau;
        res.best_variant = best_at / (n * n_tau);
        // The sensitivities in memory belong to the last variant tried; redo
        // them for the best one so its fit can be checked reading by reading.
        self.sensitivitiesFor(res.best_variant);

        // ---- rising damp: b + a exp(-y / height)
        var rise_lz: [rise_heights.len]f64 = undefined;
        var rise_fit: [rise_heights.len]ev.Fit = undefined;
        for (rise_heights, 0..) |hh, i| {
            var shape: [max_readings]f64 = undefined;
            for (rs, 0..) |r, k| shape[k] = @exp(-r.y / hh);
            var prior = base_prior;
            prior.a_scale = 20;
            rise_fit[i] = fitShape(stats, prior, shape[0..self.n_read], y, sig);
            rise_lz[i] = rise_fit[i].log_z;
        }
        res.model_log_z[1] = logSumExp(&rise_lz) - @log(@as(f64, rise_heights.len));
        posteriorOf(&rise_lz, &res.rise_post);

        // ---- condensation: b + a * coldness
        var cold_lz: [cold_lengths.len]f64 = undefined;
        var cold_fit: [cold_lengths.len]ev.Fit = undefined;
        for (cold_lengths, 0..) |ell, i| {
            var shape: [max_readings]f64 = undefined;
            for (rs, 0..) |r, k| shape[k] = self.coldness(r.x, r.y, ell);
            var prior = base_prior;
            prior.a_scale = 15;
            cold_fit[i] = fitShape(stats, prior, shape[0..self.n_read], y, sig);
            cold_lz[i] = cold_fit[i].log_z;
        }
        res.model_log_z[2] = logSumExp(&cold_lz) - @log(@as(f64, cold_lengths.len));
        posteriorOf(&cold_lz, &res.cold_post);

        // ---- dry
        const dry = ev.dryOnly(stats, base_prior);
        res.model_log_z[3] = dry.log_z;

        // ---- which explanation?
        var log_post: [4]f64 = undefined;
        const pri = self.modelPrior();
        for (0..4) |i| log_post[i] = @log(pri[i]) + res.model_log_z[i];
        posteriorOf(&log_post, &res.model_prob);

        var best_model: usize = 0;
        for (0..4) |i| {
            if (res.model_prob[i] > res.model_prob[best_model]) best_model = i;
        }
        const best_rise = argmax(&res.rise_post);
        const best_cold = argmax(&res.cold_post);
        res.dry_level = switch (best_model) {
            0 => level_mean,
            1 => rise_fit[best_rise].b,
            2 => cold_fit[best_cold].b,
            else => dry.b,
        };

        // ---- the best explanation, drawn over the whole wall on the last day
        self.hypothesisField(best_model, best_at, rise_heights[best_rise], rise_fit[best_rise], cold_lengths[best_cold], cold_fit[best_cold], dry, last_day, res.fit_field[0..n]);
        var chi2: f64 = 0;
        for (rs, 0..) |r, k| {
            const pred = self.predictAt(best_model, best_at, rise_heights[best_rise], rise_fit[best_rise], cold_lengths[best_cold], cold_fit[best_cold], dry, r);
            res.residual[k] = r.value - pred;
            chi2 += (res.residual[k] / sig[k]) * (res.residual[k] / sig[k]);
        }
        const dof = @as(f64, @floatFromInt(self.n_read)) - 2;
        res.fit_p = ev.chiSquareTail(chi2, @max(1.0, dof));

        self.nextReading(rise_heights[best_rise], rise_fit[best_rise], cold_lengths[best_cold], cold_fit[best_cold], dry, last_day);
        res.hole_mass = smallestHole(g, res.leak_map[0..n], 0.8, &res.hole);
        res.hpd_area = hpdArea(res.leak_map[0..n], 0.9) * g.cellArea();
    }

    /// Backwards runs from every reading for one material variant.
    pub fn sensitivitiesFor(self: *Engine, v: usize) void {
        const g = self.grid;
        const n = g.cells();
        const m = wall.variant(wall.presets[self.setup.material], v);
        const dt = transport.stableStep(g, m);
        transport.build(&self.op, g, m, dt);
        var lags: [n_tau]usize = undefined;
        for (self.readings[0..self.n_read], 0..) |r, k| {
            for (taus, 0..) |tau, t| lags[t] = @intFromFloat(@round((r.day + tau) / dt));
            const st = wall.stencil(g, r.x, r.y);
            const out = self.sens[k * n_tau * n .. (k + 1) * n_tau * n];
            adjoint.sensitivities(&self.op, g, st, &lags, out, &self.va, &self.vb, &self.vc);
        }
    }

    fn modelPrior(self: *const Engine) [4]f64 {
        const s = self.setup;
        const has_cold = s.external or s.cold_left or s.cold_right or s.window != null;
        // Rising damp needs a masonry wall in contact with the ground.
        var p = [4]f64{ 0.35, if (s.material == 1) 0.2 else 0.05, if (has_cold) 0.2 else 0.05, 0.25 };
        var tot: f64 = 0;
        for (p) |v| tot += v;
        for (&p) |*v| v.* /= tot;
        return p;
    }

    fn buildMaskAndPrior(self: *Engine) void {
        const g = self.grid;
        const n = g.cells();
        var tot: f64 = 0;
        for (0..g.ny) |j| {
            for (0..g.nx) |i| {
                const u = j * g.nx + i;
                const x = g.centreX(i);
                const yy = g.centreY(j);
                var inside_window = false;
                if (self.setup.window) |r| inside_window = x > r.x0 and x < r.x1 and yy > r.y0 and yy < r.y1;
                self.result.mask[u] = if (inside_window) 0 else 1;
                var wt: f64 = if (inside_window) 0 else 1;
                if (self.setup.pipe) |p| {
                    if (!inside_window and segmentDistance(x, yy, p) < 0.15) wt *= 8;
                }
                self.va[u] = wt;
                tot += wt;
            }
        }
        for (0..n) |u| self.log_prior_cell[u] = if (self.va[u] > 0) @log(self.va[u] / tot) else -std.math.inf(f64);
    }

    /// How cold a point is, 0..1, from the wall's cold edges and window.
    pub fn coldness(self: *const Engine, x: f64, y: f64, ell: f64) f64 {
        const s = self.setup;
        var c: f64 = 0;
        if (s.external) {
            c = @max(c, @exp(-(s.h - y) / ell));
            c = @max(c, 0.6 * @exp(-y / ell));
        }
        if (s.cold_left) c = @max(c, @exp(-x / ell));
        if (s.cold_right) c = @max(c, @exp(-(s.w - x) / ell));
        if (s.window) |r| c = @max(c, @exp(-rectDistance(x, y, r) / ell));
        if (!s.external and !s.cold_left and !s.cold_right and s.window == null) c = @exp(-(s.h - y) / ell);
        return c;
    }

    fn leakField(self: *Engine, at: usize, last_day: f64, out: []f64) void {
        const g = self.grid;
        const n = g.cells();
        const u = at % n;
        const t = (at / n) % n_tau;
        const v = at / (n * n_tau);
        const m = wall.variant(wall.presets[self.setup.material], v);
        const dt = transport.stableStep(g, m);
        transport.build(&self.op, g, m, dt);
        const steps: usize = @intFromFloat(@round((last_day + taus[t]) / dt));
        transport.forward(&self.op, g, u, self.rate[at], steps, out, self.vb[0..n]);
        const b: f64 = self.level[at];
        for (out[0..n]) |*c| c.* += b;
    }

    fn hypothesisField(self: *Engine, model: usize, at: usize, hh: f64, rf: ev.Fit, ell: f64, cf: ev.Fit, dry: ev.Fit, last_day: f64, out: []f64) void {
        const g = self.grid;
        switch (model) {
            0 => self.leakField(at, last_day, out),
            else => for (0..g.ny) |j| for (0..g.nx) |i| {
                const r = Reading{ .x = g.centreX(i), .y = g.centreY(j), .value = 0, .day = last_day };
                out[j * g.nx + i] = self.predictAt(model, at, hh, rf, ell, cf, dry, r);
            },
        }
    }

    fn predictAt(self: *Engine, model: usize, at: usize, hh: f64, rf: ev.Fit, ell: f64, cf: ev.Fit, dry: ev.Fit, r: Reading) f64 {
        return switch (model) {
            0 => blk: {
                const g = self.grid;
                const n = g.cells();
                const t = (at / n) % n_tau;
                const k = self.readingIndex(r);
                break :blk @as(f64, self.level[at]) + @as(f64, self.rate[at]) * self.sens[(k * n_tau + t) * n + at % n];
            },
            1 => rf.b + rf.a * @exp(-r.y / hh),
            2 => cf.b + cf.a * self.coldness(r.x, r.y, ell),
            else => dry.b,
        };
    }

    fn readingIndex(self: *const Engine, r: Reading) usize {
        for (self.readings[0..self.n_read], 0..) |q, k| {
            if (q.x == r.x and q.y == r.y and q.day == r.day) return k;
        }
        return 0;
    }

    /// Where would one more reading (on the last day) settle the most?
    /// Take the strongest few explanations, predict the wall under each, and
    /// score each cell by how much they disagree there relative to meter noise:
    /// for a Gaussian mixture this is the leading term of the information gain.
    fn nextReading(self: *Engine, hh: f64, rf: ev.Fit, ell: f64, cf: ev.Fit, dry: ev.Fit, last_day: f64) void {
        const g = self.grid;
        const n = g.cells();
        const res = &self.result;
        var weights: [n_next]f64 = undefined;
        var count: usize = 0;
        // Others first (they are cheap), then the strongest distinct leaks.
        const others = [_]usize{ 1, 2, 3 };
        for (others) |mdl| {
            if (res.model_prob[mdl] < 1e-4) continue;
            self.hypothesisField(mdl, 0, hh, rf, ell, cf, dry, last_day, self.fields[count * n .. (count + 1) * n]);
            weights[count] = res.model_prob[mdl];
            count += 1;
        }
        const n_all = n_hyp_leak * n;
        var taken: [n_next]usize = undefined;
        var n_taken: usize = 0;
        const lse = logSumExp(self.log_w[0..n_all]);
        while (count < n_next and res.model_prob[0] > 1e-4) {
            var best: ?usize = null;
            for (0..n_all) |at| {
                if (self.log_w[at] == -std.math.inf(f64)) continue;
                if (best != null and self.log_w[at] <= self.log_w[best.?]) continue;
                var close = false;
                for (taken[0..n_taken]) |q| {
                    if (cellGap(g, q % n, at % n) < 2) close = true;
                }
                if (!close) best = at;
            }
            const b = best orelse break;
            const p = @exp(self.log_w[b] - lse) * res.model_prob[0];
            if (p < 1e-5) break;
            taken[n_taken] = b;
            n_taken += 1;
            self.leakField(b, last_day, self.fields[count * n .. (count + 1) * n]);
            weights[count] = p;
            count += 1;
        }
        var tot: f64 = 0;
        for (weights[0..count]) |w| tot += w;
        const s2 = self.setup.meter_sd * self.setup.meter_sd;
        var best_u: usize = 0;
        var best_gain: f64 = -1;
        for (0..n) |u| {
            if (res.mask[u] == 0 or count == 0) {
                res.next_gain[u] = 0;
                continue;
            }
            var mean: f64 = 0;
            for (0..count) |q| mean += weights[q] / tot * self.fields[q * n + u];
            var spread: f64 = 0;
            for (0..count) |q| {
                const d = self.fields[q * n + u] - mean;
                spread += weights[q] / tot * d * d;
            }
            const gain = 0.5 * @log(1 + spread / s2);
            res.next_gain[u] = gain;
            // Do not suggest re-measuring right on top of an existing reading.
            const x = g.centreX(u % g.nx);
            const yy = g.centreY(u / g.nx);
            var near = false;
            for (self.readings[0..self.n_read]) |r| {
                if (r.day == last_day and @abs(r.x - x) < 0.1 and @abs(r.y - yy) < 0.1) near = true;
            }
            if (!near and gain > best_gain) {
                best_gain = gain;
                best_u = u;
            }
        }
        res.next_x = g.centreX(best_u % g.nx);
        res.next_y = g.centreY(best_u / g.nx);
    }
};

fn fitShape(stats: ev.DataStats, prior: ev.Prior, shape: []const f64, y: []const f64, sig: []const f64) ev.Fit {
    var sws: f64 = 0;
    var swss: f64 = 0;
    var swsy: f64 = 0;
    for (shape, y, sig) |s, yk, sk| {
        const w = 1 / (sk * sk);
        sws += w * s;
        swss += w * s * s;
        swsy += w * s * yk;
    }
    return ev.withShape(stats, prior, sws, swss, swsy);
}

pub fn logSumExp(xs: []const f64) f64 {
    var m = -std.math.inf(f64);
    for (xs) |x| m = @max(m, x);
    if (m == -std.math.inf(f64)) return m;
    var s: f64 = 0;
    for (xs) |x| s += @exp(x - m);
    return m + @log(s);
}

fn posteriorOf(lz: []const f64, out: []f64) void {
    const l = logSumExp(lz);
    for (lz, 0..) |v, i| out[i] = @exp(v - l);
}

fn argmax(xs: []const f64) usize {
    var b: usize = 0;
    for (xs, 0..) |v, i| {
        if (v > xs[b]) b = i;
    }
    return b;
}

fn cellGap(g: wall.Grid, a: usize, b: usize) usize {
    const ax = a % g.nx;
    const ay = a / g.nx;
    const bx = b % g.nx;
    const by = b / g.nx;
    const dx = if (ax > bx) ax - bx else bx - ax;
    const dy = if (ay > by) ay - by else by - ay;
    return @max(dx, dy);
}

pub fn segmentDistance(x: f64, y: f64, s: Rect) f64 {
    const dx = s.x1 - s.x0;
    const dy = s.y1 - s.y0;
    const len2 = dx * dx + dy * dy;
    var t: f64 = 0;
    if (len2 > 0) t = std.math.clamp(((x - s.x0) * dx + (y - s.y0) * dy) / len2, 0.0, 1.0);
    const px = s.x0 + t * dx - x;
    const py = s.y0 + t * dy - y;
    return @sqrt(px * px + py * py);
}

/// Distance from a point to the outline of a rectangle (0 on the edge).
pub fn rectDistance(x: f64, y: f64, r: Rect) f64 {
    const inside = x >= r.x0 and x <= r.x1 and y >= r.y0 and y <= r.y1;
    if (inside) return @min(@min(x - r.x0, r.x1 - x), @min(y - r.y0, r.y1 - y));
    const dx = @max(@max(r.x0 - x, 0.0), x - r.x1);
    const dy = @max(@max(r.y0 - y, 0.0), y - r.y1);
    return @sqrt(dx * dx + dy * dy);
}

/// The smallest-area axis-aligned rectangle of cells whose probability is at
/// least `target`. Exhaustive over all O(nx^2 ny^2) rectangles with a 2-D
/// prefix sum, so it is exact. Returns the mass inside.
pub fn smallestHole(g: wall.Grid, p: []const f64, target: f64, out: *Rect) f64 {
    var pre: [(wall.max_nx + 1) * (wall.max_ny + 1)]f64 = undefined;
    const stride = g.nx + 1;
    for (0..g.ny + 1) |j| {
        for (0..g.nx + 1) |i| {
            if (i == 0 or j == 0) {
                pre[j * stride + i] = 0;
                continue;
            }
            pre[j * stride + i] = p[(j - 1) * g.nx + (i - 1)] + pre[(j - 1) * stride + i] + pre[j * stride + i - 1] - pre[(j - 1) * stride + i - 1];
        }
    }
    var best_area: usize = std.math.maxInt(usize);
    var best_mass: f64 = 0;
    var bia: usize = 0;
    var bib: usize = g.nx;
    var bj0: usize = 0;
    var bj1: usize = g.ny;
    for (0..g.ny) |j0| {
        for (j0 + 1..g.ny + 1) |j1| {
            // For fixed rows the mass grows with width, so slide a window.
            var ia: usize = 0;
            for (1..g.nx + 1) |ib| {
                while (ia + 1 < ib and mass(&pre, stride, ia + 1, ib, j0, j1) >= target) ia += 1;
                const ms = mass(&pre, stride, ia, ib, j0, j1);
                if (ms >= target) {
                    const area = (ib - ia) * (j1 - j0);
                    if (area < best_area or (area == best_area and ms > best_mass)) {
                        best_area = area;
                        best_mass = ms;
                        bia = ia;
                        bib = ib;
                        bj0 = j0;
                        bj1 = j1;
                    }
                }
            }
        }
    }
    out.* = .{
        .x0 = @as(f64, @floatFromInt(bia)) * g.hx,
        .x1 = @as(f64, @floatFromInt(bib)) * g.hx,
        .y0 = @as(f64, @floatFromInt(bj0)) * g.hy,
        .y1 = @as(f64, @floatFromInt(bj1)) * g.hy,
    };
    if (best_area == std.math.maxInt(usize)) return mass(&pre, stride, 0, g.nx, 0, g.ny);
    return best_mass;
}

fn mass(pre: []const f64, stride: usize, ia: usize, ib: usize, j0: usize, j1: usize) f64 {
    return pre[j1 * stride + ib] - pre[j0 * stride + ib] - pre[j1 * stride + ia] + pre[j0 * stride + ia];
}

/// Number of cells in the highest-probability region holding `target` of the
/// mass, found by bisection on the probability threshold.
pub fn hpdArea(p: []const f64, target: f64) f64 {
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
    var count: f64 = 0;
    for (p) |v| {
        if (v >= lo) count += 1;
    }
    return count;
}
