from fastapi import APIRouter, HTTPException
from pydantic import ValidationError

from ..dependencies import StoreDep
from ..schemas import Job, JobCreate, JobDetail

router = APIRouter(prefix="/jobs", tags=["jobs"])

MAX_REPORTED_ERRORS = 10


@router.post("", response_model=Job, status_code=201)
def create_job(request: JobCreate, store: StoreDep):
    try:
        return store.create_job(request)
    except ValidationError as exc:
        # Report locations only: echoing the input would return the whole upload.
        errors = [
            {"loc": ["body", "payload", *e["loc"]], "msg": e["msg"], "type": e["type"]}
            for e in exc.errors(include_url=False, include_context=False, include_input=False)
        ]
        raise HTTPException(422, detail=errors[:MAX_REPORTED_ERRORS]) from exc


@router.get("", response_model=list[Job])
def list_jobs(store: StoreDep):
    return store.list_jobs()


@router.get("/{job_id}", response_model=JobDetail)
def get_job(job_id: str, store: StoreDep):
    return store.job_detail(job_id)
