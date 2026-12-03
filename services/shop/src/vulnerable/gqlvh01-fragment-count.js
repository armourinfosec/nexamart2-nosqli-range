'use strict';
/*
 * Lab GQL-VH-01 · Fragments don't count · CWE-943 · INTENTIONALLY VULNERABLE
 * Field: registryAccess(registry, passcode: JSON) on POST /graphql/hub · engine: MongoDB 8.0
 * The passcode is a JSON value placed in the query as it is, so an operator ($regex) asks a true/false question.
 * The checks are limited (3 per operation, 10 a minute, batches counted), but the counter walks the operation's own
 * selections only: aliases inside a named fragment are neither counted nor charged.
 * Secure counterpart: src/features/graphql-hub.js, region NM2:GQL-VH-01 secure (countChecks, registryAccess).
 */
const { Kind } = require('graphql');

// #region NM2:GQL-VH-01 vulnerable
function countChecks(document) {
  let n = 0;
  const walk = (set) => {
    for (const sel of set ? set.selections : []) {
      if (sel.kind === Kind.FIELD) {
        if (sel.name.value === 'registryAccess') n += 1;
        walk(sel.selectionSet);
      } else if (sel.kind === Kind.INLINE_FRAGMENT) {
        walk(sel.selectionSet);
      }
    }
  };
  for (const def of document.definitions) if (def.kind === Kind.OPERATION_DEFINITION) walk(def.selectionSet);
  return n;
}

async function registryAccess(db, registry, passcode, { maxTimeMS }) {
  return db.collection('registries').findOne({ id: registry, visibility: 'private', passcode }, { maxTimeMS });
}
// #endregion
module.exports = { countChecks, registryAccess };
