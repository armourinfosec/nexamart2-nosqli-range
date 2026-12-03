'use strict';
// XML for the partner SOAP service: parsing (saxes, never reads a DTD), a small element tree, the partner kit's
// XML-to-value mapper, and SOAP 1.1 / 1.2 envelopes and faults.
//
// Parsing: any <!DOCTYPE> is refused before an element is read, so no DTD, internal subset or external entity is
// ever processed (saxes itself only knows the five predefined entities and character references). Character
// references (&#x27;) and CDATA sections decode as XML says.
const { SaxesParser } = require('saxes');

const NS = {
  soap11: 'http://schemas.xmlsoap.org/soap/envelope/',
  soap12: 'http://www.w3.org/2003/05/soap-envelope',
  xsi: 'http://www.w3.org/2001/XMLSchema-instance',
  wsse: 'http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-wssecurity-secext-1.0.xsd',
  svc: 'urn:nexamart2:fulfilment:2019',
};
const MAX_DEPTH = 32;
const MAX_ELEMENTS = 2000;

class SoapFault extends Error {
  constructor(code, message, status = 500) {
    super(message);
    this.code = code; // 'Client' (Sender) or 'Server' (Receiver)
    this.status = status;
  }
}

// Parse a document into { name, uri, attrs: {local: value} + attrsNs: {uri|local: value}, children, text }.
function parse(text) {
  if (typeof text !== 'string' || !text.trim()) throw new SoapFault('Client', 'The request has no XML body.', 400);
  const parser = new SaxesParser({ xmlns: true, position: false });
  const root = { children: [] };
  const stack = [root];
  let count = 0;
  let failure = null;
  parser.on('doctype', () => { throw new SoapFault('Client', 'Document type declarations are not accepted.', 400); });
  parser.on('error', (e) => { failure = failure || e; });
  parser.on('opentag', (node) => {
    count += 1;
    if (count > MAX_ELEMENTS || stack.length > MAX_DEPTH) throw new SoapFault('Client', 'The request is too large.', 400);
    const attrs = {};
    const attrsNs = {};
    for (const a of Object.values(node.attributes)) {
      if (a.prefix === 'xmlns' || a.name === 'xmlns') continue;
      attrs[a.local] = a.value;
      attrsNs[`${a.uri || ''}|${a.local}`] = a.value;
    }
    const el = { name: node.local, uri: node.uri || '', attrs, attrsNs, children: [], text: '' };
    stack[stack.length - 1].children.push(el);
    stack.push(el);
  });
  const addText = (t) => { if (stack.length > 1) stack[stack.length - 1].text += t; };
  parser.on('text', addText);
  parser.on('cdata', addText);
  parser.on('closetag', () => { stack.pop(); });
  try {
    parser.write(text).close();
  } catch (e) {
    if (e instanceof SoapFault) throw e;
    throw new SoapFault('Client', 'The request is not well-formed XML.', 400);
  }
  if (failure) throw new SoapFault('Client', 'The request is not well-formed XML.', 400);
  if (root.children.length !== 1) throw new SoapFault('Client', 'The request is not well-formed XML.', 400);
  return root.children[0];
}

const child = (el, name) => (el ? el.children.find((c) => c.name === name) : undefined);
const children = (el, name) => (el ? el.children.filter((c) => c.name === name) : []);
const isNil = (el) => ['true', '1'].includes((el.attrsNs[`${NS.xsi}|nil`] || '').trim());
const xsiType = (el) => (el.attrsNs[`${NS.xsi}|type`] || '').replace(/^[^:]*:/, '');
// The text of a simple element; an element with child elements, or none at all, has no text value.
const textOf = (el) => (el && !el.children.length ? el.text : '');

// The partner kit's mapper (2019): an element becomes a value. Child elements make an object (a repeated name makes
// an array; children that are all <item> make a list, as SOAP encoding writes arrays), xsi:nil="true" is null,
// xsi:type int/decimal/boolean types the text, and an op="…" attribute wraps the value as {"$<op>": value}: the kit
// documents eq, gte, lte and in for criteria.
function toValue(el) {
  let value;
  if (isNil(el)) value = null;
  else if (el.children.length && el.children.every((c) => c.name === 'item')) value = el.children.map(toValue);
  else if (el.children.length) value = toObject(el);
  else value = typed(el.text, xsiType(el));
  const op = el.attrs.op;
  if (!op) return value;
  return { [`$${op}`]: op === 'in' && typeof value === 'string' ? value.split(',').map((s) => s.trim()) : value };
}

