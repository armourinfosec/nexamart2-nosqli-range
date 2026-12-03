'use strict';
// WSDL 1.1 documents of the partner returns service (/soap/ReturnsService, with its operations part at ?wsdl=ops) and
// the seller sync service (/soap/SellerSyncService). Generated from the operation tables below.
const { escape } = require('./xml');

const RETURNS_NS = 'urn:nexamart2:returns:2021';
const SYNC_NS = 'urn:nexamart2:sellersync:2022';

// name: [input elements, documentation, bindings ('11', '12')]
const RETURNS_OPS = {
  FindReturns: [['criteria'], 'Your return authorisations. criteria: status, raNumber or createdOn, each with op="eq" (default) or op="in".', ['11', '12']],
  ValidateReturnLabel: [['raNumber', 'labelCode'], 'Queue a printed return label for validation. The answer is always queued; a label that fails validation is dropped.', ['11', '12']],
  ReprintLabel: [['raNumber', 'authCode'], 'Reprint a label with the 10-character authorisation code of a master label (Key Accounts master label RA-KAD-0001).', ['11', '12']],
  CheckListingSku: [['listing'], 'Consignment returns (seller integrations): is a SKU still listed? listing: the listing fields to match, for example <sku>.', ['11', '12']],
  ReleaseConsignment: [['sku', 'releaseCode'], 'Consignment returns: release consignment stock (listing status consignment) with the listing\'s 10-character release code (release_code).', ['11', '12']],
  ApproveRefund: [['raNumber', 'approvalCode'], 'Approve the refund of a return with its 8-character approval code.', ['11', '12']],
  ListLabelQueues: [['pattern'], 'Return label queues: pattern selects your queue, for example SWIFT:*.', ['11', '12']],
  PeekLabel: [['queue', 'position', 'checksum'], 'Check a queued label against the 8-character reprint checksum printed on it.', ['11', '12']],
  SetNotificationRule: [['rule'], 'Notify me when a return matches: rule has a name and a match (return fields). Shown in the partner portal (/partners/portal).', ['12']],
};
const OPS_OPS = {
  IssueOpsTicket: [['username', 'pin'], 'Operations staff: a returns console ticket for an operations account and its six-digit PIN.', ['11', '12']],
  RunReturnsAnalytics: [['ticket', 'stages'], 'Operations staff: run a returns analytics pipeline. The stages are described in the returns console (/ops/returns).', ['11', '12']],
};
const SYNC_OPS = {
  PullListings: [['criteria'], 'Your Seller Hub listings for your ERP: criteria status or sku.', ['11', '12']],
};

const SOAP11 = 'http://schemas.xmlsoap.org/wsdl/soap/';
const SOAP12 = 'http://schemas.xmlsoap.org/wsdl/soap12/';

