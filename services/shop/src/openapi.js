'use strict';
// OpenAPI 3.1 documents of the app API. openapi.json is linked from the Developers page; openapi.internal.json is
// the support desk's copy and is not linked anywhere.
const SKU = { type: 'string', pattern: '^[A-Z0-9]{2,5}-[A-Z0-9]{2,8}$', example: 'HOM-001' };
const ERROR = { description: 'Error', content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } } };
const JSON_OK = (schema, description = 'OK') => ({ description, content: { 'application/json': { schema } } });
const COOKIE = [{ session: [] }];

function publicSpec() {
  return {
    openapi: '3.1.0',
    info: {
      title: 'NexaMart2 API',
      version: '2.4.0',
      description: [
        'The API behind the NexaMart2 app. Sign in on the website or in the app: the API uses the same session cookie.',
        'Bodies are JSON unless an operation says otherwise. Requests that send a body other than JSON must also send',
        '`X-Requested-With`. Clients behind proxies that only pass GET and POST may send POST with',
        '`X-HTTP-Method-Override: PUT` (or `DELETE`).',
        '',
        'Versions: v2 (current, since 2023). v1 was retired on 30 June 2025.',
      ].join('\n'),
      contact: { name: 'NexaMart2 developer support', email: 'developers@nexamart2.example' },
    },
    servers: [{ url: '/api/v2' }],
    components: {
      securitySchemes: { session: { type: 'apiKey', in: 'cookie', name: 'nexamart2_sid' } },
      schemas: {
        Error: { type: 'object', properties: { error: { type: 'string' } } },
        Product: { type: 'object', properties: { sku: SKU, name: { type: 'string' }, brand: { type: 'string' }, category: { type: 'string' },
          price: { type: 'number' }, rating: { type: 'number' }, url: { type: 'string' } } },
        Pickup: { type: 'object', properties: { orderNumber: { type: 'string' }, customer: { type: 'string' }, store: { type: 'string' },
          items: { type: 'array', items: { type: 'string' } }, status: { type: 'string' }, readyAt: { type: 'string', format: 'date-time' } } },
        BillingProfile: { type: 'object', required: ['company'], properties: { company: { type: 'string', minLength: 2, maxLength: 80 },
          vatId: { type: 'string', pattern: '^[A-Z]{2}[0-9A-Z]{6,12}$' }, invoiceEmail: { type: 'string', format: 'email' } } },
      },
    },
    paths: {
      '/products': {
        get: {
          summary: 'Browse the catalogue', operationId: 'listProducts', tags: ['Catalogue'],
          parameters: [
            { name: 'category', in: 'query', schema: { type: 'string', enum: ['home', 'kitchen', 'audio', 'computing', 'cameras', 'outdoors', 'fitness', 'garden', 'toys', 'office', 'software', 'gift-cards'] } },
            { name: 'brand', in: 'query', schema: { type: 'string', maxLength: 60 } },
            { name: 'page', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 50 } },
          ],
          responses: { 200: JSON_OK({ type: 'object', properties: { page: { type: 'integer' }, items: { type: 'array', items: { $ref: '#/components/schemas/Product' } } } }), 400: ERROR },
        },
      },
      '/products/{sku}': {
        get: {
          summary: 'One product, with the fields you choose', operationId: 'getProduct', tags: ['Catalogue'],
          parameters: [
            { name: 'sku', in: 'path', required: true, schema: SKU },
            { name: 'fields', in: 'query', description: 'Comma-separated list of: sku, name, brand, category, price, rating, reviews, description, digital.',
              schema: { type: 'string', example: 'name,price,rating' } },
          ],
          responses: { 200: JSON_OK({ type: 'object', properties: { product: { type: 'object' } } }), 400: ERROR, 404: ERROR },
        },
      },
      '/pickups/lookup': {
        post: {
          summary: 'Click & collect: find the order waiting for a collection code', operationId: 'lookupPickup', tags: ['Stores'],
          description: 'Used by the collection points in our stores. The code is the six-digit number in the "ready to collect" message.',
          requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', required: ['store', 'code'], additionalProperties: false, properties: {
            store: { type: 'string', enum: ['S-01', 'S-02', 'S-03', 'S-04', 'S-05'] }, code: { type: 'integer', minimum: 100000, maximum: 999999, example: 482913 } } } } } },
          responses: { 200: JSON_OK({ type: 'object', properties: { pickup: { $ref: '#/components/schemas/Pickup' } } }), 400: ERROR, 404: ERROR },
        },
      },
      '/me/pickups': {
        get: { summary: 'Your orders ready to collect, with their codes', operationId: 'myPickups', tags: ['Stores'], security: COOKIE,
          responses: { 200: JSON_OK({ type: 'object', properties: { pickups: { type: 'array', items: { $ref: '#/components/schemas/Pickup' } } } }), 401: ERROR } },
      },
      '/repairs/lookup': {
        post: {
          summary: 'Repair status by case number and e-mail address', operationId: 'lookupRepair', tags: ['Support'],
          description: 'The app sends JSON. The help centre form posts the same fields form-encoded (send X-Requested-With).',
          requestBody: { required: true, content: {
            'application/json': { schema: { type: 'object', required: ['caseNumber', 'email'], additionalProperties: false, properties: {
              caseNumber: { type: 'string', pattern: '^RC-[0-9]{6}$' }, email: { type: 'string', format: 'email' } } } },
            'application/x-www-form-urlencoded': { schema: { type: 'object', properties: { caseNumber: { type: 'string' }, email: { type: 'string' } } } },
          } },
          responses: { 200: JSON_OK({ type: 'object', properties: { repair: { type: 'object' } } }), 400: ERROR, 404: ERROR },
        },
      },
      '/me/billing-profile': {
        get: { summary: 'Your business billing profile', operationId: 'getBillingProfile', tags: ['Business'], security: COOKIE,
          responses: { 200: JSON_OK({ type: 'object', properties: { profile: { $ref: '#/components/schemas/BillingProfile' } } }), 401: ERROR } },
        put: { summary: 'Replace your billing profile', operationId: 'putBillingProfile', tags: ['Business'], security: COOKIE,
          requestBody: { required: true, content: { 'application/json': { schema: { $ref: '#/components/schemas/BillingProfile' } } } },
          responses: { 200: JSON_OK({ type: 'object' }), 400: ERROR, 401: ERROR } },
      },
      '/me/invoices': {
        get: { summary: "Invoices billed to your billing profile's company", operationId: 'myInvoices', tags: ['Business'], security: COOKIE,
          description: 'Colleagues who bill to the same company see the same invoices.',
          responses: { 200: JSON_OK({ type: 'object', properties: { invoices: { type: 'array', items: { type: 'object' } } } }), 401: ERROR } },
      },
      '/waitlists': {
        get: { summary: 'Products with a public waitlist', operationId: 'listWaitlists', tags: ['Catalogue'],
          responses: { 200: JSON_OK({ type: 'object' }) } },
      },
      '/waitlists/{sku}': {
        get: { summary: 'Who is waiting for a product (first name and initial)', operationId: 'getWaitlist', tags: ['Catalogue'],
          parameters: [{ name: 'sku', in: 'path', required: true, schema: SKU }],
          responses: { 200: JSON_OK({ type: 'object' }), 403: ERROR, 404: ERROR } },
      },
      '/coupons/validate': {
        post: { summary: 'Check a coupon code before checkout', operationId: 'validateCoupon', tags: ['Checkout'], security: COOKIE,
          description: '20 checks a minute per account.',
          requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', required: ['code'], properties: { code: { type: 'string', example: 'WELCOME10' } } } } } },
          responses: { 200: JSON_OK({ type: 'object', properties: { valid: { type: 'boolean' }, description: { type: 'string' } } }), 401: ERROR, 429: ERROR } },
      },
      '/batch': {
        post: { summary: 'Run up to 50 API calls in one request', operationId: 'batch', tags: ['Platform'], security: COOKIE,
          description: 'Sub-requests run in order with your session. A batch counts as one call against per-minute allowances.',
          requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', required: ['requests'], properties: {
            requests: { type: 'array', maxItems: 50, items: { type: 'object', required: ['method', 'path'], properties: {
              id: { type: 'string' }, method: { type: 'string', enum: ['GET', 'POST'] }, path: { type: 'string', example: '/coupons/validate' }, body: {} } } } } } } } },
          responses: { 200: JSON_OK({ type: 'object', properties: { responses: { type: 'array', items: { type: 'object', properties: {
            id: { type: 'string' }, status: { type: 'integer' }, body: {} } } } } }), 400: ERROR } },
      },
      '/seller/payouts': {
        get: { summary: 'Seller Hub: your payouts, ten at a time', operationId: 'sellerPayouts', tags: ['Seller Hub'], security: COOKIE,
          parameters: [{ name: 'cursor', in: 'query', description: 'The `next` value of the previous page.', schema: { type: 'string' } }],
          responses: { 200: JSON_OK({ type: 'object', properties: { payouts: { type: 'array', items: { type: 'object' } }, next: { type: ['string', 'null'] } } }), 400: ERROR, 401: ERROR } },
      },
      ...hardPaths(),
    },
  };
}

