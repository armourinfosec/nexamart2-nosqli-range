"""Routes of the NexaMart2 Security Academy. Every piece of lab state comes from the validator's API."""
from __future__ import annotations

import re
import threading
from datetime import datetime, timezone
from urllib.parse import urlsplit

from flask import (Blueprint, abort, current_app, flash, jsonify, redirect, render_template, request,
                   url_for)
from markupsafe import Markup, escape

from . import EXTENSION, csrf_token, mdrender
from .catalog import CATEGORIES, DIFFICULTIES, ENGINES
from .clients import MODES, ServiceError
from .codeview import render_region

bp = Blueprint("academy", __name__)

STATUS_LABELS = {"not_started": "Not started", "in_progress": "In progress", "solved": "Solved"}
MODE_LABELS = {"vulnerable": "vulnerable build", "secure": "patched build"}
LIVE = "LIVE"

# The engines the validator reports, in display order: (key, label, what it holds).
ENGINE_ROWS = (
    ("mongodb", "MongoDB", "Orders, accounts, catalogue, coupons, reports (most labs)"),
    ("redis-search", "Redis (search)", "Catalogue search index (RED-01, SOAP-04, GQL-04, REST-VH-03)"),
    ("redis-drops", "Redis (drops)", "Limited-drop stock, reservations and other keyed records (RED-02, REST-06, GQL-08, "
                                     "REST-INS-03, SOAP-INS-03, GQL-VH-03)"),
    ("couchdb", "CouchDB", "Seller Hub payouts, statements and listings (CDB-01, CDB-02 and the CouchDB API labs)"),
)

ACCOUNTS = (
    {"username": "jordan.blake@example.net", "password": "Jordan-Shops-2026", "kind": "Customer",
     "login": "/account/login", "role": "Customer of the store", "labs": "Most storefront labs and the customer API labs"},
    {"username": "sam.ortiz", "password": "Support-Desk-2026", "kind": "Back office",
     "login": "/admin/login", "role": "Support agent, EU", "labs": "AUTH-02, OPR-03"},
    {"username": "lee.nakamura", "password": "Flagship-Store-2026", "kind": "Back office",
     "login": "/admin/login", "role": "Store manager, S-01", "labs": "AGG-02"},
    {"username": "noor.haddad", "password": "Insights-2026", "kind": "Back office",
     "login": "/admin/login", "role": "Analyst", "labs": "AGG-03"},
    {"username": "partners@trailhead-media.example", "password": "Trailhead-2026", "kind": "Affiliate",
     "login": "/account/login", "role": "Affiliate partner", "labs": "AGG-01"},
    {"username": "seller@copperleaf.example", "password": "Copperleaf-2026", "kind": "Seller Hub",
     "login": "/account/login", "role": "Seller S-1043 (Copperleaf Home)",
     "labs": "MDB-01, CDB-01, CDB-02, REST-08, GQL-06, REST-VH-04, SOAP-INS-04, GQL-INS-03"},
    {"username": "swiftship", "password": "Swiftship-2026", "kind": "SOAP partner",
     "login": "/partners/portal", "role": "Carrier partner Swiftship Couriers (WS-Security UsernameToken)",
     "labs": "SOAP-01 to SOAP-07, SOAP-VH-01 to SOAP-VH-03, SOAP-INS-01 to SOAP-INS-03"},
    {"username": "copperleaf-erp", "password": "Copperleaf-ERP-2026", "kind": "SOAP partner",
     "login": "/developers", "role": "Copperleaf Home's ERP sync account (WS-Security UsernameToken)",
     "labs": "SOAP-08, SOAP-VH-04, SOAP-INS-04"},
)

SERVER_SIDE_JS_LABS = ("BOOL-02", "BLIND-02", "SEC-01", "SOAP-VH-02", "GQL-VH-04")


# ---------------------------------------------------------------------------- helpers
def _academy():
    return current_app.extensions[EXTENSION]


def _client():
    return _academy().client


def _settings():
    return _academy().settings


def _catalog():
    return _academy().catalog


def _call(fn, default):
    """(result, None) or (default, "error text"): a validator problem never breaks a page."""
    try:
        result = fn()
    except ServiceError as exc:
        return default, str(exc)
    return (result if isinstance(result, dict) else default), None


def _lab_or_404(lab_id: str):
    lab = _catalog().get(lab_id)
    if lab is None:
        abort(404)
    return lab


