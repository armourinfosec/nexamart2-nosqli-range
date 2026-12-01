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
        return f"nm2_sellerhub_{self.key}" if self.id.startswith("CDB-") else None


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