// The operations the Very Hard REST labs start from (PLAN.md §13). Routes the app only uses from its own pages are
// not in this document.
function hardPaths() {
  const obj = (properties, required) => ({ type: 'object', ...(required && { required }), properties });
  const body = (schema) => ({ required: true, content: { 'application/json': { schema } } });
  return {
    '/stores/stock': {
      post: { summary: 'Stock of a product at a store', operationId: 'storeStock', tags: ['Stores'],
        description: 'Answers through the API edge rule set: bodies of up to 160 bytes, printable ASCII. JSON, or a form body with `X-Requested-With`.',
        requestBody: body(obj({ sku: SKU, store: { type: 'string', enum: ['S-01', 'S-02', 'S-03', 'S-04', 'S-05'] } }, ['sku', 'store'])),
        responses: { 200: JSON_OK(obj({ stock: { type: 'array', items: { type: 'object' } } })), 400: ERROR, 403: ERROR } },
    },
    '/search': {
      get: { summary: 'App search: products by name words', operationId: 'appSearch', tags: ['Catalogue'],
        description: 'Words only, up to 48 characters. Full-width keyboard input is accepted.',
        parameters: [{ name: 'q', in: 'query', schema: { type: 'string', maxLength: 48, example: 'desk lamp' } }],
        responses: { 200: JSON_OK(obj({ count: { type: 'integer' }, results: { type: 'array', items: { type: 'object' } } })), 400: ERROR } },
    },
    '/partner/ping': {
      get: { summary: 'Partners: check a partner key', operationId: 'partnerPing', tags: ['Partners'],
        parameters: [{ name: 'X-Api-Key', in: 'header', required: true, schema: { type: 'string', example: 'pk_live_example.0123456789abcdef0123456789abcdef' } }],
        responses: { 204: { description: 'The key is valid' }, 401: ERROR } },
    },
    '/partner/statements': {
      get: { summary: 'Partners: monthly statements (signed request)', operationId: 'partnerStatements', tags: ['Partners'],
        description: 'Send X-Api-Key, X-Timestamp (Unix seconds) and X-Signature: the hex HMAC-SHA256, keyed with the key secret, of "GET\\n/api/v2/partner/statements\\n<timestamp>".',
        parameters: ['X-Api-Key', 'X-Timestamp', 'X-Signature'].map((name) => ({ name, in: 'header', required: true, schema: { type: 'string' } })),
        responses: { 200: JSON_OK(obj({ partner: { type: 'string' }, statements: { type: 'array', items: { type: 'object' } } })), 401: ERROR } },
    },
    '/seller/listings': {
      get: { summary: 'Seller Hub: your catalogue listings and their transfer codes', operationId: 'sellerListings', tags: ['Seller Hub'], security: COOKIE,
        responses: { 200: JSON_OK(obj({ listings: { type: 'array', items: { type: 'object' } } })), 401: ERROR } },
    },
    '/seller/listings/exists': {
      post: { summary: 'Seller Hub: is a listing already on the marketplace? (duplicate check)', operationId: 'listingExists', tags: ['Seller Hub'], security: COOKIE,
        requestBody: body(obj({ match: obj({ sku: { type: 'string', example: 'CPL-107' } }) }, ['match'])),
        responses: { 200: JSON_OK(obj({ exists: { type: 'boolean' } })), 400: ERROR, 401: ERROR } },
    },
    '/seller/listings/transfer': {
      post: { summary: "Seller Hub: take over another seller's listing with its transfer code", operationId: 'listingTransfer', tags: ['Seller Hub'], security: COOKIE,
        requestBody: body(obj({ sku: { type: 'string', example: 'BBC-107' }, transferCode: { type: 'string', pattern: '^[A-Z0-9]{12}$' } }, ['sku', 'transferCode'])),
        responses: { 202: JSON_OK({ type: 'object' }, 'Transfer requested'), 400: ERROR, 401: ERROR, 404: ERROR } },
    },
    '/seller/integrations/{id}/events/search': {
      post: { summary: 'Seller Hub: search the webhook deliveries of your ERP integration', operationId: 'integrationEvents', tags: ['Seller Hub'], security: COOKIE,
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string', example: 'S-1043:int-0123456789ab' } }],
        requestBody: body(obj({ filter: obj({ status: { type: 'string', enum: ['delivered', 'retrying'] } }) })),
        responses: { 200: JSON_OK(obj({ events: { type: 'array', items: { type: 'object' } } })), 400: ERROR, 401: ERROR, 404: ERROR } },
    },
    '/price-sheets/{id}': {
      get: { summary: 'Trade customers: a trade price sheet, opened with its access code', operationId: 'priceSheet', tags: ['Trade'], security: COOKIE,
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string', example: 'PS-AB12CD' } },
          { name: 'code', in: 'query', required: true, schema: { type: 'string', pattern: '^[A-Z0-9]{10}$' } }],
        responses: { 200: JSON_OK(obj({ sheet: { type: 'object' } })), 401: ERROR, 403: ERROR, 404: ERROR } },
    },
    '/lockers/{store}': {
      get: { summary: 'Pickup lockers at a store', operationId: 'storeLockers', tags: ['Stores'],
        parameters: [{ name: 'store', in: 'path', required: true, schema: { type: 'string', example: 'S-01' } }],
        responses: { 200: JSON_OK(obj({ lockers: { type: 'array', items: { type: 'object' } } })), 400: ERROR } },
    },
    '/me/addresses': {
      get: { summary: 'Your addresses and their delivery zones', operationId: 'myAddresses', tags: ['Account'], security: COOKIE,
        responses: { 200: JSON_OK(obj({ addresses: { type: 'array', items: { type: 'object' } } })), 401: ERROR } },
    },
    '/me/addresses/{id}': {
      get: { summary: 'One of your addresses', operationId: 'myAddress', tags: ['Account'], security: COOKIE,
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { 200: JSON_OK({ type: 'object' }), 401: ERROR, 404: ERROR } },
    },
    '/delivery/zones': {
      get: { summary: 'Delivery zones and the depot that serves each', operationId: 'deliveryZones', tags: ['Delivery'],
        responses: { 200: JSON_OK(obj({ zones: { type: 'array', items: { type: 'object' } } })) } },
    },
    '/depots/{id}/collection': {
      post: { summary: "Courier partners: a depot's night collection details", operationId: 'depotCollection', tags: ['Delivery'],
        description: 'The gate code is printed on the zone sheet of the depot. Depots without night collections answer 404.',
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string', example: 'D-01' } }],
        requestBody: body(obj({ gateCode: { type: 'string', pattern: '^[A-Z0-9]{6}$' } }, ['gateCode'])),
        responses: { 200: JSON_OK({ type: 'object' }), 403: ERROR, 404: ERROR } },
    },
  };
}

function internalSpec() {
  return {
    openapi: '3.1.0',
    info: {
      title: 'NexaMart2 API: internal operations',
      version: '2.4.0',
      description: 'Operations used by the support desk tools. Not part of the public API; do not hand out.',
    },
    servers: [{ url: '/api/v2' }],
    components: { securitySchemes: { session: { type: 'apiKey', in: 'cookie', name: 'nexamart2_sid' } } },
    paths: {
      '/internal/licences/verify': {
        post: {
          summary: 'Check that a licence key belongs to an order', operationId: 'verifyLicence', tags: ['Support desk'], security: COOKIE,
          description: 'Answers 204 when the order holds that key and 404 when it does not. Nothing else is returned.',
          requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', required: ['orderNumber', 'key'], properties: {
            orderNumber: { type: 'string', example: 'NM2-120117' }, key: { type: 'string', example: 'NXS-XXXX-XXXX-XXXX' } } } } } },
          responses: { 204: { description: 'The order holds this key' }, 404: { description: 'It does not' }, 401: ERROR },
        },
      },
    },
  };
}

module.exports = { publicSpec, internalSpec };
