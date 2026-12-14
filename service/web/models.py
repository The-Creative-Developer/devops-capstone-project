"""
Tables used by the web interface
"""
from datetime import datetime
from werkzeug.security import generate_password_hash, check_password_hash
from service.models import db

ROLES = ("admin", "viewer")


class User(db.Model):
    """A person who can sign in to the web interface"""

    id = db.Column(db.Integer, primary_key=True)
    username = db.Column(db.String(64), nullable=False, unique=True)
    password_hash = db.Column(db.String(255), nullable=False)
    role = db.Column(db.String(16), nullable=False, default="viewer")
    created_at = db.Column(db.DateTime, nullable=False, default=datetime.utcnow)

    def set_password(self, password):
        """Stores a salted hash, never the password itself"""
        self.password_hash = generate_password_hash(password)

    def check_password(self, password):
        """True when the password matches the stored hash"""
        return check_password_hash(self.password_hash, password)

    def serialize(self):
        """Public fields only"""
        return {"id": self.id, "username": self.username, "role": self.role}


class AuditEvent(db.Model):
    """One line of the activity log"""

    # pylint: disable=too-few-public-methods

    id = db.Column(db.Integer, primary_key=True)
    at = db.Column(db.DateTime, nullable=False, default=datetime.utcnow)
    actor = db.Column(db.String(64), nullable=False)
    action = db.Column(db.String(32), nullable=False)
    detail = db.Column(db.String(256), nullable=False)

    def serialize(self):
        """Serializes an event"""
        return {
            "at": self.at.isoformat() + "Z",
            "actor": self.actor,
            "action": self.action,
            "detail": self.detail,
        }


def record(actor, action, detail):
    """Adds a line to the activity log"""
    db.session.add(AuditEvent(actor=actor, action=action, detail=detail[:256]))
    db.session.commit()
