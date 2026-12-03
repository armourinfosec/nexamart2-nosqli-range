'use strict';
// WSDL 1.1 of the partner fulfilment service, served at /soap/FulfilmentService?wsdl. Two bindings on one address:
// SOAP 1.1 (text/xml + SOAPAction) and SOAP 1.2 (application/soap+xml; action=…). GetSettlements is on the SOAP 1.2
// binding only.
const { escape } = require('./xml');

const OPS = [
  ['FindShipments', 'Shipments your carrier holds, filtered by criteria.'],
  ['TrackShipment', 'One of your shipments by tracking number. Replaces TrackShipmentV1 of the 2019 partner kit, whose SOAPAction partners must stop sending.'],
  ['GetBrandFeed', 'Published catalogue products of one brand, for partners that list our products.'],
  ['SetRoutingRule', 'Save the rule that picks orders for your dock. Key-account orders are routed by the Key Accounts Desk.'],
  ['GetPickList', 'Orders waiting at the warehouse for your carrier, chosen by your saved routing rule.'],
  ['RunCarrierReport', 'Your shipments summarised by report stages (group, sort, limit), applied in order.'],
  ['ConfirmDelivery', "Driver app: confirm a delivery with the recipient's six-digit delivery PIN. The answer is the same whether or not the PIN matches; mismatches are followed up by the delivery desk."],
  ['GetSettlements', 'Fulfilled-by-NexaMart2 sellers: settlement statements. SOAP 1.2 binding only.'],
];

