"""
Web interface for the Accounts service: sign-in, roles, activity log and the UI

The REST API in ``service.routes`` is unchanged. Importing this package adds the
extra tables, the sign-in guard and the ``/ui`` and ``/api`` routes.
"""
from service.web import models, auth, views  # noqa: F401
