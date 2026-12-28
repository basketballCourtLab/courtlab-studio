from fastapi import APIRouter

from ..dependencies import FiltersDep, StoreDep
from ..schemas import EventsResponse, StatsSummary

router = APIRouter(prefix="/stats", tags=["stats"])


@router.get("/summary", response_model=StatsSummary)
def summary(store: StoreDep, filters: FiltersDep):
    return store.stats_summary(filters)


@router.get("/events", response_model=EventsResponse)
def events(store: StoreDep, filters: FiltersDep):
    return store.event_points(filters)
