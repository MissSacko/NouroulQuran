import csv
import hmac
import io
import re
import unicodedata
from datetime import datetime

from flask import Blueprint, jsonify, request
from sqlalchemy import or_

from ..config import Config
from ..extensions import db
from ..models import CeremonyParticipant

attendance_bp = Blueprint("attendance", __name__)


def _authorized():
    key = request.headers.get("X-Admin-Key")
    configured = Config.ADMIN_API_KEY
    return bool(
        key and configured
        and configured.lower() not in {
            "change-me", "changeme", "change_me",
            "remplace-moi-par-une-cle-longue-et-aleatoire", ""
        }
        and hmac.compare_digest(key.encode(), configured.encode())
    )


def _unauthorized():
    return jsonify({"error": "Accès administrateur requis."}), 401


def _normal(value):
    value = unicodedata.normalize("NFKD", (value or "").strip().lower())
    return "".join(c for c in value if not unicodedata.combining(c))


def _find(row, *names):
    normalized = {_normal(k): (v or "").strip() for k, v in row.items() if k}
    for name in names:
        if _normal(name) in normalized:
            return normalized[_normal(name)]
    for key, value in normalized.items():
        if any(_normal(name) in key for name in names):
            return value
    return ""


@attendance_bp.get("/participants")
def list_participants():
    if not _authorized():
        return _unauthorized()
    search = (request.args.get("search") or "").strip()
    status = request.args.get("status", "all")
    query = CeremonyParticipant.query
    if search:
        like = f"%{search}%"
        query = query.filter(or_(
            CeremonyParticipant.full_name.ilike(like),
            CeremonyParticipant.matricule.ilike(like),
            CeremonyParticipant.email.ilike(like),
            CeremonyParticipant.phone.ilike(like),
        ))
    if status == "present":
        query = query.filter_by(is_present=True)
    elif status == "pending":
        query = query.filter_by(is_present=False)
    items = query.order_by(CeremonyParticipant.full_name.asc()).limit(500).all()
    return jsonify([p.to_dict() for p in items])


@attendance_bp.get("/stats")
def attendance_stats():
    if not _authorized():
        return _unauthorized()
    total = CeremonyParticipant.query.count()
    present = CeremonyParticipant.query.filter_by(is_present=True).count()
    return jsonify({"total": total, "present": present, "pending": total - present})


@attendance_bp.post("/import")
def import_participants():
    if not _authorized():
        return _unauthorized()
    uploaded = request.files.get("file")
    if not uploaded:
        return jsonify({"error": "Sélectionne un fichier CSV exporté depuis Google Sheets."}), 400
    raw = uploaded.read()
    try:
        content = raw.decode("utf-8-sig")
    except UnicodeDecodeError:
        content = raw.decode("latin-1")
    try:
        dialect = csv.Sniffer().sniff(content[:4096], delimiters=",;\t")
    except csv.Error:
        dialect = csv.excel
        dialect.delimiter = ","
    reader = csv.DictReader(io.StringIO(content), dialect=dialect)
    if not reader.fieldnames:
        return jsonify({"error": "Le fichier CSV ne contient pas d'en-têtes."}), 400

    created = updated = skipped = 0
    next_number = CeremonyParticipant.query.count() + 1
    for row in reader:
        name = _find(row, "Nom et prénoms", "Nom et prenoms", "Nom", "Full name")
        if not name:
            skipped += 1
            continue
        matricule = _find(row, "Matricule", "Code participant", "ID")
        if not matricule:
            while True:
                candidate = f"NQ-2026-{next_number:04d}"
                next_number += 1
                if not CeremonyParticipant.query.filter_by(matricule=candidate).first():
                    matricule = candidate
                    break
        participant = CeremonyParticipant.query.filter_by(matricule=matricule).first()
        values = {
            "full_name": name,
            "email": _find(row, "Adresse e-mail", "E-mail", "Email"),
            "phone": _find(row, "Numéro de téléphone", "Telephone", "Téléphone", "Phone"),
            "commune": _find(row, "Commune de résidence", "Commune"),
            "organization": _find(row, "Organisation /association", "Organisation", "Association"),
        }
        if participant:
            for key, value in values.items():
                if value:
                    setattr(participant, key, value)
            updated += 1
        else:
            db.session.add(CeremonyParticipant(matricule=matricule, **values))
            created += 1
    db.session.commit()
    return jsonify({"created": created, "updated": updated, "skipped": skipped})


@attendance_bp.post("/check-in")
def check_in():
    if not _authorized():
        return _unauthorized()
    data = request.get_json(silent=True) or {}
    matricule = (data.get("matricule") or "").strip().upper()
    agent = (data.get("agent_name") or "").strip()
    if not matricule or not agent:
        return jsonify({"error": "Matricule et nom de l'agent obligatoires."}), 400

    # Atomic conditional update: simultaneous scans cannot validate twice.
    result = CeremonyParticipant.query.filter_by(
        matricule=matricule, is_present=False
    ).update({
        CeremonyParticipant.is_present: True,
        CeremonyParticipant.checked_in_at: datetime.utcnow(),
        CeremonyParticipant.checked_in_by: agent,
    }, synchronize_session=False)
    if result:
        db.session.commit()
        participant = CeremonyParticipant.query.filter_by(matricule=matricule).first()
        return jsonify({"message": "Présence validée.", "participant": participant.to_dict()}), 200

    db.session.rollback()
    participant = CeremonyParticipant.query.filter_by(matricule=matricule).first()
    if not participant:
        return jsonify({"error": "Matricule introuvable."}), 404
    return jsonify({
        "error": "Ce participant a déjà été enregistré présent.",
        "participant": participant.to_dict(),
    }), 409

@attendance_bp.delete("/participants/<int:participant_id>")
def delete_participant(participant_id):
    if not _authorized():
        return _unauthorized()

    participant = db.session.get(CeremonyParticipant, participant_id)

    if not participant:
        return jsonify({
            "error": "Participant introuvable."
        }), 404

    try:
        db.session.delete(participant)
        db.session.commit()

        return jsonify({
            "message": "Participant supprimé avec succès."
        }), 200

    except Exception:
        db.session.rollback()
        return jsonify({
            "error": "Impossible de supprimer ce participant."
        }), 500