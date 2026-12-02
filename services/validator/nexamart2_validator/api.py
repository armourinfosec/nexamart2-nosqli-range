"""The validator's internal HTTP API (PLAN.md §2.5). Reachable only on the core network; never proxied.

academy  -> X-Academy-Token : lab list and details, launch, reset, progress, activity, mailbox, environment,
                              solve notification feed and its in-app switch
shops    -> X-Observer-Token: ticket redemption, connection details, observations
"""
from __future__ import annotations

import hmac
import logging
from datetime import datetime

from bson import ObjectId
from flask import Flask, abort, jsonify, request

from . import rules, tickets
from .config import SETTINGS
from .labs import LAB_IDS, LABS, LEARNER_ADDRESSES
from .provision import LIVE, Provisioner, mongo_db

log = logging.getLogger("nexamart2.api")


def _clean(v):
    if isinstance(v, dict):
        return {k: _clean(x) for k, x in v.items()}
    if isinstance(v, list):
        return [_clean(x) for x in v]
    if isinstance(v, ObjectId):
        return str(v)
    if isinstance(v, datetime):
        return v.isoformat()
    return v


def create_app(prov: Provisioner | None = None, settings=SETTINGS) -> Flask:
    app = Flask(__name__)
    app.config["PROV"] = prov

    def P() -> Provisioner:
        p = app.config.get("PROV")
        if p is None:
            p = app.config["PROV"] = Provisioner(settings)
        return p

    def need(header: str, token: str) -> None:
        if not hmac.compare_digest(request.headers.get(header, ""), token):
            abort(403)

    def academy() -> None:
        need("X-Academy-Token", settings.academy_token)

    def observer() -> None:
        need("X-Observer-Token", settings.observer_token)

    def lab_or_404(lab: str):
        if lab not in LABS and lab != LIVE:
            abort(404)
        return LABS.get(lab)

    def public_state(st: dict | None, lab: str) -> dict:
        st = st or {}
        return {"id": lab, "status": st.get("status", "preparing"), "generation": st.get("generation", 0),
                "solved": bool(st.get("solved")), "solvedAt": _clean(st.get("solvedAt")),
                "lastMode": st.get("lastMode"), "evidence": _clean(st.get("evidence", [])),
                "error": st.get("error")}

    @app.get("/healthz")
    def healthz():
        return jsonify(ok=True)

    # ------------------------------------------------------------------ academy
    @app.get("/v1/labs")
    def labs():
        academy()
        states = {s["_id"]: s for s in P().state.all()}
        return jsonify(labs=[public_state(states.get(l), l) for l in LAB_IDS], running=_clean(P().state.running()),
                       live=public_state(states.get(LIVE), LIVE))

    @app.get("/v1/labs/<lab>")
    def lab_detail(lab):
        academy()
        lab_or_404(lab)
        st = P().state.get(lab)
        out = public_state(st, lab)
        out["facts"] = (st or {}).get("facts", {})
        out["progress"] = _clean(P().state.progress().get(lab, {}))
        return jsonify(out)

    @app.post("/v1/labs/<lab>/launch")
    def launch(lab):
        academy()
        spec = lab_or_404(lab)
        mode = (request.get_json(silent=True) or {}).get("mode", "vulnerable")
        if mode not in ("vulnerable", "secure"):
            abort(400)
        st = P().state.get(lab)
        if not st or st.get("status") != "ready":
            return jsonify(error="preparing"), 409
        ticket, nonce = tickets.make(settings.ticket_key, lab, st["generation"], mode)
        P().state.save_nonce(nonce, lab, st["generation"], mode)
        P().state.set_mode(lab, mode)
        P().state.progress_event(lab, "started")
        P().state.activity(lab, st["generation"], "launch", f"Launched against the {'patched' if mode == 'secure' else 'vulnerable'} build.")
        start = spec.start if spec else "/"
        return jsonify(url=f"{settings.shop_public_url}/session/start?ticket={ticket}", ticket=ticket, start=start)

    @app.post("/v1/labs/<lab>/reset")
    def reset(lab):
        academy()
        lab_or_404(lab)
        gen = P().reset(lab)
        return jsonify(ok=True, generation=gen)

    @app.post("/v1/reset-all")
    def reset_all():
        academy()
        done = []
        for lab in [LIVE, *LAB_IDS]:
            P().reset(lab)
            done.append(lab)
        return jsonify(ok=True, reset=done)

    @app.post("/v1/stop")
    def stop():
        academy()
        P().state.clear_running()
        return jsonify(ok=True)

    @app.post("/v1/labs/<lab>/progress")
    def progress(lab):
        academy()
        lab_or_404(lab)
        body = request.get_json(silent=True) or {}
        event = body.get("event")
        if event not in ("started", "hint", "solution"):
            abort(400)
        index = body.get("index")
        P().state.progress_event(lab, event, int(index) if isinstance(index, int) else None)
        return jsonify(ok=True)

    @app.get("/v1/progress")
    def progress_all():
        academy()
        return jsonify(progress=_clean(P().state.progress()))

    @app.delete("/v1/progress")
    def progress_clear():
        academy()
        P().state.clear_progress()
        return jsonify(ok=True)

    @app.get("/v1/activity")
    def activity():
        academy()
        lab = request.args.get("lab")
        return jsonify(activity=_clean(P().state.recent_activity(lab, 50)))

    @app.get("/v1/labs/<lab>/observations")
    def observations(lab):
        academy()
        lab_or_404(lab)
        st = P().state.get(lab) or {}
        return jsonify(observations=_clean(P().state.observations(lab, st.get("generation"))))

    @app.get("/v1/mailbox")
    def mailbox():
        academy()
        lab = request.args.get("lab") or (P().state.running() or {}).get("lab") or LIVE
        lab_or_404(lab)
        db = P().mongo[mongo_db(lab)]
        mails = list(db.outbound_mail.find({"to": {"$in": list(LEARNER_ADDRESSES)}}, {"_id": 0}).sort("sentAt", -1).limit(50))
        return jsonify(lab=lab, mail=_clean(mails))

    @app.get("/v1/environment")
    def environment():
        academy()
        p = P()
        env = {}
        try:
            env["mongodb"] = {"ok": True, "version": p.mongo.server_info().get("version")}
        except Exception as e:  # noqa: BLE001
            env["mongodb"] = {"ok": False, "error": type(e).__name__}
        for name, client in (("redis-search", p.search), ("redis-drops", p.drops)):
            try:
                env[name] = {"ok": True, "version": client.info("server").get("redis_version")}
            except Exception as e:  # noqa: BLE001
                env[name] = {"ok": False, "error": type(e).__name__}
        try:
            env["couchdb"] = {"ok": True, "version": p.couch.version()}
        except Exception as e:  # noqa: BLE001
            env["couchdb"] = {"ok": False, "error": type(e).__name__}
        return jsonify(engines=env, running=_clean(p.state.running()), maxQueryMs=settings.max_query_ms)

    # ------------------------------------------------------------------ solve notification (announcing only)
    # How a solve is decided does not change: these read the solved state mark_solved already writes (each lab's
    # current generation in lab_state) and keep the range-wide in-app switch. The academy serves them as /__solve/.
    @app.get("/v1/solve")
    def solve_feed():
        academy()
        try:
            seconds = min(max(int(request.args.get("seconds", "600")), 0), 3600)
        except ValueError:
            abort(400)
        solves = [{"lab": s["lab"], "generation": int(s.get("generation") or 0),
                   "solvedAt": s["at"].strftime("%Y-%m-%dT%H:%M:%SZ")}
                  for s in P().state.recent_solves(seconds) if s.get("lab") in LABS and isinstance(s.get("at"), datetime)]
        return jsonify(**P().state.solve_settings(), solves=solves)

    @app.post("/v1/solve/settings")
    def solve_settings():
        academy()
        body = request.get_json(silent=True)
        if not isinstance(body, dict) or not isinstance(body.get("in_app"), bool):
            return jsonify(error="in_app must be true or false"), 400
        P().state.set_solve_settings(body["in_app"])
        return jsonify(P().state.solve_settings())

    # ------------------------------------------------------------------ shops
    def connection_for(st: dict) -> dict:
        return {"lab": st["_id"], "generation": st["generation"], **st.get("connection", {})}

    @app.post("/v1/tickets/redeem")
    def redeem():
        observer()
        payload = tickets.verify(settings.ticket_key, str((request.get_json(silent=True) or {}).get("ticket", "")))
        if not payload:
            return jsonify(error="invalid"), 400
        used = P().state.use_nonce(payload["n"])
        st = P().state.get(payload["l"])
        if not used or not st or st.get("generation") != payload["g"] or st.get("status") != "ready":
            return jsonify(error="expired"), 410
        spec = LABS.get(payload["l"])
        return jsonify(mode=payload["m"], start=spec.start if spec else "/", connection=connection_for(st))

    @app.get("/v1/labs/<lab>/connection")
    def connection(lab):
        observer()
        lab_or_404(lab)
        st = P().state.get(lab)
        if not st or st.get("status") != "ready":
            return jsonify(error="preparing"), 409
        if request.args.get("generation") and str(st["generation"]) != request.args["generation"]:
            return jsonify(error="stale", generation=st["generation"]), 410
        return jsonify(connection=connection_for(st))

    @app.post("/v1/observations")
    def observe():
        observer()
        obs = request.get_json(silent=True) or {}
        lab = obs.get("lab")
        if lab not in LABS:
            return jsonify(ok=True, solved=False)
        spec = LABS[lab]
        st = P().state.get(lab)
        if not st or st.get("generation") != obs.get("generation"):
            return jsonify(ok=True, solved=False, stale=True)
        record = {k: obs.get(k) for k in ("lab", "generation", "build", "mode", "feature", "kind", "ids", "fields",
                                          "via", "elapsedMs", "actor")}
        targets_hit = False
        key = rules.TARGET_SETS.get(lab, (None,))[0]
        if key:
            targets_hit = bool(rules._ids(st["targets"].get(key)) & rules._ids(obs.get("ids")))
        record["targetsHit"] = targets_hit
        record["ids"] = (record.get("ids") or [])[:200]
        P().state.observation(record)
        solved = False
        try:
            evidence = rules.evaluate(spec, obs, st, P().mongo[spec.db], P())
        except Exception:  # noqa: BLE001
            log.exception("rule failed for %s", lab)
            evidence = None
        if evidence:
            solved = P().state.mark_solved(lab, st["generation"], evidence) or True
        elif obs.get("elapsedMs", 0) >= 900 and obs.get("build") == "vulnerable":
            P().state.activity(lab, st["generation"], "timing", f"Slow response observed on {obs.get('feature')} ({obs.get('elapsedMs')} ms).")
        return jsonify(ok=True, solved=bool(solved))

    return app