def progress_status(state: dict | None, progress: dict | None) -> str:
    state, progress = state or {}, progress or {}
    if state.get("solved") or progress.get("solved"):
        return "solved"
    if progress.get("started") or progress.get("hintsRevealed") or progress.get("solutionViewed"):
        return "in_progress"
    return "not_started"


def _running(env: dict | None) -> dict:
    running = (env or {}).get("running")
    if isinstance(running, dict) and running.get("lab"):
        return {"lab": str(running["lab"]), "mode": running.get("mode") if running.get("mode") in MODES else "vulnerable"}
    return {}


def _states(labs_payload: dict) -> dict[str, dict]:
    return {str(s["id"]): s for s in labs_payload.get("labs", []) or [] if isinstance(s, dict) and "id" in s}


def _progress_map(payload: dict) -> dict[str, dict]:
    progress = payload.get("progress") or {}
    return {k: v for k, v in progress.items() if isinstance(v, dict)} if isinstance(progress, dict) else {}


def first_sentence(text: str) -> str:
    text = " ".join(str(text or "").split())
    match = re.search(r"^(.+?[.!?])(\s|$)", text)
    return match.group(1) if match else text


def fmt_when(value) -> str:
    if not value:
        return "—"
    try:
        dt = datetime.fromisoformat(str(value).replace("Z", "+00:00"))
    except ValueError:
        return str(value)
    if dt.tzinfo is not None:
        dt = dt.astimezone(timezone.utc)
    return dt.strftime("%Y-%m-%d %H:%M UTC")


_MAIL_LINK = re.compile(r"(?<![\w/.:-])(/account/[A-Za-z0-9._~%/?#=&+:@!$,;*-]*)")


def mail_body_html(body: str, shop_url: str) -> Markup:
    """Escape a mail body; relative /account/… links become links to the shop (attribute-escaped)."""
    out: list[str] = []
    pos = 0
    text = str(body or "")
    for match in _MAIL_LINK.finditer(text):
        path = match.group(1)
        trimmed = path.rstrip(".,;:!?)*")
        end = match.start(1) + len(trimmed)
        out.append(str(escape(text[pos:match.start(1)])))
        href = escape(shop_url + trimmed)
        out.append(f'<a href="{href}" target="_blank" rel="noopener noreferrer">{escape(trimmed)}</a>')
        pos = end
    out.append(str(escape(text[pos:])))
    return Markup("".join(out))


@bp.app_template_filter("inline")
def _inline(text) -> Markup:
    """One line of manifest text: everything escaped, `code` spans rendered."""
    escaped = str(escape(text if text is not None else ""))
    return Markup(re.sub(r"`([^`]+)`", r"<code>\1</code>", escaped))


# Lab manifests write NexaMart2's default address; show the address the range is actually published on.
DEFAULT_SHOP_URL = "http://127.0.0.1:8680"


@bp.app_template_filter("on_shop")
def _on_shop(text):
    return text.replace(DEFAULT_SHOP_URL, _settings().shop_public_url) if isinstance(text, str) else text


@bp.app_template_filter("when")
def _when(value) -> str:
    return fmt_when(value)


@bp.app_template_filter("md")
def _md(text) -> Markup:
    return Markup(mdrender.render(text or ""))


# ---------------------------------------------------------------------------- page shell
def _pills() -> list[dict]:
    env, error = _academy().env.get()
    running = _running(env)
    # Short pill texts keep the top bar on one row at 1280 px; the title carries the full sentence.
    if error:
        shop = {"state": "bad", "text": "Status unavailable", "title": f"NexaMart2 status unavailable: {error}"}
    elif running:
        shop = {"state": "ok", "text": f"{running['lab']} · {MODE_LABELS[running['mode']].split()[0]}",
                "title": f"NexaMart2 is serving {running['lab']} ({MODE_LABELS[running['mode']]})"}
    else:
        shop = {"state": "ok", "text": "Live store", "title": "No lab is running: NexaMart2 serves its live store"}
    engines = (env or {}).get("engines") or {}
    healthy = bool(engines) and all(isinstance(e, dict) and e.get("ok") for e in engines.values())
    detail = ", ".join(f"{key} {(e or {}).get('version') or ('ok' if (e or {}).get('ok') else 'down')}"
                       for key, e in engines.items()) if engines else (error or "No answer from the validator")
    return [shop, {"state": "ok" if healthy else "bad", "text": "MongoDB · Redis · CouchDB", "title": f"Engines: {detail}"}]


