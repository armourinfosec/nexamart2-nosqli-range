'use strict';
// Chooses between a lab's vulnerable implementation and the secure one (PLAN.md §2.4).
//
// The vulnerable implementation runs only when ALL of these hold:
//   * this process is the vulnerable build (NEXAMART2_BUILD=vulnerable);
//   * the visitor's session is bound to that lab (signed nexamart2_lab cookie from a launch ticket);
//   * the lab was launched in vulnerable mode.
// The secure build never loads src/vulnerable/ at all (checked by /internal/selfcheck and the unit tests).
const config = require('./config');

const VULN = config.build === 'vulnerable' ? require('./vulnerable') : null;

function vuln(req, labId) {
  const b = req.binding;
  if (!VULN || !b || b.lab !== labId || b.mode !== 'vulnerable') return null;
  return VULN[labId];
}

function vulnerableModulesLoaded() {
  return Object.keys(require.cache).filter((p) => p.includes(`${require('path').sep}vulnerable${require('path').sep}`));
}

module.exports = { vuln, vulnerableModulesLoaded };
