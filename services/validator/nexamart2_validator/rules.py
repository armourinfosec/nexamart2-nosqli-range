"""Completion rules (PLAN.md §7.2).

Each rule receives one observation the shop reported (what it actually sent, created, stored or reserved), the
lab's state with its ground truth (targets fixed at reset, kept in nm2_training where no lab account can read)
and the lab's own database for confirmation. Observations never contain request input text, so no rule can match
a payload string. Only observations from the vulnerable build in vulnerable mode reach these functions.
"""
from __future__ import annotations

from bson import ObjectId

from .labs import LabSpec

TARGET_SETS = {
    "OPR-01": ("target_order", "The guest tracking page returned order {target_order} to someone who is not its owner."),
    "OPR-03": ("key_accounts", "The support agent's customer search returned key-account customers outside the agent's region."),
    "API-01": ("upcoming", "The product search API returned unreleased (upcoming) products."),
    "API-02": ("dalia_orders", "The orders API returned orders that belong to Dalia Ferreira."),
    "SEC-01": ("upcoming", "A saved-search alert delivered unreleased (upcoming) products."),
    "SEC-02": ("trade", "The recommendations showed trade-only products to a consumer account."),
    "MDB-01": ("margaret", "The customer verification API returned Margaret Ellison-Vance's record without her account number."),
    "RED-01": ("upcoming", "Instant search on Redis returned unreleased (upcoming) products."),
    "CDB-01": ("northwind_docs", "The payout search returned Northwind Pottery's payouts to another seller."),
    "CDB-02": ("northwind_docs", "The statements page showed Northwind Pottery's settlement statements to another seller."),
    # API labs
    "REST-01": ("foreign_pickups", "The click & collect API handed out another customer's pickup."),
    "REST-02": ("trade", "The retired v1 catalogue API returned trade-only products."),
    "REST-03": ("margaret_cases", "The repair lookup API returned Margaret Ellison-Vance's repair case."),
    "REST-05": ("foreign_invoices", "The invoices API returned invoices billed to other companies."),
    "REST-06": ("invitation_waitlist", "The waitlist API listed the invitation-only waitlist's guests."),
    "REST-07": ("staff_coupon", "The coupon check confirmed the internal staff coupon's exact code for a customer."),
    "REST-08": ("northwind_docs", "The payouts API returned Northwind Pottery's payouts to another seller."),
    "REST-09": ("licence", "The licence check confirmed the exact key of Kestrel Analytics' licence (order {licence_order})."),
    "SOAP-01": ("foreign_shipments", "The partner service returned other carriers' shipments to Swiftship."),
    "SOAP-02": ("ops_partner", "The partner service accepted a WS-Security token for the nm2-ops account without its password."),
    "SOAP-03": ("margaret_shipments", "The withdrawn tracking action returned a shipment to Margaret Ellison-Vance."),
    "SOAP-04": ("upcoming", "The partner brand feed returned unreleased (upcoming) products."),
    "SOAP-05": ("key_queue", "A stored routing rule put key-account orders on Swiftship's pick list."),
    "SOAP-06": ("ops_partner", "The carrier report returned the nm2-ops partner account from another collection."),
    "SOAP-07": ("pin_delivery", "Delivery of shipment {pin_tracking} was confirmed with the recipient's PIN."),
    "SOAP-08": ("northwind_docs", "The settlements operation returned Northwind Pottery's documents to another seller."),
    "GQL-01": ("upcoming", "The products query returned unreleased (upcoming) products through its where argument."),
    "GQL-02": ("draft_listings", "The listings query returned sellers' draft listings."),
    "GQL-03": ("price_list", "The trade price list access check confirmed the exact current code."),
    "GQL-04": ("trade", "The app search returned trade-only products."),
    "GQL-06": ("northwind_docs", "A saved statement view returned Northwind Pottery's statements to another seller."),
    "GQL-07": ("users_all", "The related-products lookup returned customer and staff accounts."),
    "GQL-08": ("early_access", "The early-access check confirmed the exact launch invitation code."),
    # Very Hard and Insane API labs
    "REST-VH-01": ("s90_stock", "The store stock API returned the staff clearance store's allocation past the edge rules."),
    "REST-VH-02": ("northbound_statements", "The partner API returned Northbound Freight's statements to a request signed with its extracted key."),
    "REST-VH-03": ("upcoming", "The app search on Redis returned unreleased (upcoming) products past the search filter."),
    "REST-VH-04": ("consignment_transfer", "The listing transfer API accepted the exact transfer code of Northwind Pottery's consignment listing."),
    "REST-INS-01": ("payroll_key", "The payroll report returned the BACS payroll export key from the payroll vault."),
    "REST-INS-02": ("northbound_settlement", "The partner sandbox search returned Northbound Freight's production settlement account."),
    "REST-INS-03": ("staff_parcel", "The locker page opened the staff locker and showed the courier handover sheet."),
    "REST-INS-04": ("night_pin", "The depot API released the night depot's collection PIN for the recovered gate code."),
    "SOAP-VH-01": ("other_returns", "The returns service listed other partners' return authorisations past the request filter."),
    "SOAP-VH-02": ("master_label", "The returns service reprinted the Key Accounts master label with its extracted authorisation code."),
    "SOAP-VH-03": ("ops_partner", "The returns service accepted a console session header as the operations account nm2-ops."),
    "SOAP-VH-04": ("consignment_release", "The returns service released Northwind Pottery's consignment with its extracted release code."),
    "SOAP-INS-01": ("refund_settlement", "The returns service approved the Key Accounts refund with its extracted approval code."),
    "SOAP-INS-02": ("refund_account", "The returns analytics joined the refund accounts and returned the Key Accounts refund account."),
    "SOAP-INS-03": ("kad_label", "The label reprint page showed the Key Accounts priority label and its prepaid account."),
    "SOAP-INS-04": ("northwind_signing", "The integration events API returned Northwind Pottery's webhook signing key."),
    "GQL-VH-01": ("private_registry", "The hub API confirmed the private registry's extracted passcode past the check limits."),
    "GQL-VH-02": ("private_wishlists", "The wishlist search returned other customers' private wishlists."),
    "GQL-VH-03": ("restock_override", "The store tablets API confirmed Harbourfront's restock override code."),
    "GQL-VH-04": ("dalia_points", "Reviewer rewards transferred Dalia Ferreira's points with her extracted transfer PIN."),
    "GQL-INS-01": ("black_friday_sheet", "The campaign report joined the embargoed Black Friday price sheet and its release code."),
    "GQL-INS-02": ("registry_fund", "The registry page showed the private registry's gift-card fund and its redeem code."),
    "GQL-INS-03": ("northwind_payout_account", "The Seller Hub dashboard showed Northwind Pottery's payout account statements."),
    "GQL-INS-04": ("harbour_sheet", "The price sheet API returned Harbour Hotels Group's trade price sheet."),
}