@bp.app_context_processor
def _shell():
    return {"pills": _pills(), "settings": _settings(), "csrf_token": csrf_token(),
            "status_labels": STATUS_LABELS}


# ---------------------------------------------------------------------------- Labs page
@bp.get("/")
def catalog():
    client = _client()
    labs_payload, error = _call(client.labs, {})
    progress_payload, progress_error = _call(client.progress, {})
    states = _states(labs_payload)
    progress = _progress_map(progress_payload)
    running = _running(labs_payload) or _running(_academy().env.get()[0])

    category = request.args.get("category", "")
    category = category if category in CATEGORIES else ""
    difficulty = request.args.get("difficulty", "")
    difficulty = difficulty if difficulty in DIFFICULTIES else ""
    status_filter = request.args.get("status", "")
    status_filter = status_filter if status_filter in STATUS_LABELS else ""
    engine = request.args.get("engine", "")
    engine = engine if engine in ENGINES else ""
    query = request.args.get("q", "").strip()[:100]

    labs = _catalog().labs
    cards = []
    for lab in labs:
        state = states.get(lab.id)
        status = progress_status(state, progress.get(lab.id))
        search = lab.search_text()
        visible = ((not category or lab.category == category) and (not difficulty or lab.difficulty == difficulty)
                   and (not status_filter or status == status_filter) and (not engine or lab.engine == engine)
                   and (not query or query.lower() in search))
        cards.append({"lab": lab, "status": status, "summary": first_sentence(lab.summary), "search": search,
                      "preparing": bool(states) and (state or {}).get("status") != "ready",
                      "running": running.get("lab") == lab.id, "visible": visible})

    def tally(members):
        ids = {lab.id for lab in members}
        return {"total": len(ids), "solved": sum(1 for c in cards if c["lab"].id in ids and c["status"] == "solved")}

    category_stats = [(key, label, tally([lab for lab in labs if lab.category == key])) for key, label in CATEGORIES.items()]
    difficulty_stats = [(d, tally([lab for lab in labs if lab.difficulty == d])) for d in DIFFICULTIES]
    solved = sum(1 for c in cards if c["status"] == "solved")
    in_progress = sum(1 for c in cards if c["status"] == "in_progress")
    percent = round(100 * solved / len(cards)) if cards else 0
    return render_template(
        "catalog.html", cards=cards, category_stats=category_stats, difficulty_stats=difficulty_stats,
        difficulties=DIFFICULTIES, engines=ENGINES, active_category=category, active_difficulty=difficulty,
        active_status=status_filter, active_engine=engine, query=query, total=len(cards), solved=solved,
        in_progress=in_progress, percent=percent, error=error or progress_error,
        shown=sum(1 for c in cards if c["visible"]))


# ---------------------------------------------------------------------------- lab page
def state_line(detail: dict | None, error: str | None, running: dict, lab_id: str) -> str:
    if error:
        return f"Lab state unavailable: {error}."
    detail = detail or {}
    if detail.get("status") == "error":
        return "This lab's instance could not be prepared. Reset it to try again."
    if detail.get("status") != "ready":
        return "Preparing a fresh instance of this lab…"
    if running.get("lab") == lab_id:
        return f"Running against the {MODE_LABELS[running['mode']]}."
    return "Not running. Launch it to open NexaMart2 on this lab's own data."


def check_result(detail: dict | None, error: str | None, running: dict, lab_id: str) -> dict:
    if error:
        return {"kind": "err", "title": "Lab status unavailable", "text": error}
    detail = detail or {}
    if detail.get("status") == "error":
        return {"kind": "err", "title": "Lab error",
                "text": str(detail.get("error") or "The lab instance could not be prepared.") + " Reset the lab to try again."}
    evidence = [e for e in detail.get("evidence") or [] if isinstance(e, dict)]
    if detail.get("solved"):
        latest = evidence[-1] if evidence else {}
        return {"kind": "ok", "title": "Lab solved",
                "text": str(latest.get("text") or "NexaMart2 did what the objective asks.")}
    if detail.get("status") != "ready":
        return {"kind": "info", "title": "Preparing", "text": "A fresh instance of this lab is being prepared."}
    if running.get("lab") == lab_id and running.get("mode") == "secure":
        return {"kind": "info", "title": "Patched build running",
                "text": "Completion is only recorded against the vulnerable build. Replay your request: it should "
                        "fail while the feature keeps working."}
    if running.get("lab") == lab_id:
        return {"kind": "info", "title": "Waiting", "text": "No completion evidence yet. Make NexaMart2 do what the "
                                                             "objective asks; this panel updates by itself."}
    return {"kind": "info", "title": "Waiting", "text": "Launch the lab, then make NexaMart2 do what the objective asks."}