function document({ name, ns, address, ops, extraTypes = '', imports = '', doc }) {
  const elements = Object.entries(ops).map(([op, [inputs]]) => `      <xs:element name="${op}"><xs:complexType><xs:sequence>\n${
    inputs.map((i) => `        <xs:element name="${i}" type="xs:anyType"/>`).join('\n')}\n      </xs:sequence></xs:complexType></xs:element>\n`
    + `      <xs:element name="${op}Response" type="xs:anyType"/>`).join('\n');
  const messages = Object.keys(ops).map((op) => `  <wsdl:message name="${op}Request"><wsdl:part name="body" element="tns:${op}"/></wsdl:message>\n`
    + `  <wsdl:message name="${op}Response"><wsdl:part name="body" element="tns:${op}Response"/></wsdl:message>`).join('\n');
  const port = Object.entries(ops).map(([op, [, text]]) => `    <wsdl:operation name="${op}">\n      <wsdl:documentation>${escape(text)}</wsdl:documentation>\n`
    + `      <wsdl:input message="tns:${op}Request"/>\n      <wsdl:output message="tns:${op}Response"/>\n    </wsdl:operation>`).join('\n');
  const binding = (ver) => {
    const pre = ver === '11' ? 'soap' : 'soap12';
    const opsXml = Object.entries(ops).filter(([, [, , b]]) => b.includes(ver)).map(([op]) => `    <wsdl:operation name="${op}">\n`
      + `      <${pre}:operation soapAction="${ns}#${op}"/>\n      <wsdl:input><${pre}:body use="literal"/></wsdl:input>\n`
      + `      <wsdl:output><${pre}:body use="literal"/></wsdl:output>\n    </wsdl:operation>`).join('\n');
    return `  <wsdl:binding name="${name}Soap${ver}" type="tns:${name}PortType">\n    <${pre}:binding transport="http://schemas.xmlsoap.org/soap/http"/>\n${opsXml}\n  </wsdl:binding>`;
  };
  return `<?xml version="1.0" encoding="UTF-8"?>
<wsdl:definitions name="${name}" targetNamespace="${ns}" xmlns:tns="${ns}" xmlns:wsdl="http://schemas.xmlsoap.org/wsdl/"
    xmlns:soap="${SOAP11}" xmlns:soap12="${SOAP12}" xmlns:xs="http://www.w3.org/2001/XMLSchema">
  <wsdl:documentation>${escape(doc)}</wsdl:documentation>
${imports}  <wsdl:types>
    <xs:schema targetNamespace="${ns}" elementFormDefault="qualified">
${elements}
${extraTypes}    </xs:schema>
  </wsdl:types>
${messages}
  <wsdl:portType name="${name}PortType">
${port}
  </wsdl:portType>
${binding('11')}
${binding('12')}
  <wsdl:service name="${name}">
    <wsdl:port name="${name}Soap11" binding="tns:${name}Soap11"><soap:address location="${escape(address)}"/></wsdl:port>
    <wsdl:port name="${name}Soap12" binding="tns:${name}Soap12"><soap12:address location="${escape(address)}"/></wsdl:port>
  </wsdl:service>
</wsdl:definitions>
`;
}

// The returns console's session header: issued to NexaMart2 operations staff (nm2-ops) by the returns console, and
// accepted in the Header instead of a UsernameToken.
const CONSOLE_SESSION = `      <xs:element name="ConsoleSession">
        <xs:annotation><xs:documentation>Returns console session of NexaMart2 operations staff (user nm2-ops): the console
          sends it in the Header instead of a wsse:Security UsernameToken.</xs:documentation></xs:annotation>
        <xs:complexType><xs:sequence>
          <xs:element name="user" type="xs:string"/>
          <xs:element name="token"><xs:simpleType><xs:restriction base="xs:string"><xs:pattern value="cs_[0-9a-f]{32}"/></xs:restriction></xs:simpleType></xs:element>
        </xs:sequence></xs:complexType>
      </xs:element>
`;

function returnsWsdl(address) {
  return document({
    name: 'ReturnsService', ns: RETURNS_NS, address, ops: RETURNS_OPS, extraTypes: CONSOLE_SESSION,
    imports: `  <wsdl:import namespace="${RETURNS_NS}:ops" location="${escape(address)}?wsdl=ops"/>\n`,
    doc: 'NexaMart2 partner returns service: return authorisations, labels, refunds and consignment returns. '
      + 'Authenticate with a WS-Security UsernameToken (PasswordText) in the Header.',
  });
}

function opsWsdl(address) {
  return document({ name: 'ReturnsOperations', ns: `${RETURNS_NS}:ops`, address, ops: OPS_OPS,
    doc: 'Returns service operations for NexaMart2 operations staff. Same address and authentication as ReturnsService.' });
}

function syncWsdl(address) {
  return document({ name: 'SellerSyncService', ns: SYNC_NS, address, ops: SYNC_OPS,
    doc: 'NexaMart2 Seller Hub sync for seller ERP integrations. Authenticate with your ERP integration account (WS-Security UsernameToken).' });
}

module.exports = { returnsWsdl, opsWsdl, syncWsdl, RETURNS_NS, SYNC_NS, RETURNS_OPS, OPS_OPS, SYNC_OPS };
