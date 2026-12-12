import os
from pathlib import Path
from dotenv import load_dotenv

BASE_DIR = Path(__file__).resolve().parent.parent
load_dotenv(BASE_DIR / ".env")
DEBUG = os.getenv("DJANGO_DEBUG", "1") == "1"
SECRET_KEY = os.getenv(
    "DJANGO_SECRET_KEY", "local-development-only-change-before-deployment"
)
if not DEBUG and SECRET_KEY.startswith("local-development"):
    raise RuntimeError("Set DJANGO_SECRET_KEY outside development")
ALLOWED_HOSTS = os.getenv("DJANGO_ALLOWED_HOSTS", "localhost,127.0.0.1").split(",")
INSTALLED_APPS = [
    "django.contrib.admin",
    "django.contrib.auth",
    "django.contrib.contenttypes",
    "django.contrib.gis",
    "django.contrib.sessions",
    "django.contrib.messages",
    "django.contrib.staticfiles",
    "corsheaders",
    "rest_framework",
    "rest_framework.authtoken",
    "apps.accounts",
    "apps.core",
    "apps.establishments",
    "apps.inspections",
    "apps.integrations",
]
MIDDLEWARE = [
    "django.middleware.security.SecurityMiddleware",
    "whitenoise.middleware.WhiteNoiseMiddleware",
    "corsheaders.middleware.CorsMiddleware",
    "django.contrib.sessions.middleware.SessionMiddleware",
    "django.middleware.common.CommonMiddleware",
    "django.middleware.csrf.CsrfViewMiddleware",
    "django.contrib.auth.middleware.AuthenticationMiddleware",
    "django.contrib.messages.middleware.MessageMiddleware",
    "apps.accounts.security.AuditMiddleware",
    "django.middleware.clickjacking.XFrameOptionsMiddleware",
]
ROOT_URLCONF = "config.urls"
TEMPLATES = [
    {
        "BACKEND": "django.template.backends.django.DjangoTemplates",
        "DIRS": [],
        "APP_DIRS": True,
        "OPTIONS": {
            "context_processors": [
                "django.template.context_processors.request",
                "django.contrib.auth.context_processors.auth",
                "django.contrib.messages.context_processors.messages",
            ]
        },
    }
]
WSGI_APPLICATION = "config.wsgi.application"
if os.getenv("POSTGRES_DB"):
    DATABASES = {
        "default": {
            "ENGINE": "django.contrib.gis.db.backends.postgis",
            "NAME": os.environ["POSTGRES_DB"],
            "USER": os.getenv("POSTGRES_USER", "mandi"),
            "PASSWORD": os.getenv("POSTGRES_PASSWORD", ""),
            "HOST": os.getenv("POSTGRES_HOST", "127.0.0.1"),
            "PORT": os.getenv("POSTGRES_PORT", "5432"),
        }
    }
else:
    raise RuntimeError("PostGIS configuration is required; set POSTGRES_DB and POSTGRES_HOST")
AUTH_USER_MODEL = "accounts.User"
AUTH_PASSWORD_VALIDATORS = [
    {
        "NAME": "django.contrib.auth.password_validation.UserAttributeSimilarityValidator"
    },
    {"NAME": "django.contrib.auth.password_validation.MinimumLengthValidator"},
    {"NAME": "django.contrib.auth.password_validation.CommonPasswordValidator"},
    {"NAME": "django.contrib.auth.password_validation.NumericPasswordValidator"},
]
LANGUAGE_CODE = "en-us"
TIME_ZONE = "Asia/Kabul"
USE_I18N = True
USE_TZ = True
STATIC_URL = "static/"
MEDIA_URL = "/media/"
MEDIA_ROOT = BASE_DIR / "media"
DEFAULT_AUTO_FIELD = "django.db.models.BigAutoField"
CORS_ALLOWED_ORIGINS = os.getenv(
    "CORS_ALLOWED_ORIGINS", "http://localhost:5174,http://127.0.0.1:5174"
).split(",")
REST_FRAMEWORK = {
    "DEFAULT_AUTHENTICATION_CLASSES": [
        "apps.accounts.security.SessionAuthentication"
    ],
    "DEFAULT_PERMISSION_CLASSES": ["rest_framework.permissions.IsAuthenticated"],
    "DEFAULT_PAGINATION_CLASS": "rest_framework.pagination.PageNumberPagination",
    "PAGE_SIZE": 25,
    "DEFAULT_THROTTLE_RATES": {"login": "10/min"},
}
LOGGING = {
    "version": 1,
    "disable_existing_loggers": False,
    "handlers": {"console": {"class": "logging.StreamHandler"}},
    "root": {"handlers": ["console"], "level": "INFO"},
}

# Licensing credentials stay on the backend.
LICENSING_BASE_URL = os.getenv("LICENSING_BASE_URL", "")
LICENSING_REGISTRATION_API_KEY = os.getenv("LICENSING_REGISTRATION_API_KEY", "")
LICENSING_TIMEOUT = float(os.getenv("LICENSING_TIMEOUT", "15"))