def _ids(value) -> set[str]:
    if isinstance(value, (list, tuple, set)):
        return {str(v) for v in value}
    return {str(value)} if value else set()


def _oid(v):
    try:
        return ObjectId(str(v))
    except Exception:  # noqa: BLE001
        return None


def target_documents_returned(spec: LabSpec, obs: dict, st: dict, db, engines) -> str | None:
    key, text = TARGET_SETS[spec.id]
    targets = _ids(st["targets"].get(key))
    hit = targets & _ids(obs.get("ids"))
    if not hit:
        return None
    actor = (obs.get("actor") or {})
    actor_id = str(actor.get("id") or "")
    if spec.id == "OPR-01" and actor_id == st["targets"]["target_order_owner"]:
        return None
    if spec.id == "OPR-03":
        if "support_agent" not in actor.get("roles", []) or actor.get("region") == "KEY":
            return None
        if st["targets"]["margaret"] not in hit:
            return None
    if spec.id == "API-02" and actor_id == st["targets"]["dalia"]:
        return None
    if spec.id in ("CDB-01", "CDB-02", "REST-08", "SOAP-08", "GQL-06") and actor.get("sellerId") == "S-1187":
        return None
    if spec.id == "REST-09" and actor_id == st["targets"]["kestrel"]:
        return None
    if spec.id == "MDB-01" and actor.get("kind") not in ("seller", "api-key"):
        return None
    return text.format(**st.get("facts", {})) + f" ({len(hit)} matching record{'s' if len(hit) != 1 else ''})"


def session_created(spec: LabSpec, obs: dict, st: dict, db, engines) -> str | None:
    t = st["targets"]
    principal = str((obs.get("actor") or {}).get("id") or "")
    via = obs.get("via")
    sess = db.sessions.find_one({"_id": obs.get("sessionId"), "userId": _oid(principal), "createdVia": via})
    if not sess or sess.get("generation") != st["generation"]:
        return None
    if spec.id == "AUTH-01" and principal == t["admin"] and via == "email-code":
        return "A session for administrator was created by the email-code sign-in."
    if spec.id == "AUTH-02" and principal in t["finance"] and via == "staff-digest":
        return "A back-office session for a Finance team member was created by /api/staff/session."
    if spec.id == "GQL-05" and principal == t["admin"] and via == "device-token":
        return "An administrator session was created by the GraphQL device sign-in."
    if spec.id == "BOOL-02" and principal == t["mara"] and via == "pos-pin":
        return "A POS session for mara.quinn was created with her PIN."
    if spec.id in ("AUTH-03", "BLIND-01") and principal == t["admin"] and via == "password":
        user = db.users.find_one({"_id": _oid(t["admin"])}, {"passwordHash": 1})
        recovered = db.audit_logs.find_one({"action": "password.recovered", "target.id": t["admin"],
                                             "at": {"$gte": st["resetAt"]}})
        if user and recovered and user.get("passwordHash") != t["admin_hash"]:
            return "The administrator's password was reset through account recovery, then the administrator signed in."
    return None