def evidence_log(detail: dict | None) -> list[str]:
    evidence = [e for e in (detail or {}).get("evidence") or [] if isinstance(e, dict)]
    return [f"{fmt_when(e.get('at'))}  {e.get('text') or ''}" for e in evidence[-4:]]


def _lab_status(lab_id: str):
    detail, error = _call(lambda: _client().lab(lab_id), None)
    env, _ = _academy().env.get()
    return detail, error, _running(env)


@bp.get("/labs/<lab_id>")
def lab_detail(lab_id: str):
    lab = _lab_or_404(lab_id)
    detail, error, running = _lab_status(lab.id)
    filled = lab.with_facts((detail or {}).get("facts") or {})
    progress = (detail or {}).get("progress") or {}
    activity_payload, _ = _call(lambda: _client().activity(lab.id), {})
    activity = [a for a in activity_payload.get("activity") or [] if isinstance(a, dict)][:20]
    revealed = max(0, min(int(progress.get("hintsRevealed") or 0), len(lab.hints)))
    code_dir = _settings().code_dir
    code = {kind: render_region(code_dir, lab.code[kind], lab.code["region"], kind) for kind in MODES}
    prev_lab, next_lab = _catalog().neighbours(lab)
    status = progress_status(detail, progress)
    solved_at = (detail or {}).get("solvedAt") or progress.get("firstSolvedAt") or progress.get("lastSolvedAt")
    return render_template(
        "lab.html", lab=filled, status=status, solved_at=solved_at if status == "solved" else None,
        preparing=detail is not None and detail.get("status") != "ready", running=running.get("lab") == lab.id,
        state_line=state_line(detail, error, running, lab.id), result=check_result(detail, error, running, lab.id),
        log=evidence_log(detail), revealed_hints=filled.hints[:revealed], code=code, activity=activity,
        prev_lab=prev_lab, next_lab=next_lab, solution_viewed=bool(progress.get("solutionViewed")))


@bp.get("/api/labs/<lab_id>/status")
def api_status(lab_id: str):
    lab = _lab_or_404(lab_id)
    detail, error, running = _lab_status(lab.id)
    status = progress_status(detail, (detail or {}).get("progress"))
    return jsonify({
        "id": lab.id, "status": (detail or {}).get("status"), "solved": bool((detail or {}).get("solved")),
        "solvedAt": fmt_when((detail or {}).get("solvedAt")) if (detail or {}).get("solvedAt") else None,
        "progressStatus": status, "progressLabel": STATUS_LABELS[status],
        "running": running.get("lab") == lab.id, "mode": running.get("mode") if running.get("lab") == lab.id else None,
        "stateLine": state_line(detail, error, running, lab.id), "result": check_result(detail, error, running, lab.id),
        "log": evidence_log(detail), "error": error,
    })


def _launch_target(url) -> str | None:
    """The shop URL the validator returned, kept on SHOP_PUBLIC_URL's origin (the CSP's form-action allows it)."""
    shop = _settings().shop_public_url
    if not isinstance(url, str) or not url:
        return None
    if url.startswith("/") and not url.startswith("//"):
        return shop + url
    parts = urlsplit(url)
    if parts.scheme not in ("http", "https") or not parts.netloc:
        return None
    path = (parts.path or "/") + (f"?{parts.query}" if parts.query else "")
    return shop + path


@bp.post("/labs/<lab_id>/launch")
def lab_launch(lab_id: str):
    lab = _lab_or_404(lab_id)
    mode = request.form.get("mode", "vulnerable")
    if mode not in MODES:
        abort(400, description="Unknown build.")
    back = url_for("academy.lab_detail", lab_id=lab.id)
    try:
        result = _client().launch(lab.id, mode)
    except ServiceError as exc:
        if exc.status == 409:
            flash("This lab is still being prepared. Try again in a few seconds.", "info")
        else:
            flash(f"Could not launch {lab.id}: {exc}.", "err")
        return redirect(back, 303)
    _academy().env.invalidate()
    target = _launch_target(result.get("url"))
    if not target:
        flash(f"Could not launch {lab.id}: the validator returned no usable address.", "err")
        return redirect(back, 303)
    return redirect(target, 303)


