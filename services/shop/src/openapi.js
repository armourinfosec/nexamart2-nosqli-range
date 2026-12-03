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