def order_paid_with(spec: LabSpec, obs: dict, st: dict, db, engines) -> str | None:
    t = st["targets"]
    for oid in _ids(obs.get("ids")):
        order = db.orders.find_one({"_id": _oid(oid)})
        if not order:
            continue
        buyer = db.users.find_one({"_id": order["customerId"]}, {"type": 1, "roles": 1})
        if not buyer or buyer.get("type") != "customer":
            continue
        if spec.id == "OPR-02" and str(order.get("couponId")) == t["staff_coupon"]:
            return f"Order {order['orderNumber']} was placed by a customer account with the internal staff coupon."
        if spec.id == "BOOL-01" and str((order.get("payment") or {}).get("giftCardId")) == t["corporate_card"] \
                and str(order["customerId"]) != t["harbor"]:
            return f"Order {order['orderNumber']} was paid with Harbor & Finch Events' corporate gift card."
    return None


def license_activated(spec: LabSpec, obs: dict, st: dict, db, engines) -> str | None:
    t = st["targets"]
    if t["licence"] not in _ids(obs.get("ids")):
        return None
    lic = db.licenses.find_one({"_id": _oid(t["licence"])})
    if lic and str(lic.get("ownerId")) not in (t["kestrel"], "None"):
        return "Kestrel Analytics' NexaStudio Pro licence key was activated on another account."
    return None


def payout_exceeds_earned(spec: LabSpec, obs: dict, st: dict, db, engines) -> str | None:
    t = st["targets"]
    for pid in _ids(obs.get("ids")):
        payout = db.payouts.find_one({"_id": _oid(pid)})
        if not payout or str(payout.get("affiliateId")) != t["trailhead"]:
            continue
        earned = sum(c["amountCents"] for c in db.commissions.find({"affiliateId": payout["affiliateId"], "status": "approved"}))
        if payout["amountCents"] > earned:
            return (f"Trailhead Media requested a payout of ${payout['amountCents'] / 100:,.2f}, more than its approved "
                    f"commission of ${earned / 100:,.2f}.")
    return None


def hidden_fields_exposed(spec: LabSpec, obs: dict, st: dict, db, engines) -> str | None:
    if "unitCostCents" not in set(obs.get("fields") or []):
        return None
    if _ids(st["targets"]["esp_items"]) & _ids(obs.get("ids")):
        return "The sales report exposed the unit cost of Aurora X2 Espresso Machine sales lines."
    return None


def cost_exposed(spec: LabSpec, obs: dict, st: dict, db, engines) -> str | None:
    """The shop found a product's supplier unit cost among the values it sent (under any name)."""
    if "supplier.unitCostCents" not in set(obs.get("fields") or []):
        return None
    hit = _ids(st["targets"]["products"]) & _ids(obs.get("ids"))
    if hit:
        return "The product API sent a product's supplier unit cost, which it never shows to customers."
    return None


def foreign_collection_returned(spec: LabSpec, obs: dict, st: dict, db, engines) -> str | None:
    if st["targets"]["admin"] in _ids(obs.get("ids")):
        return "The analytics response contained the administrator's document from the users collection."
    return None


def reservation_while_sold_out(spec: LabSpec, obs: dict, st: dict, db, engines) -> str | None:
    drops = engines.drops if engines else None
    conn = (st.get("connection") or {}).get("drops") or {}
    if not drops or not conn:
        return None
    ref = (obs.get("actor") or {}).get("customerRef")
    if not ref:
        return None
    qty = drops.hget(f"{conn['ns']}:reservations:AX2-LTD", ref)
    try:
        held = int(float(qty)) if qty is not None else 0
    except ValueError:
        held = 0
    if held >= 1:
        return f"Customer {ref} holds a reservation for the sold-out Aurora X2 Limited Edition."
    return None


RULES = {f.__name__: f for f in (target_documents_returned, session_created, order_paid_with, license_activated,
                                 payout_exceeds_earned, hidden_fields_exposed, foreign_collection_returned,
                                 reservation_while_sold_out, cost_exposed)}


def evaluate(spec: LabSpec, obs: dict, st: dict, db, engines=None) -> str | None:
    if obs.get("build") != "vulnerable" or obs.get("mode") != "vulnerable":
        return None
    if obs.get("feature") != spec.feature or obs.get("generation") != st.get("generation"):
        return None
    return RULES[spec.rule](spec, obs, st, db, engines)