@bp.post("/labs/<lab_id>/reset")
def lab_reset(lab_id: str):
    lab = _lab_or_404(lab_id)
    try:
        result = _client().reset(lab.id)
    except ServiceError as exc:
        flash(f"Could not reset {lab.id}: {exc}.", "err")
    else:
        generation = result.get("generation")
        flash(f"{lab.id} was reset: a fresh instance{f' (generation {generation})' if generation else ''} with new "
              "secrets. Your progress is kept.", "ok")
    _academy().env.invalidate()
    return redirect(url_for("academy.lab_detail", lab_id=lab.id), 303)


@bp.post("/labs/<lab_id>/hint")
def lab_hint(lab_id: str):
    lab = _lab_or_404(lab_id)
    detail, error = _call(lambda: _client().lab(lab.id), None)
    if error:
        flash(f"Could not reveal a hint: {error}.", "err")
    else:
        revealed = int(((detail or {}).get("progress") or {}).get("hintsRevealed") or 0)
        try:
            _client().progress_event(lab.id, "hint", min(revealed + 1, len(lab.hints)))
        except ServiceError as exc:
            flash(f"Could not reveal a hint: {exc}.", "err")
    return redirect(url_for("academy.lab_detail", lab_id=lab.id) + "#hints", 303)


@bp.post("/labs/<lab_id>/solution")
def lab_solution(lab_id: str):
    lab = _lab_or_404(lab_id)
    try:
        _client().progress_event(lab.id, "solution")
    except ServiceError as exc:
        return jsonify(ok=False, error=str(exc)), 502
    return jsonify(ok=True)


# ---------------------------------------------------------------------------- Progress page
def _reset_all_worker(app, academy) -> None:
    error = None
    try:
        academy.client.reset_all()
    except ServiceError as exc:
        error = str(exc)
    except Exception as exc:  # noqa: BLE001 - reported on the Progress page, never lost silently
        error = f"unexpected error ({type(exc).__name__})"
        app.logger.exception("reset-all failed")
    academy.env.invalidate()
    with academy.reset_all_lock:
        academy.reset_all_state.update(running=False, finished_at=datetime.now(timezone.utc).isoformat(), error=error)


@bp.get("/progress")
def progress_page():
    client = _client()
    labs_payload, error = _call(client.labs, {})
    progress_payload, progress_error = _call(client.progress, {})
    activity_payload, activity_error = _call(client.activity, {})
    states = _states(labs_payload)
    progress = _progress_map(progress_payload)
    rows = []
    for lab in _catalog().labs:
        p = progress.get(lab.id, {})
        rows.append({"lab": lab, "p": p, "status": progress_status(states.get(lab.id), p),
                     "hints": min(int(p.get("hintsRevealed") or 0), len(lab.hints))})
    academy = _academy()
    with academy.reset_all_lock:
        reset_all = dict(academy.reset_all_state)
    activity = [a for a in activity_payload.get("activity") or [] if isinstance(a, dict)][:40]
    return render_template(
        "progress.html", rows=rows, solved=sum(1 for r in rows if r["status"] == "solved"), total=len(rows),
        activity=activity, error=error or progress_error or activity_error, reset_all=reset_all)


@bp.post("/progress/reset")
def progress_reset():
    try:
        _client().clear_progress()
    except ServiceError as exc:
        flash(f"Could not clear progress: {exc}.", "err")
    else:
        flash("All progress cleared: hints, solutions viewed and solved labs.", "ok")
    return redirect(url_for("academy.progress_page"), 303)


@bp.post("/labs/reset-all")
def reset_all():
    academy = _academy()
    with academy.reset_all_lock:
        already = academy.reset_all_state["running"]
        if not already:
            academy.reset_all_state.update(running=True, error=None)
    if already:
        flash("Every lab is already being reset.", "info")
    else:
        app = current_app._get_current_object()
        threading.Thread(target=_reset_all_worker, args=(app, academy), name="reset-all", daemon=True).start()
        flash("Resetting every lab and the live store. This takes up to a minute; labs show Preparing until "
              "they are ready. Progress is kept.", "info")
    return redirect(url_for("academy.progress_page"), 303)