# Survey registration credentials stay on the backend. The key must match the
# Survey deployment's REGISTRATION_INTEGRATION_API_KEY.
SURVEY_BASE_URL = os.getenv("SURVEY_BASE_URL", "")
SURVEY_REGISTRATION_API_KEY = os.getenv("SURVEY_REGISTRATION_API_KEY", "")
SURVEY_TIMEOUT = float(os.getenv("SURVEY_TIMEOUT", "15"))

# Collection services remain optional: Mandi starts and serves records during outages.
COLLECTION_PROVIDER = os.getenv("COLLECTION_PROVIDER", "odk")
ODK_BASE_URL = os.getenv("ODK_BASE_URL", "http://central-service:8383")
ODK_PUBLIC_URL = os.getenv("ODK_PUBLIC_URL", "")
ODK_PROJECT_ID = os.getenv("ODK_PROJECT_ID", "1")
ODK_EMAIL = os.getenv("ODK_EMAIL", "")
ODK_PASSWORD = os.getenv("ODK_PASSWORD", "")
ODK_TIMEOUT = float(os.getenv("ODK_TIMEOUT", "90"))
ODK_ENTITY_LIST = os.getenv("ODK_ENTITY_LIST", "establishments").strip()
ODK_ENTITY_BATCH_SIZE = int(os.getenv("ODK_ENTITY_BATCH_SIZE", "250"))
# Collect uploads finalized forms as soon as connectivity returns.
# One of: off, wifi_only, cellular_only, wifi_and_cellular.
ODK_AUTOSEND = os.getenv("ODK_AUTOSEND", "wifi_and_cellular").strip()
# When 1, the access QR hides the auto-send switch so collectors cannot disable it.
ODK_AUTOSEND_LOCKED = os.getenv("ODK_AUTOSEND_LOCKED", "0").strip() in ("1", "true", "yes")
ENTITY_SYNC_INTERVAL = int(os.getenv("ENTITY_SYNC_INTERVAL", "300"))
STATIC_ROOT = BASE_DIR / "staticfiles"
SECURE_PROXY_SSL_HEADER = ("HTTP_X_FORWARDED_PROTO", "https")
CSRF_TRUSTED_ORIGINS = os.getenv("CSRF_TRUSTED_ORIGINS", "").split(",") if os.getenv("CSRF_TRUSTED_ORIGINS") else []
_secure_cookies = os.getenv("DJANGO_SECURE_COOKIES", "").strip()
SESSION_COOKIE_SECURE = (not DEBUG) if not _secure_cookies else _secure_cookies == "1"
CSRF_COOKIE_SECURE = SESSION_COOKIE_SECURE
SECURE_CONTENT_TYPE_NOSNIFF = True

SECURE_HSTS_SECONDS = 31536000 if not DEBUG else 0
# On a LAN-only address the front proxy terminates TLS, so HTTP access must be
# allowed unless the deployment explicitly requires redirects.
_secure_redirect = os.getenv("DJANGO_SECURE_SSL_REDIRECT", "").strip()
SECURE_SSL_REDIRECT = (not DEBUG) if not _secure_redirect else _secure_redirect == "1"
SECURE_REDIRECT_EXEMPT = [r"^api/health/$"]

COLLECTION_PROJECT_ID = os.getenv("COLLECTION_PROJECT_ID", ODK_PROJECT_ID)

# Licensing registry (the single external application registry).
LICENSING_SYNC_ENABLED = os.getenv("LICENSING_SYNC_ENABLED", "1") == "1" and bool(
    os.getenv("LICENSING_BASE_URL") and os.getenv("LICENSING_REGISTRATION_API_KEY")
)
LICENSING_SYNC_INTERVAL = int(os.getenv("LICENSING_SYNC_INTERVAL", "60"))
LICENSING_SYNC_PAGE_SIZE = int(os.getenv("LICENSING_SYNC_PAGE_SIZE", "50"))

# Survey registrations are a second direct registry, limited to pharmacies and
# wholesalers. Survey may contain businesses that Licensing does not.
SURVEY_SYNC_ENABLED = os.getenv("SURVEY_SYNC_ENABLED", "1") == "1" and bool(
    os.getenv("SURVEY_BASE_URL") and os.getenv("SURVEY_REGISTRATION_API_KEY")
)
SURVEY_SYNC_INTERVAL = int(os.getenv("SURVEY_SYNC_INTERVAL", "300"))
SURVEY_SYNC_PAGE_SIZE = int(os.getenv("SURVEY_SYNC_PAGE_SIZE", "50"))
API_SESSION_SECONDS = int(os.getenv("API_SESSION_SECONDS", "28800"))
REQUIRE_ADMIN_MFA = os.getenv("REQUIRE_ADMIN_MFA", "1" if os.getenv("ENVIRONMENT") == "production" else "0") == "1"
SESSION_COOKIE_AGE = API_SESSION_SECONDS
