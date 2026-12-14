"""
Test cases for the web interface: sign-in, roles, CSRF, users and activity
"""
import os
import secrets
from unittest import TestCase
from service import app, talisman
from service.common import status
from service.models import db, Account, init_db
from service.web.models import User, AuditEvent
from service.web.views import failures, MAX_FAILURES

DATABASE_URI = os.getenv(
    "DATABASE_URI", "postgresql://postgres:postgres@localhost:5432/postgres"
)
PASSWORD = secrets.token_urlsafe(12)  # a throwaway value for this run only
ACCOUNT = {"name": "Jane", "email": "jane@example.com", "address": "1 Main St"}


class TestWebInterface(TestCase):
    """Sign-in, roles and the pages behind them"""

    # pylint: disable=too-many-public-methods

    @classmethod
    def setUpClass(cls):
        app.config["TESTING"] = True
        app.config["SQLALCHEMY_DATABASE_URI"] = DATABASE_URI
        init_db(app)
        talisman.force_https = False

    def setUp(self):
        self.saved = {key: app.config.get(key) for key in ("AUTH_REQUIRED", "SESSION_COOKIE_SECURE")}
        app.config["AUTH_REQUIRED"] = True
        app.config["SESSION_COOKIE_SECURE"] = False
        for table in (Account, User, AuditEvent):
            db.session.query(table).delete()
        db.session.commit()
        failures.clear()
        self.client = app.test_client()

    def tearDown(self):
        app.config.update(self.saved)
        db.session.remove()

    def _setup_admin(self):
        response = self.client.post("/api/setup", json={"username": "boss", "password": PASSWORD})
        self.assertEqual(response.status_code, status.HTTP_201_CREATED)
        return {"X-CSRF-Token": response.get_json()["csrf"]}

    def _viewer(self, admin_headers):
        body = {"username": "reader", "password": PASSWORD, "role": "viewer"}
        response = self.client.post("/api/users", json=body, headers=admin_headers)
        self.assertEqual(response.status_code, status.HTTP_201_CREATED)
        client = app.test_client()
        response = client.post("/api/login", json={"username": "reader", "password": PASSWORD})
        self.assertEqual(response.status_code, status.HTTP_200_OK)
        return client, {"X-CSRF-Token": response.get_json()["csrf"]}

    def test_page_and_session(self):
        """It should serve the page and report that setup is needed"""
        response = self.client.get("/ui")
        self.assertIn(b"Accounts Desk", response.data)
        response.close()
        self.assertTrue(self.client.get("/api/session").get_json()["setup_needed"])

    def test_accounts_need_sign_in(self):
        """It should refuse the accounts API without a session"""
        self.assertEqual(self.client.get("/accounts").status_code, status.HTTP_401_UNAUTHORIZED)
        self.assertEqual(self.client.post("/accounts", json=ACCOUNT).status_code, status.HTTP_401_UNAUTHORIZED)
        self.assertEqual(self.client.get("/health").status_code, status.HTTP_200_OK)

    def test_setup_only_once(self):
        """It should allow setup only while there are no users"""
        self._setup_admin()
        response = app.test_client().post("/api/setup", json={"username": "second", "password": PASSWORD})
        self.assertEqual(response.status_code, status.HTTP_403_FORBIDDEN)

    def test_admin_changes_need_csrf(self):
        """It should require the CSRF token for changes and log them"""
        headers = self._setup_admin()
        self.assertEqual(self.client.post("/accounts", json=ACCOUNT).status_code, status.HTTP_403_FORBIDDEN)
        created = self.client.post("/accounts", json=ACCOUNT, headers=headers)
        self.assertEqual(created.status_code, status.HTTP_201_CREATED)
        url = f"/accounts/{created.get_json()['id']}"
        self.assertEqual(self.client.put(url, json=ACCOUNT, headers=headers).status_code, status.HTTP_200_OK)
        self.assertEqual(self.client.delete(url, headers=headers).status_code, status.HTTP_204_NO_CONTENT)
        self.client.delete(url, headers=headers)  # nothing left, so nothing to log
        actions = [event["action"] for event in self.client.get("/api/activity").get_json()["events"]]
        self.assertEqual(actions, ["deleted", "updated", "created", "setup"])

    def test_viewer_is_read_only(self):
        """It should let a viewer read but not change or manage users"""
        client, headers = self._viewer(self._setup_admin())
        self.assertEqual(client.get("/accounts").status_code, status.HTTP_200_OK)
        response = client.post("/accounts", json=ACCOUNT, headers=headers)
        self.assertEqual(response.status_code, status.HTTP_403_FORBIDDEN)
        self.assertEqual(client.get("/api/users").status_code, status.HTTP_403_FORBIDDEN)

    def test_removed_user_loses_access(self):
        """It should end access as soon as a user is removed"""
        headers = self._setup_admin()
        client, _ = self._viewer(headers)
        users = self.client.get("/api/users").get_json()["users"]
        ids = {user["username"]: user["id"] for user in users}
        response = self.client.delete(f"/api/users/{ids['boss']}", headers=headers)
        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        response = self.client.delete(f"/api/users/{ids['reader']}", headers=headers)
        self.assertEqual(response.status_code, status.HTTP_204_NO_CONTENT)
        self.assertEqual(client.get("/accounts").status_code, status.HTTP_401_UNAUTHORIZED)

    def test_new_user_validation(self):
        """It should reject weak or duplicate users and bad requests"""
        headers = self._setup_admin()
        for body, code in (
            ({"username": "x", "password": PASSWORD}, status.HTTP_400_BAD_REQUEST),
            ({"username": "short", "password": "abc"}, status.HTTP_400_BAD_REQUEST),
            ({"username": "odd", "password": PASSWORD, "role": "root"}, status.HTTP_400_BAD_REQUEST),
            ({"username": "boss", "password": PASSWORD}, status.HTTP_409_CONFLICT),
            (["not", "an", "object"], status.HTTP_400_BAD_REQUEST),
        ):
            self.assertEqual(self.client.post("/api/users", json=body, headers=headers).status_code, code)
        response = self.client.post("/api/users", data="x", headers=headers)
        self.assertEqual(response.status_code, status.HTTP_415_UNSUPPORTED_MEDIA_TYPE)

    def test_login_lockout_and_logout(self):
        """It should pause after repeated failures and end the session on sign-out"""
        headers = self._setup_admin()
        self.assertEqual(self.client.post("/api/logout", headers=headers).status_code, status.HTTP_204_NO_CONTENT)
        self.assertEqual(self.client.get("/accounts").status_code, status.HTTP_401_UNAUTHORIZED)
        wrong = {"username": "boss", "password": "not-the-password"}
        for _ in range(MAX_FAILURES):
            self.assertEqual(self.client.post("/api/login", json=wrong).status_code, status.HTTP_401_UNAUTHORIZED)
        response = self.client.post("/api/login", json={"username": "boss", "password": PASSWORD})
        self.assertEqual(response.status_code, status.HTTP_429_TOO_MANY_REQUESTS)

    def test_sign_in_switched_off(self):
        """It should keep the API open and hide sign-in routes when auth is off"""
        app.config["AUTH_REQUIRED"] = False
        self.assertEqual(self.client.get("/accounts").status_code, status.HTTP_200_OK)
        self.assertEqual(self.client.get("/api/session").get_json()["user"]["username"], "guest")
        self.assertEqual(self.client.get("/api/users").status_code, status.HTTP_404_NOT_FOUND)
        self.assertEqual(self.client.get("/api/activity").status_code, status.HTTP_200_OK)

    def test_change_password(self):
        """It should change the password and end the user's other sessions"""
        headers = self._setup_admin()
        other = app.test_client()
        other.post("/api/login", json={"username": "boss", "password": PASSWORD})
        wrong = {"current": "nope", "password": PASSWORD + "new"}
        self.assertEqual(self.client.post("/api/password", json=wrong, headers=headers).status_code, 400)
        short = {"current": PASSWORD, "password": "abc"}
        self.assertEqual(self.client.post("/api/password", json=short, headers=headers).status_code, 400)
        good = {"current": PASSWORD, "password": PASSWORD + "new"}
        response = self.client.post("/api/password", json=good, headers=headers)
        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertEqual(self.client.get("/accounts").status_code, status.HTTP_200_OK)
        self.assertEqual(other.get("/accounts").status_code, status.HTTP_401_UNAUTHORIZED)

    def test_activity_for_one_account(self):
        """It should list only the events of the account asked for"""
        headers = self._setup_admin()
        first = self.client.post("/accounts", json=ACCOUNT, headers=headers).get_json()["id"]
        self.client.post("/accounts", json=ACCOUNT, headers=headers)
        events = self.client.get(f"/api/activity?account={first}").get_json()["events"]
        self.assertEqual([event["action"] for event in events], ["created"])
