//! How well does one explanation fit the readings, with its unknowns averaged out?
//!
//! Every explanation Damprint considers has the same shape:
//!     reading_k = b + a * s_k + noise_k
//! where s_k is what the explanation predicts at reading k for unit strength,
//! b is the wall's dry reading and a >= 0 is the strength (how bad the leak,
//! rising damp or condensation is). Both unknowns get priors and are
//! integrated out exactly, giving the marginal likelihood ("evidence")
//!     p(readings | explanation).
//! That integral is the heart of the comparison: an explanation only scores
//! well if it fits *without* having to be tuned to the data.

const std = @import("std");

pub const Prior = struct {
    b_mean: f64,
    b_sd: f64,
    /// Scale of the half-normal prior on the strength a >= 0.
    a_scale: f64,
};

pub const Fit = struct {
    log_z: f64,
    /// Posterior means of the dry level b and strength a.
    b: f64,
    a: f64,
};

/// Sufficient statistics of the readings that do not depend on s.
pub const DataStats = struct {
    sw: f64 = 0,
    swy: f64 = 0,
    swyy: f64 = 0,
    log_norm: f64 = 0,

    pub fn init(y: []const f64, sigma: []const f64) DataStats {
        var d = DataStats{};
        for (y, sigma) |yk, sk| {
            const w = 1 / (sk * sk);
            d.sw += w;
            d.swy += w * yk;
            d.swyy += w * yk * yk;
            d.log_norm -= 0.5 * @log(2 * std.math.pi * sk * sk);
        }
        return d;
    }
};

/// Evidence when only b is unknown (no moisture problem at all).
pub fn dryOnly(d: DataStats, p: Prior) Fit {
    const pb = 1 / (p.b_sd * p.b_sd);
    const a_ = d.sw + pb;
    const h = d.swy + p.b_mean * pb;
    const m = h / a_;
    const log_z = d.log_norm + 0.5 * @log(pb) - 0.5 * @log(a_) -
        0.5 * (d.swyy + p.b_mean * p.b_mean * pb - h * m);
    return .{ .log_z = log_z, .b = m, .a = 0 };
}

/// Evidence for b + a*s with a >= 0. `sws`, `swss`, `swsy` are the weighted
/// sums of s, s^2 and s*y over the readings.
pub fn withShape(d: DataStats, p: Prior, sws: f64, swss: f64, swsy: f64) Fit {
    const pb = 1 / (p.b_sd * p.b_sd);
    const pa = 1 / (p.a_scale * p.a_scale);
    // Posterior precision A and its right-hand side h.
    const a11 = d.sw + pb;
    const a12 = sws;
    const a22 = swss + pa;
    const det = a11 * a22 - a12 * a12;
    const h1 = d.swy + p.b_mean * pb;
    const h2 = swsy;
    const mb = (a22 * h1 - a12 * h2) / det;
    const ma = (a11 * h2 - a12 * h1) / det;
    const quad = h1 * mb + h2 * ma;
    const log_full = d.log_norm + 0.5 * @log(pb * pa) - 0.5 * @log(det) -
        0.5 * (d.swyy + p.b_mean * p.b_mean * pb - quad);
    // The half-normal prior is twice a normal on a >= 0; the posterior mass on
    // a >= 0 is Phi(ma / sd_a).
    const var_a = a11 / det;
    const sd_a = @sqrt(var_a);
    const z = ma / sd_a;
    const log_z = log_full + std.math.ln2 + logPhi(z);
    // Mean of the truncated posterior, and b moved along with it.
    const ea = ma + sd_a * millsRatio(z);
    const cov_ab = -a12 / det;
    const eb = mb + (cov_ab / var_a) * (ea - ma);
    return .{ .log_z = log_z, .b = eb, .a = ea };
}

/// phi(z) / Phi(z), stable for very negative z.
pub fn millsRatio(z: f64) f64 {
    if (z < -8) {
        // Asymptotic: phi/Phi ~ -z / (1 - 1/z^2 + 3/z^4)
        const iz2 = 1 / (z * z);
        return -z / (1 - iz2 + 3 * iz2 * iz2);
    }
    const phi = @exp(-0.5 * z * z) / @sqrt(2 * std.math.pi);
    return phi / (0.5 * erfc(-z / std.math.sqrt2));
}

/// log of the standard normal CDF.
pub fn logPhi(z: f64) f64 {
    if (z < -8) {
        const iz2 = 1 / (z * z);
        return -0.5 * z * z - @log(-z) - 0.5 * @log(2 * std.math.pi) + @log(1 - iz2 + 3 * iz2 * iz2);
    }
    return @log(0.5 * erfc(-z / std.math.sqrt2));
}

/// Complementary error function (Numerical Recipes' Chebyshev fit,
/// fractional error below 1.2e-7 everywhere).
pub fn erfc(x: f64) f64 {
    const z = @abs(x);
    const t = 1 / (1 + 0.5 * z);
    const r = t * @exp(-z * z - 1.26551223 + t * (1.00002368 + t * (0.37409196 + t * (0.09678418 +
        t * (-0.18628806 + t * (0.27886807 + t * (-1.13520398 + t * (1.48851587 +
        t * (-0.82215223 + t * 0.17087277)))))))));
    return if (x >= 0) r else 2 - r;
}

/// Wilson-Hilferty approximation to the upper tail of a chi-square.
pub fn chiSquareTail(x: f64, dof: f64) f64 {
    if (dof <= 0) return 1;
    const k = dof;
    const z = (std.math.cbrt(x / k) - (1 - 2 / (9 * k))) / @sqrt(2 / (9 * k));
    return 0.5 * erfc(z / std.math.sqrt2);
}
