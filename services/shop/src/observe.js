'use strict';
// Reports what the shop actually did to the validator (PLAN.md §7.1): the ids of what it sent or stored, the
// session it created, the field names present in returned objects. Never the request input text.
const config = require('./config');
const validator = require('./validator');

function actorOf(req) {
  const u = req.user;
  if (!u) return { id: null, kind: 'guest', roles: [] };
  return {
    id: String(u._id),
    kind: u.type === 'staff' ? 'staff' : (u.roles || []).includes('seller') ? 'seller' : 'customer',
    roles: u.roles || [],
    region: u.region || null,
    sellerId: u.sellerId || null,
    customerRef: u.customerRef || null,
  };
}

async function observe(req, { feature, kind = 'documents', ids = [], fields = [], via, sessionId, actor, elapsedMs }) {
  const b = req.binding;
  if (!b) return null; // the live store is not a lab
  try {
    const { data } = await validator.observe({
      lab: b.lab, generation: b.generation, mode: b.mode, build: config.build, feature, kind,
      ids: [...new Set(ids.map(String))].slice(0, 500), fields: [...new Set(fields)].slice(0, 100),
      via, sessionId, actor: actor || actorOf(req), elapsedMs,
    });
    return data;
  } catch {
    return null;
  }
}

module.exports = { observe, actorOf };
