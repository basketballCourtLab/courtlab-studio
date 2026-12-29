from typing import Annotated

from fastapi import APIRouter, Query

from ..dependencies import FiltersDep, StoreDep
from ..schemas import FilterOptions, Health, SceneDetail, SceneList, SimilarResponse, SortBy
from ..store import summarize

router = APIRouter(tags=["scenes"])


@router.get("/health", response_model=Health)
def health(store: StoreDep):
    info = store.dataset_info
    return {
        "status": "ok",
        "dataset_source": info.get("source") or store.data_file.name,
        "is_synthetic": info.get("is_synthetic", False),
        "model_name": info.get("model_name"),
        "model_checkpoint": info.get("model_checkpoint"),
        "scene_count": len(store.scenes),
        "job_count": len(store.list_jobs()),
        "review_count": len(store.list_reviews()),
        "benchmark": info.get("benchmark") or {},
        "caveat": info.get("caveat"),
        "read_only": store.settings.read_only,
    }


@router.get("/filters", response_model=FilterOptions)
def filters(store: StoreDep, job_id: str | None = None):
    return store.filter_options(job_id)


@router.get("/scenes", response_model=SceneList)
def list_scenes(
    store: StoreDep,
    filters: FiltersDep,
    sort_by: SortBy = "default",
    limit: Annotated[int, Query(ge=1, le=300)] = 50,
    offset: Annotated[int, Query(ge=0)] = 0,
):
    scenes = store.list_scenes(filters, sort_by)
    return {"total": len(scenes), "items": [summarize(s) for s in scenes[offset : offset + limit]]}


# Must precede the detail route: `{scene_id:path}` would otherwise swallow "/similar".
@router.get("/scenes/{scene_id:path}/similar", response_model=SimilarResponse)
def similar_scenes(
    scene_id: str,
    store: StoreDep,
    job_id: str | None = None,
    top_k: Annotated[int, Query(ge=1, le=5)] = 3,
    prefer_contrast: bool = True,
):
    return {"query_scene_id": scene_id, "matches": store.similar(scene_id, job_id, top_k, prefer_contrast)}


@router.get("/scenes/{scene_id:path}", response_model=SceneDetail)
def get_scene(scene_id: str, store: StoreDep, job_id: str | None = None):
    return store.get_scene(scene_id, job_id)