function wsdl(address) {
  const ns = 'urn:nexamart2:fulfilment:2019';
  const msgs = OPS.map(([op]) => `  <wsdl:message name="${op}Request"><wsdl:part name="parameters" element="tns:${op}"/></wsdl:message>
  <wsdl:message name="${op}Response"><wsdl:part name="parameters" element="tns:${op}Response"/></wsdl:message>`).join('\n');
  const portOps = OPS.map(([op, doc]) => `    <wsdl:operation name="${op}">
      <wsdl:documentation>${escape(doc)}</wsdl:documentation>
      <wsdl:input message="tns:${op}Request"/><wsdl:output message="tns:${op}Response"/>
    </wsdl:operation>`).join('\n');
  const binding = (version) => OPS.filter(([op]) => version === '12' || op !== 'GetSettlements').map(([op]) => `    <wsdl:operation name="${op}">
      <soap${version}:operation soapAction="${ns}#${op}" style="document"/>
      <wsdl:input><soap${version}:body use="literal"/></wsdl:input><wsdl:output><soap${version}:body use="literal"/></wsdl:output>
    </wsdl:operation>`).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>
<wsdl:definitions name="FulfilmentService" targetNamespace="${ns}"
    xmlns:wsdl="http://schemas.xmlsoap.org/wsdl/" xmlns:soap11="http://schemas.xmlsoap.org/wsdl/soap/"
    xmlns:soap12="http://schemas.xmlsoap.org/wsdl/soap12/" xmlns:xs="http://www.w3.org/2001/XMLSchema"
    xmlns:tns="${ns}">
  <wsdl:documentation>NexaMart2 partner fulfilment service. Every request carries a WS-Security UsernameToken
    (wsse:Username, wsse:Password of Type PasswordText) for your partner account in the SOAP Header.</wsdl:documentation>
  <wsdl:types>
    <xs:schema targetNamespace="${ns}" elementFormDefault="qualified">
      <xs:complexType name="CriteriaValue">
        <xs:annotation><xs:documentation>A value compared with op: eq (default), gte, lte, or in (comma-separated list).</xs:documentation></xs:annotation>
        <xs:simpleContent><xs:extension base="xs:string">
          <xs:attribute name="op" use="optional"><xs:simpleType><xs:restriction base="xs:string">
            <xs:enumeration value="eq"/><xs:enumeration value="gte"/><xs:enumeration value="lte"/><xs:enumeration value="in"/>
          </xs:restriction></xs:simpleType></xs:attribute>
        </xs:extension></xs:simpleContent>
      </xs:complexType>
      <xs:complexType name="ShipmentCriteria"><xs:sequence>
        <xs:element name="carrier" type="tns:CriteriaValue" minOccurs="0"><xs:annotation><xs:documentation>Your own carrier code (defaults to it).</xs:documentation></xs:annotation></xs:element>
        <xs:element name="status" type="tns:CriteriaValue" minOccurs="0"/>
        <xs:element name="shippedOn" type="tns:CriteriaValue" minOccurs="0"><xs:annotation><xs:documentation>YYYY-MM-DD</xs:documentation></xs:annotation></xs:element>
        <xs:element name="region" type="tns:CriteriaValue" minOccurs="0"/>
      </xs:sequence></xs:complexType>
      <xs:element name="FindShipments"><xs:complexType><xs:sequence><xs:element name="criteria" type="tns:ShipmentCriteria"/></xs:sequence></xs:complexType></xs:element>
      <xs:element name="TrackShipment"><xs:complexType><xs:sequence>
        <xs:element name="trackingNumber" type="xs:string"/>
      </xs:sequence></xs:complexType></xs:element>
      <xs:element name="GetBrandFeed"><xs:complexType><xs:sequence><xs:element name="brand" type="xs:string"/></xs:sequence></xs:complexType></xs:element>
      <xs:complexType name="RuleMatch"><xs:sequence>
        <xs:element name="region" type="xs:string" minOccurs="0"/><xs:element name="dock" type="xs:int" minOccurs="0"/>
      </xs:sequence></xs:complexType>
      <xs:complexType name="RoutingRule"><xs:sequence>
        <xs:element name="name" type="xs:string"/><xs:element name="match" type="tns:RuleMatch"/><xs:element name="dock" type="xs:int"/>
      </xs:sequence></xs:complexType>
      <xs:element name="SetRoutingRule"><xs:complexType><xs:sequence><xs:element name="rule" type="tns:RoutingRule"/></xs:sequence></xs:complexType></xs:element>
      <xs:element name="GetPickList"><xs:complexType><xs:sequence/></xs:complexType></xs:element>
      <xs:complexType name="ReportStage"><xs:sequence>
        <xs:element name="type"><xs:simpleType><xs:restriction base="xs:string">
          <xs:enumeration value="group"/><xs:enumeration value="sort"/><xs:enumeration value="limit"/>
        </xs:restriction></xs:simpleType></xs:element>
        <xs:element name="field" type="xs:string" minOccurs="0"><xs:annotation><xs:documentation>group, sort: status, region or shippedOn</xs:documentation></xs:annotation></xs:element>
        <xs:element name="order" type="xs:string" minOccurs="0"/><xs:element name="value" type="xs:string" minOccurs="0"/>
      </xs:sequence></xs:complexType>
      <xs:complexType name="ArrayOfReportStage"><xs:sequence><xs:element name="stage" type="tns:ReportStage" maxOccurs="10"/></xs:sequence></xs:complexType>
      <xs:element name="RunCarrierReport"><xs:complexType><xs:sequence><xs:element name="stages" type="tns:ArrayOfReportStage"/></xs:sequence></xs:complexType></xs:element>
      <xs:element name="ConfirmDelivery"><xs:complexType><xs:sequence>
        <xs:element name="trackingNumber" type="xs:string"/><xs:element name="pin" type="xs:string"/>
      </xs:sequence></xs:complexType></xs:element>
      <xs:complexType name="SettlementCriteria"><xs:sequence>
        <xs:element name="sellerId" type="tns:CriteriaValue" minOccurs="0" nillable="true"><xs:annotation><xs:documentation>Your seller id (defaults to it).</xs:documentation></xs:annotation></xs:element>
        <xs:element name="period" type="tns:CriteriaValue" minOccurs="0"><xs:annotation><xs:documentation>YYYY-MM</xs:documentation></xs:annotation></xs:element>
      </xs:sequence></xs:complexType>
      <xs:element name="GetSettlements"><xs:complexType><xs:sequence><xs:element name="criteria" type="tns:SettlementCriteria"/></xs:sequence></xs:complexType></xs:element>
${OPS.map(([op]) => `      <xs:element name="${op}Response"><xs:complexType><xs:sequence><xs:any minOccurs="0" maxOccurs="unbounded" processContents="lax"/></xs:sequence></xs:complexType></xs:element>`).join('\n')}
    </xs:schema>
  </wsdl:types>
${msgs}
  <wsdl:portType name="FulfilmentPort">
${portOps}
  </wsdl:portType>
  <wsdl:binding name="FulfilmentSoap11" type="tns:FulfilmentPort">
    <soap11:binding transport="http://schemas.xmlsoap.org/soap/http" style="document"/>
${binding('11')}
  </wsdl:binding>
  <wsdl:binding name="FulfilmentSoap12" type="tns:FulfilmentPort">
    <soap12:binding transport="http://schemas.xmlsoap.org/soap/http" style="document"/>
${binding('12')}
  </wsdl:binding>
  <wsdl:service name="FulfilmentService">
    <wsdl:port name="FulfilmentSoap11" binding="tns:FulfilmentSoap11"><soap11:address location="${escape(address)}"/></wsdl:port>
    <wsdl:port name="FulfilmentSoap12" binding="tns:FulfilmentSoap12"><soap12:address location="${escape(address)}"/></wsdl:port>
  </wsdl:service>
</wsdl:definitions>
`;
}

module.exports = { wsdl, OPS };