function toObject(el) {
  const groups = new Map();
  for (const c of el.children) {
    if (!groups.has(c.name)) groups.set(c.name, []);
    groups.get(c.name).push(toValue(c));
  }
  // fromEntries defines own properties, so an element named __proto__ is just a key.
  return Object.fromEntries([...groups].map(([k, list]) => [k, list.length === 1 ? list[0] : list]));
}

function typed(text, type) {
  if (type === 'int' || type === 'integer' || type === 'long') return Number.parseInt(text, 10);
  if (type === 'decimal' || type === 'double') return Number(text);
  if (type === 'boolean') return text.trim() === 'true' || text.trim() === '1';
  return text;
}

// ------------------------------------------------------------------ envelopes
function envelope(req) {
  const doc = parse(req.body);
  const version = doc.uri === NS.soap12 ? '1.2' : doc.uri === NS.soap11 ? '1.1' : null;
  if (doc.name !== 'Envelope' || !version) throw new SoapFault('Client', 'Send a SOAP 1.1 or SOAP 1.2 Envelope.', 400);
  const header = doc.children.find((c) => c.name === 'Header' && c.uri === doc.uri);
  const body = doc.children.find((c) => c.name === 'Body' && c.uri === doc.uri);
  const op = body && body.children[0];
  if (!op) throw new SoapFault('Client', 'The Body holds no operation.', 400);
  return { version, header, op };
}

function escape(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

// A plain value as XML: objects become elements, arrays repeat their element, null is xsi:nil.
function toXml(name, value, indent = '      ') {
  if (Array.isArray(value)) return value.map((v) => toXml(name, v, indent)).join('');
  if (value === null || value === undefined) return `${indent}<${name} xsi:nil="true"/>\n`;
  if (value instanceof Date) return `${indent}<${name}>${value.toISOString()}</${name}>\n`;
  if (typeof value === 'object' && value._bsontype) return `${indent}<${name}>${escape(String(value))}</${name}>\n`;
  if (typeof value === 'object') {
    const inner = Object.entries(value).filter(([k]) => /^[A-Za-z_][\w.-]*$/.test(k)).map(([k, v]) => toXml(k, v, `${indent}  `)).join('');
    return `${indent}<${name}>\n${inner}${indent}</${name}>\n`;
  }
  return `${indent}<${name}>${escape(value)}</${name}>\n`;
}

function respond(res, version, opName, inner) {
  const env = version === '1.2' ? NS.soap12 : NS.soap11;
  res.status(200).type(version === '1.2' ? 'application/soap+xml; charset=utf-8' : 'text/xml; charset=utf-8').send(
    `<?xml version="1.0" encoding="UTF-8"?>\n<soap:Envelope xmlns:soap="${env}" xmlns:xsi="${NS.xsi}">\n  <soap:Body>\n`
    + `    <${opName}Response xmlns="${NS.svc}">\n${inner}    </${opName}Response>\n  </soap:Body>\n</soap:Envelope>\n`);
}

function fault(res, version, code, message, status = 500) {
  if (version === '1.2') {
    const value = code === 'Client' ? 'soap:Sender' : 'soap:Receiver';
    return res.status(status).type('application/soap+xml; charset=utf-8').send(
      `<?xml version="1.0" encoding="UTF-8"?>\n<soap:Envelope xmlns:soap="${NS.soap12}">\n  <soap:Body>\n    <soap:Fault>\n`
      + `      <soap:Code><soap:Value>${value}</soap:Value></soap:Code>\n`
      + `      <soap:Reason><soap:Text xml:lang="en">${escape(message)}</soap:Text></soap:Reason>\n`
      + '    </soap:Fault>\n  </soap:Body>\n</soap:Envelope>\n');
  }
  return res.status(status).type('text/xml; charset=utf-8').send(
    `<?xml version="1.0" encoding="UTF-8"?>\n<soap:Envelope xmlns:soap="${NS.soap11}">\n  <soap:Body>\n    <soap:Fault>\n`
    + `      <faultcode>soap:${code}</faultcode>\n      <faultstring>${escape(message)}</faultstring>\n`
    + '    </soap:Fault>\n  </soap:Body>\n</soap:Envelope>\n');
}

module.exports = { NS, SoapFault, parse, child, children, isNil, xsiType, textOf, toValue, toObject, escape, toXml, envelope, respond, fault };
