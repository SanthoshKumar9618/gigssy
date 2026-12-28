"""Builds the maps module from the settings."""

from __future__ import annotations

from typing import TYPE_CHECKING

from gigssy.modules.maps.application.use_cases import (
    GeocodingProvider,
    JobDestination,
    JobMap,
    JobMapReader,
    MapsServices,
    MapUsage,
    NoGeocoding,
    NoRouting,
    RoutingProvider,
    WorkerAreas,
)
from gigssy.modules.maps.infra.allowance import ProviderAllowance
from gigssy.modules.maps.infra.postgres import SqlWorkerCounts
from gigssy.shared.meta_cache import SharedCache

if TYPE_CHECKING:
    from sqlalchemy.orm import Session, sessionmaker

    from gigssy.config import Settings


def build_maps(
    settings: Settings,
    session_factory: sessionmaker[Session],
    notice_version: str,
    jobs: JobMapReader,
    destination: JobDestination | None = None,
) -> MapsServices:
    """``notice_version``: only workers who accepted this privacy notice are counted."""
    cache = SharedCache(settings.redis_url) if settings.redis_url else None
    allowance = ProviderAllowance.in_redis(
        settings.redis_url, settings.graphhopper_max_rps, settings.graphhopper_daily_credits
    )
    geocoder: GeocodingProvider = NoGeocoding()
    if settings.map_geocoding_provider == "graphhopper":
        from gigssy.modules.maps.infra.graphhopper import GraphHopperGeocoder

        geocoder = GraphHopperGeocoder(
            settings.graphhopper_api_key,
            allowance=allowance,
            cache=cache,
            cache_ttl=settings.map_provider_cache_ttl,
        )
    router: RoutingProvider = NoRouting()
    if settings.map_routing_provider == "graphhopper":
        from gigssy.modules.maps.infra.graphhopper import GraphHopperRouter

        router = GraphHopperRouter(settings.graphhopper_api_key, allowance=allowance)
    workers = WorkerAreas(
        SqlWorkerCounts(session_factory, notice_version),
        cache,
    )
    usage = MapUsage(
        search_on=settings.map_geocoding_provider != "none",
        routes_on=settings.map_routing_provider != "none",
        today=allowance.today,
        refused=allowance.refused,
    )
    return MapsServices(geocoder, workers, JobMap(jobs), router, destination, usage=usage)
