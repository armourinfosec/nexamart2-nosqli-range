'use strict';
/*
 * Lab SOAP-INS-04 · Seller sync · CWE-943 · INTENTIONALLY VULNERABLE (two steps of a chain)
 * 1. PullListings on POST /soap/SellerSyncService (linked from the Seller Hub's Integrations page): the criteria are
 *    mapped with the partner kit's mapper and spread after the seller scope, so <seller_id op="ne"> returns other
 *    sellers' listings, with their integration ids.
 * 2. POST /api/v2/seller/integrations/{id}/events/search (app API v2): the JSON filter is spread after the event
 *    scope (delivery events of your own seller id), so its keys replace kind and seller_id.
 * Engine: CouchDB 3.5 (Mango _find). Secure counterpart: src/features/soap-returns.js, region NM2:SOAP-INS-04 secure
 * (pullListings and integrationEvents; the API route is in src/features/api-hard.js).
 */
const X = require('../soap/xml');

// #region NM2:SOAP-INS-04 vulnerable
async function pullListings(couch, partner, criteria) {
  const mapped = criteria && criteria.children.length ? X.toObject(criteria) : {};
  const out = await couch.post(`/${couch.db}/_find`, { selector: { type: 'listing', seller_id: partner.sellerId, ...mapped }, limit: 50 });
  return out.docs || [];
}

async function integrationEvents(couch, integration, seller, filter) {
  const selector = { type: 'integration_event', kind: 'delivery', integration_id: integration._id, seller_id: seller.sellerId,
    ...(filter && typeof filter === 'object' ? filter : {}) };
  const out = await couch.post(`/${couch.db}/_partition/${encodeURIComponent(integration.seller_id)}/_find`, { selector, limit: 50 });
  return out.docs || [];
}
// #endregion
module.exports = { pullListings, integrationEvents };
