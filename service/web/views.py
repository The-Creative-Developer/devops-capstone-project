"""
Routes for the web interface: the page itself, sign-in, users and activity
"""
import re
import time
from collections import defaultdict
from flask import abort, request, session
from service import app
from service.common import status
from service.models import db
from service.web import auth
from service.web.models import User, AuditEvent, ROLES, record

USERNAME = re.compile(r"^[A-Za-z0-9_.-]{3,64}$")
MIN_PASSWORD = 8
MAX_FAILURES = 5
LOCKOUT_SECONDS = 300
failures = defaultdict(list)  # (address, username) -> times of failed sign-ins


def json_body():
    """The request body as a dictionary; anything else is rejected"""
    if not request.is_json:
        abort(status.HTTP_415_UNSUPPORTED_MEDIA_TYPE, "Content-Type must be application/json")
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        abort(status.HTTP_400_BAD_REQUEST, "Send a JSON object")
    return data


def new_user(data, role):
    """Validates the input and saves a user"""
    username = str(data.get("username", "")).strip()
    password = str(data.get("password", ""))
    if not USERNAME.match(username):
        abort(status.HTTP_400_BAD_REQUEST, "Username needs 3 to 64 letters, numbers, dots, dashes or underscores")
    if len(password) < MIN_PASSWORD:
        abort(status.HTTP_400_BAD_REQUEST, f"Password needs at least {MIN_PASSWORD} characters")
    if role not in ROLES:
        abort(status.HTTP_400_BAD_REQUEST, "Role must be admin or viewer")
    if User.query.filter(User.username == username).first():
        abort(status.HTTP_409_CONFLICT, "That username is taken")
    user = User(username=username, role=role)
    user.set_password(password)
    db.session.add(user)
    db.session.commit()
    return user


def session_state():
    """What the page needs to know before drawing itself"""
    if not auth.auth_required():
        return {"auth_required": False, "setup_needed": False, "user": {"username": "guest", "role": "admin"}, "csrf": ""}
    user = auth.current_user()
    return {
        "auth_required": True,
        "setup_needed": User.query.count() == 0,
        "user": user.serialize() if user else None,
        "csrf": session.get("csrf", "") if user else "",
    }


def only_with_auth():
    """Sign-in routes do not exist when sign-in is switched off"""
    if not auth.auth_required():
        abort(status.HTTP_404_NOT_FOUND, "Sign-in is switched off")


@app.route("/ui")
def web_interface():
    """The web interface"""
    return app.send_static_file("index.html")


@app.route("/api/session")
def get_session():
    """Who is signed in"""
    return session_state()


@app.route("/api/setup", methods=["POST"])
def setup():
    """Creates the first admin; refused once any user exists"""
    only_with_auth()
    data = json_body()
    if User.query.count():
        abort(status.HTTP_403_FORBIDDEN, "Setup is already complete")
    user = new_user(data, "admin")
    auth.start_session(user)
    record(user.username, "setup", "Created the first admin")
    return session_state(), status.HTTP_201_CREATED


@app.route("/api/login", methods=["POST"])
def login():
    """Signs in, pausing after repeated failures"""
    only_with_auth()
    data = json_body()
    username = str(data.get("username", "")).strip()
    key = (request.remote_addr, username.lower())
    now = time.time()
    failures[key] = [moment for moment in failures[key] if now - moment < LOCKOUT_SECONDS]
    if len(failures[key]) >= MAX_FAILURES:
        abort(status.HTTP_429_TOO_MANY_REQUESTS, "Too many failed attempts. Wait 5 minutes and try again.")
    user = User.query.filter(User.username == username).first()
    if not user or not user.check_password(str(data.get("password", ""))):
        failures[key].append(now)
        abort(status.HTTP_401_UNAUTHORIZED, "Wrong username or password")
    failures.pop(key, None)
    auth.start_session(user)
    record(user.username, "signed in", "Signed in")
    return session_state()


@app.route("/api/logout", methods=["POST"])
def logout():
    """Signs out"""
    only_with_auth()
    user = auth.require_user()
    record(user.username, "signed out", "Signed out")
    session.clear()
    return "", status.HTTP_204_NO_CONTENT


@app.route("/api/password", methods=["POST"])
def change_password():
    """Users change their own password; their other sessions end"""
    only_with_auth()
    user = auth.require_user()
    data = json_body()
    if not user.check_password(str(data.get("current", ""))):
        abort(status.HTTP_400_BAD_REQUEST, "The current password is wrong")
    password = str(data.get("password", ""))
    if len(password) < MIN_PASSWORD:
        abort(status.HTTP_400_BAD_REQUEST, f"Password needs at least {MIN_PASSWORD} characters")
    user.set_password(password)
    db.session.commit()
    auth.start_session(user)
    record(user.username, "changed password", "Changed their password")
    return session_state()


@app.route("/api/users")
def list_users():
    """Admins see who can sign in"""
    only_with_auth()
    auth.require_user(admin=True)
    return {"users": [user.serialize() for user in User.query.order_by(User.username).all()]}


@app.route("/api/users", methods=["POST"])
def add_user():
    """Admins add users"""
    only_with_auth()
    admin = auth.require_user(admin=True)
    data = json_body()
    user = new_user(data, data.get("role", "viewer"))
    record(admin.username, "added user", f"Added {user.role} {user.username}")
    return user.serialize(), status.HTTP_201_CREATED


@app.route("/api/users/<int:user_id>", methods=["DELETE"])
def remove_user(user_id):
    """Admins remove other users"""
    only_with_auth()
    admin = auth.require_user(admin=True)
    if user_id == admin.id:
        abort(status.HTTP_400_BAD_REQUEST, "You cannot remove yourself")
    user = User.query.get(user_id)
    if user:
        record(admin.username, "removed user", f"Removed {user.username}")
        db.session.delete(user)
        db.session.commit()
    return "", status.HTTP_204_NO_CONTENT


@app.route("/api/activity")
def activity():
    """The latest 100 events, newest first; ?account=<id> narrows to one account"""
    if auth.auth_required():
        auth.require_user()
    query = AuditEvent.query
    account_id = request.args.get("account", type=int)
    if account_id is not None:
        query = query.filter(AuditEvent.detail.like(f"% account #{account_id} (%"))
    events = query.order_by(AuditEvent.id.desc()).limit(100).all()
    return {"events": [event.serialize() for event in events]}
