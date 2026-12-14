"""
Global Configuration for Application
"""
import os
import logging

# Get configuration from environment
DATABASE_URI = os.getenv(
    "DATABASE_URI", "postgresql://postgres:postgres@localhost:5432/postgres"
)

# Configure SQLAlchemy
SQLALCHEMY_DATABASE_URI = DATABASE_URI
SQLALCHEMY_TRACK_MODIFICATIONS = False

# Secret for session management
SECRET_KEY = os.getenv("SECRET_KEY", "sup3r-s3cr3t")
LOGGING_LEVEL = logging.INFO


def _flag(name, default):
    """Reads a true/false environment variable"""
    return os.getenv(name, default).strip().lower() in ("1", "true", "yes", "on")


# Require a signed-in user for /accounts (off by default, as in the course)
AUTH_REQUIRED = _flag("AUTH_REQUIRED", "false")
# Redirect HTTP to HTTPS; turn off only for local development
FORCE_HTTPS = _flag("FORCE_HTTPS", "true")
