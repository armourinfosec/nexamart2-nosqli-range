'use strict';
/*
 * Lab SOAP-VH-02 · Fault or no fault · CWE-943 · INTENTIONALLY VULNERABLE
 * Operation: ValidateReturnLabel on POST /soap/ReturnsService · engine: MongoDB 8.0 (server-side JavaScript)
 * The label code is placed inside a $where JavaScript expression. The answer is always <queued>true</queued>; the
 * only signal is whether the expression ran or threw, which comes back as a SOAP fault.
 * Secure counterpart: src/features/soap-returns.js, region NM2:SOAP-VH-02 secure (validateLabel).
 */
// #region NM2:SOAP-VH-02 vulnerable
async function validateLabel(db, raNumber, labelCode, { maxTimeMS }) {
  return db.collection('return_labels').findOne({ raNumber, $where: `this.labelCode == '${labelCode}'` }, { maxTimeMS });
}
// #endregion
module.exports = { validateLabel, usesServerSideJs: true };
