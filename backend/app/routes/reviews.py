from fastapi import APIRouter
from fastapi.responses import JSONResponse

from ..dependencies import StoreDep
from ..schemas import Review, ReviewCreate

router = APIRouter(prefix="/reviews", tags=["reviews"])


@router.get("", response_model=list[Review])
def list_reviews(store: StoreDep):
    return store.list_reviews()


@router.post("", response_model=Review, status_code=201)
def create_review(request: ReviewCreate, store: StoreDep):
    return store.add_review(request)


@router.get("/export")
def export_reviews(store: StoreDep):
    return JSONResponse(
        store.export_reviews(), headers={"Content-Disposition": 'attachment; filename="review.json"'}
    )


@router.delete("/{review_id}", status_code=204)
def delete_review(review_id: str, store: StoreDep) -> None:
    store.delete_review(review_id)
