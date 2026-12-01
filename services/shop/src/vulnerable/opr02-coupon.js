'use strict';
/*
 * Lab OPR-02 · The staff discount · CWE-943 (+CWE-20) · INTENTIONALLY VULNERABLE
 * Route: POST /cart/coupon · parameter: code (form, urlencoded extended) · engine: MongoDB 8.0
 * Query context: equality value in the coupon lookup; checkout then trusts the coupon on the cart.
 * Secure counterpart: src/features/cart.js, region NM2:OPR-02 secure (findCoupon, couponAllowedAtCheckout).
 */
// #region NM2:OPR-02 vulnerable
async function findCoupon(db, body, user, { maxTimeMS }) {
  return db.collection('coupons').findOne(
    { code: body.code, active: true, validUntil: { $gt: new Date() } },
    { maxTimeMS },
  );
}

// Checkout re-reads the coupon by id and accepts it: staff coupons are protected only by the secrecy of their code.
function couponAllowedAtCheckout() {
  return true;
}
// #endregion
module.exports = { findCoupon, couponAllowedAtCheckout };
