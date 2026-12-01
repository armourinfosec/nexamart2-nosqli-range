'use strict';
// INTENTIONALLY VULNERABLE implementations, one module per lab. Loaded only by the vulnerable build
// (src/dispatch.js); the secure build never requires this folder.
module.exports = {
  'OPR-01': require('./opr01-order-tracking'),
  'OPR-02': require('./opr02-coupon'),
  'OPR-03': require('./opr03-customer-search'),
  'AUTH-01': require('./auth01-email-code'),
  'AUTH-02': require('./auth02-staff-digest'),
  'AUTH-03': require('./auth03-recovery-complete'),
  'BOOL-01': require('./bool01-giftcard-balance'),
  'BOOL-02': require('./bool02-email-available'),
  'BLIND-01': require('./blind01-recovery-verify'),
  'BLIND-02': require('./blind02-order-search'),
  'API-01': require('./api01-product-search'),
  'API-02': require('./api02-orders-api'),
  'AGG-01': require('./agg01-commissions'),
  'AGG-02': require('./agg02-sales-groupby'),
  'AGG-03': require('./agg03-analytics-stages'),
  'SEC-01': require('./sec01-alert-runner'),
  'SEC-02': require('./sec02-recommendations'),
  'MDB-01': require('./mdb01-ejson-verify'),
  'RED-01': require('./red01-suggest'),
  'RED-02': require('./red02-reserve'),
  'CDB-01': require('./cdb01-payouts'),
  'CDB-02': require('./cdb02-statements'),
};
