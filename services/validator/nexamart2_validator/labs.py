"""The lab registry: what the validator must know about each lab.

The learner-facing catalogue (story, hints, walkthrough) lives in labs/<LAB-ID>/lab-manifest.yaml and is read by
the academy. This registry holds only what code needs: the instance key, the engines a reset touches, the page the
launch opens, and which completion rule and shop feature apply. tests/e2e/test_manifests.py checks that both agree.
"""
from __future__ import annotations

from dataclasses import dataclass


@dataclass(frozen=True)
class LabSpec:
    id: str
    title: str
    engine: str          # mongodb | redis | couchdb (the engine the lab is about)
    start: str           # path the launch opens in the shop
    feature: str         # shop feature that reports the solving observation
    rule: str            # completion rule in rules.py

    @property
    def key(self) -> str:
        return self.id.replace("-", "").lower()

    @property
    def db(self) -> str:
        return f"nm2_lab_{self.key}"

    @property
    def couch_db(self) -> str | None:
        """CouchDB labs get their own Seller Hub database; the others read the live one."""
        return f"nm2_sellerhub_{self.key}" if self.engine == "couchdb" else None


LABS: dict[str, LabSpec] = {s.id: s for s in [
    LabSpec("OPR-01", "Track any order", "mongodb", "/orders/track", "orders.track", "target_documents_returned"),
    LabSpec("OPR-02", "The staff discount", "mongodb", "/cart", "checkout.order", "order_paid_with"),
    LabSpec("OPR-03", "Customers outside your region", "mongodb", "/admin/login", "admin.customers", "target_documents_returned"),
    LabSpec("AUTH-01", "Sign in with someone else's code", "mongodb", "/account/login", "session.created", "session_created"),
    LabSpec("AUTH-02", "The back office trusts a hash", "mongodb", "/admin/login", "session.created", "session_created"),
    LabSpec("AUTH-03", "Reset without the link", "mongodb", "/account/recover", "session.created", "session_created"),
    LabSpec("BOOL-01", "A corporate gift card, one character at a time", "mongodb", "/giftcards", "checkout.order", "order_paid_with"),
    LabSpec("BOOL-02", "Is this email taken?", "mongodb", "/account/register", "session.created", "session_created"),
    LabSpec("BLIND-01", "Valid link or not", "mongodb", "/account/recover", "session.created", "session_created"),
    LabSpec("BLIND-02", "Slow order search", "mongodb", "/account/orders", "licenses.activated", "license_activated"),
    LabSpec("API-01", "Upcoming products in the search API", "mongodb", "/search", "api.products.search", "target_documents_returned"),
    LabSpec("API-02", "Your orders, and everyone else's", "mongodb", "/account/orders", "api.orders", "target_documents_returned"),
    LabSpec("AGG-01", "Inflated commission statement", "mongodb", "/partners/commissions", "partners.payout", "payout_exceeds_earned"),
    LabSpec("AGG-02", "Group by anything", "mongodb", "/admin/login", "admin.reports.sales", "hidden_fields_exposed"),
    LabSpec("AGG-03", "One more stage", "mongodb", "/admin/login", "api.analytics", "foreign_collection_returned"),
    LabSpec("SEC-01", "Saved search alerts", "mongodb", "/account/saved-searches", "alerts.run", "target_documents_returned"),
    LabSpec("SEC-02", "Recommended for you", "mongodb", "/account/profile", "dashboard.recommendations", "target_documents_returned"),
    LabSpec("MDB-01", "Extended JSON past the sanitizer", "mongodb", "/seller/verify-buyer", "api.customers.search", "target_documents_returned"),
    LabSpec("RED-01", "Instant search on Redis", "redis", "/", "search.suggest", "target_documents_returned"),
    LabSpec("RED-02", "Midnight drop", "redis", "/drops/aurora-x2-launch", "drops.reserve", "reservation_while_sold_out"),
    LabSpec("CDB-01", "Everyone's payouts", "couchdb", "/seller/payouts", "seller.payouts.search", "target_documents_returned"),
    LabSpec("CDB-02", "Statements by period", "couchdb", "/seller/statements", "seller.statements", "target_documents_returned"),
    # API labs (templates/api-labs.md): REST on /api/v2 (and the retired /api/v1)
    LabSpec("REST-01", "Click & collect by code", "mongodb", "/developers", "api.v2.pickups", "target_documents_returned"),
    LabSpec("REST-02", "The v1 catalogue is still live", "mongodb", "/developers", "api.v1.products", "target_documents_returned"),
    LabSpec("REST-03", "Same endpoint, form body", "mongodb", "/developers", "api.v2.repairs", "target_documents_returned"),
    LabSpec("REST-04", "Choose your fields", "mongodb", "/developers", "api.v2.product", "cost_exposed"),
    LabSpec("REST-05", "Invoices by company name", "mongodb", "/developers", "api.v2.invoices", "target_documents_returned"),
    LabSpec("REST-06", "The waitlist path", "redis", "/developers", "api.v2.waitlists", "target_documents_returned"),
    LabSpec("REST-07", "One batch, many guesses", "mongodb", "/developers", "api.v2.coupons.validate", "target_documents_returned"),
    LabSpec("REST-08", "The cursor knows too much", "couchdb", "/developers", "api.v2.seller.payouts", "target_documents_returned"),
    LabSpec("REST-09", "Behind the public docs", "mongodb", "/developers", "api.v2.licences.verify", "target_documents_returned"),
    # SOAP: the partner fulfilment service, /soap/FulfilmentService (SOAP 1.1 and 1.2)
    LabSpec("SOAP-01", "Every partner's shipments", "mongodb", "/developers", "soap.shipments.find", "target_documents_returned"),
    LabSpec("SOAP-02", "The ops account's token", "mongodb", "/developers", "soap.auth", "target_documents_returned"),
    LabSpec("SOAP-03", "The old tracking action", "mongodb", "/developers", "soap.shipments.track", "target_documents_returned"),
    LabSpec("SOAP-04", "Brand feed past the filter", "redis", "/developers", "soap.brandfeed", "target_documents_returned"),
    LabSpec("SOAP-05", "A routing rule for later", "mongodb", "/developers", "soap.picklist", "target_documents_returned"),
    LabSpec("SOAP-06", "Report stages", "mongodb", "/developers", "soap.report", "target_documents_returned"),
    LabSpec("SOAP-07", "The delivery PIN", "mongodb", "/developers", "soap.delivery.confirm", "target_documents_returned"),
    LabSpec("SOAP-08", "Settlements over SOAP 1.2", "couchdb", "/developers", "soap.settlements", "target_documents_returned"),
    # GraphQL: the marketplace API, /graphql (introspection on) and /graphql/app (the mobile app, introspection off)
    LabSpec("GQL-01", "The hidden where argument", "mongodb", "/marketplace", "graphql.products", "target_documents_returned"),
    LabSpec("GQL-02", "Draft listings", "couchdb", "/marketplace", "graphql.listings", "target_documents_returned"),
    LabSpec("GQL-03", "Thirty guesses, one request", "mongodb", "/marketplace", "graphql.pricelist", "target_documents_returned"),
    LabSpec("GQL-04", "Did you mean priceRange?", "redis", "/marketplace", "graphql.app.search", "target_documents_returned"),
    LabSpec("GQL-05", "Signed in by device", "mongodb", "/marketplace", "session.created", "session_created"),
    LabSpec("GQL-06", "A saved view for later", "couchdb", "/marketplace", "graphql.statementviews", "target_documents_returned"),
    LabSpec("GQL-07", "Related products, unrelated data", "mongodb", "/marketplace", "graphql.product.related", "target_documents_returned"),
    LabSpec("GQL-08", "Early access, one batch", "redis", "/marketplace", "graphql.earlyaccess", "target_documents_returned"),
    # Very Hard and Insane API labs (templates/hard-labs.md, PLAN.md §13)
    LabSpec("REST-VH-01", "Stock behind the edge rules", "mongodb", "/developers", "api.v2.stores.stock", "target_documents_returned"),
    LabSpec("REST-VH-02", "One bit per key", "mongodb", "/developers", "api.v2.partner.statements", "target_documents_returned"),
    LabSpec("REST-VH-03", "Full-width search", "redis", "/developers", "api.v2.search", "target_documents_returned"),
    LabSpec("REST-VH-04", "Transfer code, one comparison at a time", "couchdb", "/developers", "api.v2.seller.listings.transfer", "target_documents_returned"),
    LabSpec("REST-INS-01", "From a device token to payroll", "mongodb", "/", "api.v2.staff.payroll.report", "target_documents_returned"),
    LabSpec("REST-INS-02", "Partner onboarding to production", "mongodb", "/", "api.v2.partners.sandbox.orders", "target_documents_returned"),
    LabSpec("REST-INS-03", "The staff locker", "redis", "/", "lockers.open", "target_documents_returned"),
    LabSpec("REST-INS-04", "The depot's gate code", "mongodb", "/", "api.v2.depots.collection", "target_documents_returned"),
    LabSpec("SOAP-VH-01", "Encoded criteria", "mongodb", "/developers", "soap.returns.find", "target_documents_returned"),
    LabSpec("SOAP-VH-02", "Fault or no fault", "mongodb", "/developers", "soap.returns.reprint", "target_documents_returned"),
    LabSpec("SOAP-VH-03", "The console session header", "mongodb", "/developers", "soap.returns.console", "target_documents_returned"),
    LabSpec("SOAP-VH-04", "Begins with", "couchdb", "/developers", "soap.returns.consignment.release", "target_documents_returned"),
    LabSpec("SOAP-INS-01", "A notification rule that answers", "mongodb", "/", "soap.returns.refund.approve", "target_documents_returned"),
    LabSpec("SOAP-INS-02", "The ops ticket", "mongodb", "/", "soap.returns.analytics", "target_documents_returned"),
    LabSpec("SOAP-INS-03", "Priority labels", "redis", "/", "returns.labels.reprint", "target_documents_returned"),
    LabSpec("SOAP-INS-04", "Seller sync", "couchdb", "/", "api.v2.seller.integrations.events", "target_documents_returned"),
    LabSpec("GQL-VH-01", "Fragments don't count", "mongodb", "/developers", "graphql.hub.registryaccess", "target_documents_returned"),
    LabSpec("GQL-VH-02", "Variables are different", "mongodb", "/developers", "graphql.hub.wishlists", "target_documents_returned"),
    LabSpec("GQL-VH-03", "Classes only", "redis", "/developers", "graphql.stores.restock", "target_documents_returned"),
    LabSpec("GQL-VH-04", "The nickname runs later", "mongodb", "/developers", "graphql.hub.transferpoints", "target_documents_returned"),
    LabSpec("GQL-INS-01", "The deprecated staff sign-in", "mongodb", "/", "graphql.hub.campaignreport", "target_documents_returned"),
    LabSpec("GQL-INS-02", "The private registry", "mongodb", "/", "registry.fund", "target_documents_returned"),
    LabSpec("GQL-INS-03", "A widget for every seller", "couchdb", "/", "seller.dashboard", "target_documents_returned"),
    LabSpec("GQL-INS-04", "The trade price sheet", "mongodb", "/", "api.v2.price-sheets", "target_documents_returned"),
]}

LAB_IDS = list(LABS)

# Addresses the learner owns: the academy's Mailbox shows mail sent to these only.
LEARNER_ADDRESSES = (
    "jordan.blake@example.net",
    "sam.ortiz@nexamart2.example",
    "lee.nakamura@nexamart2.example",
    "noor.haddad@nexamart2.example",
    "partners@trailhead-media.example",
    "seller@copperleaf.example",
)