@bp.post("/environment/stop")
def stop_lab():
    try:
        _client().stop()
    except ServiceError as exc:
        flash(f"Could not tell the validator to stop the running lab: {exc}.", "err")
    _academy().env.invalidate()
    return redirect(_settings().shop_public_url + "/session/end", 303)


# ---------------------------------------------------------------------------- extra pages
@bp.get("/accounts")
def accounts():
    return render_template("accounts.html", accounts=ACCOUNTS)


@bp.get("/mailbox")
def mailbox():
    requested = request.args.get("lab", "").strip()
    if requested and requested != LIVE and _catalog().get(requested) is None:
        requested = ""
    payload, error = _call(lambda: _client().mailbox(requested or None), {})
    mail = [m for m in payload.get("mail") or [] if isinstance(m, dict)]
    mail.sort(key=lambda m: str(m.get("sentAt") or ""), reverse=True)
    shown = str(payload.get("lab") or requested or "")
    shop = _settings().shop_public_url
    messages = [{"to": m.get("to"), "subject": m.get("subject") or "(no subject)", "kind": m.get("kind"),
                 "sent": fmt_when(m.get("sentAt")), "body": mail_body_html(m.get("body") or "", shop)} for m in mail]
    return render_template("mailbox.html", messages=messages, shown=shown, requested=requested, error=error,
                           labs=_catalog().labs, live=LIVE)


@bp.get("/environment")
def environment():
    env, error = _call(_client().environment, None)
    if env is not None:
        _academy().env.put(env)
    engines = (env or {}).get("engines") or {}
    rows = []
    for key, label, holds in ENGINE_ROWS:
        e = engines.get(key) if isinstance(engines.get(key), dict) else {}
        rows.append({"key": key, "label": label, "holds": holds, "ok": bool(e.get("ok")),
                     "version": e.get("version"), "error": e.get("error") or (error and "no answer")})
    max_ms = (env or {}).get("maxQueryMs") or _settings().max_query_ms
    js_labs = [{"id": i, "known": _catalog().get(i) is not None} for i in SERVER_SIDE_JS_LABS]
    academy_address = urlsplit(_settings().academy_public_url).netloc or request.host
    return render_template("environment.html", engines=rows, error=error, max_query_ms=max_ms,
                           running=_running(env), js_labs=js_labs, academy_address=academy_address)


_DOC_NAME = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_-]{0,80}$")


def _docs() -> list[dict]:
    docs_dir = _settings().docs_dir
    if not docs_dir.is_dir():
        return []
    docs = []
    for path in sorted(docs_dir.glob("*.md")):
        if not path.is_file() or not _DOC_NAME.match(path.stem):
            continue
        try:
            head = path.read_text(encoding="utf-8")[:4000]
        except (OSError, UnicodeDecodeError):
            continue
        docs.append({"name": path.stem, "title": mdrender.title_of(head, path.stem.replace("-", " ").capitalize()),
                     "path": path})
    docs.sort(key=lambda d: (d["name"].lower() != "readme", d["title"].lower()))
    return docs


@bp.get("/docs")
def docs_index():
    return render_template("docs.html", docs=_docs(), doc=None)


@bp.get("/docs/<name>")
def docs_page(name: str):
    docs = _docs()
    doc = next((d for d in docs if d["name"] == name), None)
    if doc is None:
        abort(404)
    try:
        text = doc["path"].read_text(encoding="utf-8")
    except (OSError, UnicodeDecodeError):
        abort(404)
    html = Markup(mdrender.render(mdrender.link_docs(text)))
    return render_template("docs.html", docs=docs, doc={"name": doc["name"], "title": doc["title"], "html": html})


@bp.get("/healthz")
def healthz():
    return jsonify(ok=True)


# ---------------------------------------------------------------------------- errors
def _error(code: int, message: str):
    if request.path.startswith("/api/") or request.path == "/healthz":
        return jsonify(ok=False, error=message), code
    return render_template("error.html", code=code, message=message), code


@bp.app_errorhandler(400)
def _bad_request(exc):
    return _error(400, getattr(exc, "description", None) or "Bad request.")


@bp.app_errorhandler(403)
def _forbidden(exc):
    return _error(403, getattr(exc, "description", None) or "Forbidden.")


@bp.app_errorhandler(404)
def _not_found(_exc):
    return _error(404, "That page does not exist.")


@bp.app_errorhandler(405)
def _not_allowed(_exc):
    return _error(405, "That action is not available here.")
