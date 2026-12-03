"""Bounded map summaries computed in the database, without loading identity rows."""
import math

from django.db.models import Avg, BigIntegerField, Count, F, Max, Min, Value
from django.db.models.functions import Cast, Floor, Greatest, Least, Ln, Radians, Tan


POINT_ZOOM = 13
MAX_POINT_RESULTS = 2500
MAX_CLUSTER_RESULTS = 1024
MERCATOR_LATITUDE = 85.0511287798066


def _mercator_y(latitude):
    latitude = max(-MERCATOR_LATITUDE, min(MERCATOR_LATITUDE, latitude))
    return (1 - math.asinh(math.tan(math.radians(latitude))) / math.pi) / 2


def cluster_grid_size(viewport):
    # MapLibre uses 512px world tiles: eight cells per tile are about 64px.
    size = 8 * 2 ** math.floor(viewport["zoom"])
    width = viewport["east"] - viewport["west"]
    if width < 0:
        width += 360
    width /= 360
    height = _mercator_y(viewport["south"]) - _mercator_y(viewport["north"])
    # Also bound atypical requests (e.g. world bounds at street zoom). Coarsen
    # the grid instead of truncating cells and losing part of the total.
    while (math.ceil(width * size) + 2) * (math.ceil(height * size) + 2) > MAX_CLUSTER_RESULTS:
        size //= 2
    return max(1, size)


def map_clusters(queryset, viewport):
    size = cluster_grid_size(viewport)
    longitude = F("longitude")
    latitude = F("latitude")
    # Clamp only the projection, retaining the actual coordinates in summaries.
    projected_latitude = Greatest(Value(-MERCATOR_LATITUDE), Least(latitude, Value(MERCATOR_LATITUDE)))
    mercator_y = (1.0 - Ln(Tan(Radians(projected_latitude) / 2.0 + math.pi / 4.0)) / math.pi) / 2.0
    cells = (
        queryset.order_by()
        .annotate(
            cell_x=Cast(Floor((longitude + 180.0) / 360.0 * size), BigIntegerField()),
            cell_y=Cast(Floor(mercator_y * size), BigIntegerField()),
        )
        .values("cell_x", "cell_y")
        .annotate(
            count=Count("pk"), center_longitude=Avg(longitude), center_latitude=Avg(latitude),
            west=Min(longitude), east=Max(longitude), south=Min(latitude), north=Max(latitude),
        )
        .order_by("cell_x", "cell_y")
    )
    return [
        {
            "id": f"{size}:{cell['cell_x']}:{cell['cell_y']}",
            "count": cell["count"],
            "longitude": cell["center_longitude"], "latitude": cell["center_latitude"],
            "west": cell["west"], "south": cell["south"],
            "east": cell["east"], "north": cell["north"],
        }
        for cell in cells
    ]
