"""
Sessions, roles, CSRF protection and the activity log hooks
"""
import hmac
import secrets
from flask import abort, g, request, session
from service import app
from service.common import status
from service.models import Account
from service.web.models import User, record

DEFAULT_SECRET = "sup3r-s3cr3t"
SAFE_METHODS = ("GET", "HEAD", "OPTIONS")

# A published default key would let anyone forge a session cookie
if app.config["SECRET_KEY"] == DEFAULT_SECRET:
    app.config["SECRET_KEY"] = secrets.token_hex(32)


def auth_required():
    """Is sign-in switched on?"""
    return bool(app.config.get("AUTH_REQUIRED"))


def fingerprint(user):
    """Changes with the password, so older sessions stop working"""
    return user.password_hash[-16:]


def current_user():
    """The signed-in user, or None. Looked up each time so removals apply at once."""
    user_id = session.get("uid")
    user = User.query.get(user_id) if user_id else None
    if not user or session.get("key") != fingerprint(user):
        return None
    return user


def actor_name():
    """Name to write in the activity log"""
    user = current_user() if auth_required() else None
    return user.username if user else "guest"


def start_session(user):
    """Signs a user in with a fresh session and CSRF token"""
    session.clear()
    session["uid"] = user.id
    session["key"] = fingerprint(user)
    session["csrf"] = secrets.token_urlsafe(32)


def check_csrf():
    """Changes made with a session cookie must also carry the session's token"""
    sent = request.headers.get("X-CSRF-Token", "")
    expected = session.get("csrf", "")
    if not expected or not hmac.compare_digest(sent.encode(), expected.encode()):
        abort(status.HTTP_403_FORBIDDEN, "Missing or invalid CSRF token")


def require_user(admin=False):
    """Returns the signed-in user or aborts with 401 / 403"""
    user = current_user()
    if not user:
        abort(status.HTTP_401_UNAUTHORIZED, "Sign in to continue")
    if admin and user.role != "admin":
        abort(status.HTTP_403_FORBIDDEN, "Only an admin can do this")
    if request.method not in SAFE_METHODS:
        check_csrf()
    return user


def is_account_path():
    """Does this request touch the accounts API?"""
    return request.path == "/accounts" or request.path.startswith("/accounts/")


@app.before_request
def guard_accounts():
    """Viewers may read accounts, admins may also change them"""
    if not is_account_path() or request.method == "OPTIONS":
        return
    if auth_required():
        require_user(admin=request.method not in SAFE_METHODS)
    if request.method == "DELETE" and request.view_args:
        account = Account.find(request.view_args.get("account_id"))
        g.deleted_name = account.name if account else None


@app.after_request
def log_account_changes(response):
    """Writes successful creates, updates and deletes to the activity log"""
    if not is_account_path() or not 200 <= response.status_code < 300:
        return response
    if request.method in ("POST", "PUT"):
        body = response.get_json(silent=True) or {}
        verb = "Created" if request.method == "POST" else "Updated"
        record(actor_name(), verb.lower(), f"{verb} account #{body.get('id')} ({body.get('name')})")
    elif request.method == "DELETE" and g.get("deleted_name"):
        account_id = request.view_args.get("account_id")
        record(actor_name(), "deleted", f"Deleted account #{account_id} ({g.deleted_name})")
    return response


def error_body(code, title, error):
    """JSON error in the same shape as the rest of the service"""
    return {"status_code": code, "error": title, "message": getattr(error, "description", str(error))}, code


@app.errorhandler(status.HTTP_401_UNAUTHORIZED)
def unauthorized(error):
    """Handles requests without a session"""
    return error_body(status.HTTP_401_UNAUTHORIZED, "Unauthorized", error)


@app.errorhandler(status.HTTP_403_FORBIDDEN)
def forbidden(error):
    """Handles requests the role does not allow"""
    return error_body(status.HTTP_403_FORBIDDEN, "Forbidden", error)


@app.errorhandler(status.HTTP_429_TOO_MANY_REQUESTS)
def too_many(error):
    """Handles repeated failed sign-ins"""
    return error_body(status.HTTP_429_TOO_MANY_REQUESTS, "Too Many Requests", error)
