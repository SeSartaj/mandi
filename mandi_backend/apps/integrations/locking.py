from functools import wraps
from django.db import connection


def serialized_collection_sync(function):
    @wraps(function)
    def wrapped(*args, **kwargs):
        if connection.vendor != "postgresql":
            return function(*args, **kwargs)
        with connection.cursor() as cursor:
            cursor.execute("SELECT pg_try_advisory_lock(827341)")
            acquired = cursor.fetchone()[0]
        if not acquired:
            return {"fetched": 0, "created": 0, "updated": 0, "skipped": 0, "busy": True}
        try:
            return function(*args, **kwargs)
        finally:
            with connection.cursor() as cursor:
                cursor.execute("SELECT pg_advisory_unlock(827341)")
    return wrapped
