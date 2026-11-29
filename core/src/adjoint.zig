//! One backwards run per reading, instead of one forwards run per guess.
//!
//! A reading r taken at step N is w^T C[N], where w holds the interpolation
//! weights of the meter's position. With a leak of unit rate switched on L
//! steps before the reading, in cell j,
//!     r = dt / area * sum_{m < L} (w^T M^m)_j = dt / area * sum_{m < L} ((M^T)^m w)_j
//! so a single sequence a_m = (M^T)^m w tells us what *every* cell's leak
//! would do to this reading, for every start time at once. With ~1000 cells
//! and a dozen start times, that is ~12,000 forwards simulations replaced by
//! one backwards one, and because M^T is the exact transpose of the forward
//! step the two agree to rounding error.

const std = @import("std");
const wall = @import("wall.zig");
const transport = @import("transport.zig");

/// Fill `out[t * n + j]` with the reading's response to a unit leak in cell j
/// switched on `lags[t]` steps before the reading. `lags` must be ascending.
pub fn sensitivities(
    op: *const transport.Operator,
    g: wall.Grid,
    st: wall.Stencil,
    lags: []const usize,
    out: []f64,
    a: []f64,
    tmp: []f64,
    cum: []f64,
) void {
    const n = op.n;
    @memset(a[0..n], 0);
    @memset(cum[0..n], 0);
    for (st.idx, st.wt) |idx, wt| a[idx] += wt;
    const scale = op.dt / g.cellArea();
    var t: usize = 0;
    // Lags of 0 mean "switched on at the moment of reading": no response yet.
    while (t < lags.len and lags[t] == 0) : (t += 1) @memset(out[t * n .. (t + 1) * n], 0);
    if (t == lags.len) return;
    const last = lags[lags.len - 1];
    var m: usize = 0;
    while (m < last) : (m += 1) {
        for (0..n) |j| cum[j] += scale * a[j];
        while (t < lags.len and lags[t] == m + 1) : (t += 1) {
            @memcpy(out[t * n .. (t + 1) * n], cum[0..n]);
        }
        if (m + 1 < last) {
            op.applyTranspose(a[0..n], tmp[0..n]);
            @memcpy(a[0..n], tmp[0..n]);
        }
    }
}
