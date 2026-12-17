"""Multimodal Food Scanner APIs (6-stage pipeline, 8 scan modes, crops, async jobs, correction loop)."""

from typing import Any

import anyio
from bson import ObjectId
from fastapi import (
    APIRouter,
    BackgroundTasks,
    Depends,
    File,
    Form,
    HTTPException,
    Query,
    Response,
    UploadFile,
    status,
)
from pydantic import BaseModel, Field
from pymongo.asynchronous.database import AsyncDatabase

from app.ai.matcher import enrich_vision_output_with_nutrition
from app.ai.vision import _log_scan_event, get_active_ai_config, run_food_vision_analysis
from app.auth.dependencies import get_current_user
from app.core.config import get_settings
from app.core.sanitize import sanitize_sensitive_text
from app.database.collections import Collections
from app.database.mongodb import get_database, run_with_optional_transaction
from app.integrations.storage import (
    StorageService,
    crop_image_region,
    read_upload_bounded,
    validate_and_inspect_image,
)
from app.models.common import parse_object_id, serialize_doc, today_utc_str, utc_now
from app.nutrition.engine import aggregate_nutrition_snapshots, calculate_food_item_nutrition
from app.schemas.common import MessageResponse
from app.services.daily_summary_service import recompute_daily_summary

router = APIRouter(prefix="/scans", tags=["Food Scanner"])


class ScanAnalyzeBody(BaseModel):
    scan_id: str
    scan_mode: str = "smart_plate"
    hint_text: str | None = None
    async_job: bool = False


class ScanItemEdit(BaseModel):
    food_id: str | None = None
    detected_name: str
    estimated_grams: float = Field(gt=0, le=5000)
    preparation_method: str = "mixed_dish"
    cooking_style: str | None = None
    confidence: float = Field(default=1.0, ge=0.0, le=1.0)
    bbox_normalized: list[float] | None = None
    suggest_alias: str | None = None


class ScanPatchRequest(BaseModel):
    meal_name_guess: str | None = None
    items: list[ScanItemEdit] = Field(min_length=1)


class ScanConfirmRequest(BaseModel):
    meal_type: str = Field(pattern="^(breakfast|lunch|dinner|snacks)$")
    meal_name: str = Field(min_length=1, max_length=160)
    date_str: str | None = Field(default=None, pattern=r"^\d{4}-\d{2}-\d{2}$")
    notes: str | None = Field(default=None, max_length=500)
    items: list[ScanItemEdit] | None = None


class ScanReportRequest(BaseModel):
    reason: str = Field(min_length=5, max_length=500)


async def _rebuild_scan_items_from_edits(
    db: AsyncDatabase,
    edits: list[ScanItemEdit],
) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    rebuilt: list[dict[str, Any]] = []
    snaps: list[dict[str, Any]] = []

    for ed in edits:
        food_doc = None
        if ed.food_id:
            fid = parse_object_id(ed.food_id, "food_id")
            food_doc = await db[Collections.FOODS].find_one({"_id": fid})
            if not food_doc:
                raise HTTPException(
                    status_code=status.HTTP_404_NOT_FOUND,
                    detail=f"Referenced food '{ed.food_id}' not found.",
                )

        if food_doc is not None:
            nutrition_preview = calculate_food_item_nutrition(food_doc, ed.estimated_grams)
            snaps.append(nutrition_preview)
            rebuilt.append(
                {
                    "detected_name": ed.detected_name,
                    "confidence": ed.confidence,
                    "estimated_grams": round(ed.estimated_grams, 1),
                    "weight_range_g": [round(ed.estimated_grams * 0.9, 1), round(ed.estimated_grams * 1.1, 1)],
                    "serving_unit_estimate": f"{round(ed.estimated_grams)} g",
                    "preparation_method": ed.preparation_method,
                    "cooking_style": ed.cooking_style or ed.preparation_method,
                    "visible_ingredients": [],
                    "hidden_ingredient_risks": [],
                    "sauces_toppings_garnishes": [],
                    "ingredient_candidates": [],
                    "reasoning": "User verified food assignment",
                    "search_terms": [ed.detected_name],
                    "uncertainties": [],
                    "clarification_question": None,
                    "bbox_normalized": ed.bbox_normalized,
                    "match_status": "matched",
                    "food_id": str(food_doc["_id"]),
                    "matched_food_name": food_doc["name"],
                    "source": food_doc.get("source", "ADMIN_CURATED"),
                    "external_source_id": food_doc.get("external_source_id"),
                    "data_version": food_doc.get("data_version", "1.0"),
                    "nutrition_preview": nutrition_preview,
                    "alternative_matches": [],
                }
            )
        else:
            rebuilt.append(
                {
                    "detected_name": ed.detected_name,
                    "confidence": ed.confidence,
                    "estimated_grams": round(ed.estimated_grams, 1),
                    "weight_range_g": [round(ed.estimated_grams * 0.85, 1), round(ed.estimated_grams * 1.15, 1)],
                    "serving_unit_estimate": f"{round(ed.estimated_grams)} g",
                    "preparation_method": ed.preparation_method,
                    "cooking_style": ed.cooking_style or ed.preparation_method,
                    "visible_ingredients": [],
                    "hidden_ingredient_risks": [],
                    "sauces_toppings_garnishes": [],
                    "ingredient_candidates": [],
                    "reasoning": "",
                    "search_terms": [ed.detected_name],
                    "uncertainties": ["No database food assigned yet."],
                    "clarification_question": "Search and assign a verified food item.",
                    "bbox_normalized": ed.bbox_normalized,
                    "match_status": "unmatched",
                    "food_id": None,
                    "matched_food_name": None,
                    "source": None,
                    "external_source_id": None,
                    "data_version": None,
                    "nutrition_preview": None,
                    "alternative_matches": [],
                }
            )

    total_preview = aggregate_nutrition_snapshots(snaps)
    return rebuilt, total_preview


async def _execute_scan_analysis(
    db: AsyncDatabase,
    scan_doc: dict[str, Any],
    image_docs: list[dict[str, Any]],
    image_payloads: list[tuple[bytes, str]],
    filename: str | None,
    hint_text: str | None,
    scan_mode: str,
) -> dict[str, Any]:
    scan_id = scan_doc["_id"]
    user_id = scan_doc["user_id"]
    await db[Collections.FOOD_SCANS].update_one(
        {"_id": scan_id}, {"$set": {"status": "analyzing", "scan_mode": scan_mode, "updated_at": utc_now()}}
    )

    try:
        result = await run_food_vision_analysis(
            db=db,
            scan_id=scan_id,
            user_id=user_id,
            images=image_payloads,
            sha256_primary=image_docs[0]["sha256"],
            scan_mode=scan_mode,
            filename=filename,
            hint_text=hint_text,
        )
    except Exception as exc:
        safe_err = sanitize_sensitive_text(exc, 300)
        await db[Collections.FOOD_SCANS].update_one(
            {"_id": scan_id},
            {
                "$set": {
                    "status": "failed",
                    "admin_review_status": "pending",
                    "warnings": [f"AI analysis encountered an unexpected error: {safe_err}"],
                    "updated_at": utc_now(),
                }
            },
        )
        updated = await db[Collections.FOOD_SCANS].find_one({"_id": scan_id})
        return {"scan": updated, "total_nutrition_preview": aggregate_nutrition_snapshots([])}

    now = utc_now()
    if not result["succeeded"]:
        safe_err = sanitize_sensitive_text(result.get("error", "Unknown provider error"), 300)
        await db[Collections.FOOD_SCANS].update_one(
            {"_id": scan_id},
            {
                "$set": {
                    "status": "failed",
                    "admin_review_status": "pending",
                    "segmentation": result.get("segmentation"),
                    "warnings": [
                        f"AI analysis failed: {safe_err}. "
                        "You can manually search and assign foods below."
                    ],
                    "updated_at": now,
                }
            },
        )
        updated = await db[Collections.FOOD_SCANS].find_one({"_id": scan_id})
        return {"scan": updated, "total_nutrition_preview": aggregate_nutrition_snapshots([])}

    enriched = await enrich_vision_output_with_nutrition(
        db=db,
        vision_output=result["output"],
        config=result["config"],
        user_id=user_id,
    )
    snaps = [item["nutrition_preview"] for item in enriched["detected_items"] if item.get("nutrition_preview")]
    total_preview = aggregate_nutrition_snapshots(snaps)

    quality_warnings = []
    for img_doc in image_docs:
        quality_warnings.extend((img_doc.get("quality") or {}).get("warnings") or [])
    merged_warnings = list(dict.fromkeys(quality_warnings + enriched["warnings"]))

    await db[Collections.FOOD_SCANS].update_one(
        {"_id": scan_id},
        {
            "$set": {
                "ai_analysis_id": result["analysis_doc"]["_id"],
                "status": enriched["status"],
                "scan_mode": scan_mode,
                "meal_name_guess": enriched["meal_name_guess"],
                "cuisine_guess": enriched["cuisine_guess"],
                "plate_type": enriched["plate_type"],
                "detected_items": enriched["detected_items"],
                "clarification_questions": enriched["clarification_questions"],
                "ocr_label_data": enriched["ocr_label_data"],
                "comparison_summary": enriched["comparison_summary"],
                "segmentation": result.get("segmentation"),
                "cache_hit": result.get("cache_hit", False),
                "overall_confidence": enriched["overall_confidence"],
                "warnings": merged_warnings,
                "admin_review_status": enriched["admin_review_status"],
                "total_nutrition_preview": total_preview,
                "updated_at": now,
            }
        },
    )
    for img_doc in image_docs:
        await db[Collections.FOOD_IMAGES].update_one(
            {"_id": img_doc["_id"]},
            {"$set": {"processing_status": "scanned"}},
        )
    updated = await db[Collections.FOOD_SCANS].find_one({"_id": scan_id})
    return {"scan": updated, "total_nutrition_preview": total_preview}


async def _store_uploaded_files(
    db: AsyncDatabase,
    uid: ObjectId,
    scan_id: ObjectId,
    uploads: list[UploadFile],
    max_size_bytes: int,
) -> tuple[list[dict[str, Any]], list[tuple[bytes, str]]]:
    storage = StorageService()
    image_docs: list[dict[str, Any]] = []
    payloads: list[tuple[bytes, str]] = []
    now = utc_now()

    for idx, uf in enumerate(uploads[:4]):
        raw = await read_upload_bounded(uf, max_size_bytes, "Scan image")
        processed_bytes, meta = validate_and_inspect_image(raw, uf.content_type, max_size_bytes=max_size_bytes)
        stored = await storage.upload_private_image(str(uid), processed_bytes, meta)
        image_id = ObjectId()
        img_doc = {
            "_id": image_id,
            "user_id": uid,
            "meal_id": None,
            "scan_id": scan_id,
            "angle_index": idx,
            "storage_provider": stored["storage_provider"],
            "storage_key": stored["storage_key"],
            "private_url": stored["private_url"],
            "original_filename": uf.filename or f"meal_{idx}.jpg",
            "mime_type": meta["mime_type"],
            "file_size_bytes": meta["file_size_bytes"],
            "original_size_bytes": meta["original_size_bytes"],
            "width": meta["width"],
            "height": meta["height"],
            "sha256": meta["sha256"],
            "quality": meta["quality"],
            "processing_status": "uploaded",
            "is_deleted": False,
            "uploaded_at": now,
            "deleted_at": None,
        }
        await db[Collections.FOOD_IMAGES].insert_one(img_doc)
        image_docs.append(img_doc)
        payloads.append((processed_bytes, meta["mime_type"]))

    return image_docs, payloads


@router.post("/upload", status_code=status.HTTP_201_CREATED)
async def upload_food_images(
    file: UploadFile | None = File(default=None),
    files: list[UploadFile] | None = File(default=None),
    meal_type: str = Form(default="lunch"),
    scan_mode: str = Form(default="smart_plate"),
    hint_text: str | None = Form(default=None),
    current_user: dict = Depends(get_current_user),
    db: AsyncDatabase = Depends(get_database),
) -> dict[str, Any]:
    """Stage 1: Validate, EXIF-orient, check blur/lighting quality, compress & store 1..4 meal photos."""
    upload_list = [f for f in (files or []) if f is not None]
    if file is not None:
        upload_list.insert(0, file)
    if not upload_list:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="No image file uploaded.")

    cfg = await get_active_ai_config(db)
    max_bytes = int(float(cfg.get("max_image_size_mb", 10.0)) * 1024 * 1024)
    uid = current_user["_id"]
    scan_id = ObjectId()
    now = utc_now()

    image_docs, _ = await _store_uploaded_files(db, uid, scan_id, upload_list, max_bytes)
    await _log_scan_event(
        db,
        scan_id,
        uid,
        scan_mode,
        "quality_check",
        {"image_count": len(image_docs), "primary_quality": image_docs[0]["quality"]},
    )

    scan_doc = {
        "_id": scan_id,
        "user_id": uid,
        "image_id": image_docs[0]["_id"],
        "image_ids": [d["_id"] for d in image_docs],
        "ai_analysis_id": None,
        "meal_id": None,
        "meal_type_hint": meal_type,
        "scan_mode": scan_mode,
        "hint_text": hint_text,
        "quality_report": image_docs[0]["quality"],
        "status": "pending",
        "meal_name_guess": None,
        "detected_items": [],
        "overall_confidence": 0.0,
        "warnings": list(image_docs[0]["quality"].get("warnings") or []),
        "user_reported_incorrect": False,
        "report_reason": None,
        "admin_review_status": "none",
        "admin_review_notes": None,
        "reviewed_by": None,
        "created_at": now,
        "updated_at": now,
    }
    await db[Collections.FOOD_SCANS].insert_one(scan_doc)

    return {
        "scan_id": str(scan_id),
        "image_id": str(image_docs[0]["_id"]),
        "image_ids": [str(d["_id"]) for d in image_docs],
        "quality_report": image_docs[0]["quality"],
        "scan": serialize_doc(scan_doc),
    }


@router.post("/upload-and-analyze", status_code=status.HTTP_201_CREATED)
async def upload_and_analyze_food_image(
    background_tasks: BackgroundTasks,
    file: UploadFile | None = File(default=None),
    files: list[UploadFile] | None = File(default=None),
    meal_type: str = Form(default="lunch"),
    scan_mode: str = Form(default="smart_plate"),
    hint_text: str | None = Form(default=None),
    async_job: bool = Form(default=False),
    current_user: dict = Depends(get_current_user),
    db: AsyncDatabase = Depends(get_database),
) -> dict[str, Any]:
    """Combined 6-stage upload + quality check + multimodal analysis (sync or async background job)."""
    upload_list = [f for f in (files or []) if f is not None]
    if file is not None:
        upload_list.insert(0, file)
    if not upload_list:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="No image file uploaded.")

    cfg = await get_active_ai_config(db)
    max_bytes = int(float(cfg.get("max_image_size_mb", 10.0)) * 1024 * 1024)
    uid = current_user["_id"]
    scan_id = ObjectId()
    now = utc_now()

    image_docs, payloads = await _store_uploaded_files(db, uid, scan_id, upload_list, max_bytes)
    await _log_scan_event(
        db,
        scan_id,
        uid,
        scan_mode,
        "quality_check",
        {"image_count": len(image_docs), "primary_quality": image_docs[0]["quality"]},
    )

    scan_doc = {
        "_id": scan_id,
        "user_id": uid,
        "image_id": image_docs[0]["_id"],
        "image_ids": [d["_id"] for d in image_docs],
        "ai_analysis_id": None,
        "meal_id": None,
        "meal_type_hint": meal_type,
        "scan_mode": scan_mode,
        "hint_text": hint_text,
        "quality_report": image_docs[0]["quality"],
        "status": "analyzing" if async_job else "pending",
        "meal_name_guess": None,
        "detected_items": [],
        "overall_confidence": 0.0,
        "warnings": list(image_docs[0]["quality"].get("warnings") or []),
        "user_reported_incorrect": False,
        "report_reason": None,
        "admin_review_status": "none",
        "admin_review_notes": None,
        "reviewed_by": None,
        "created_at": now,
        "updated_at": now,
    }
    await db[Collections.FOOD_SCANS].insert_one(scan_doc)

    if async_job:
        background_tasks.add_task(
            _execute_scan_analysis,
            db,
            scan_doc,
            image_docs,
            payloads,
            image_docs[0]["original_filename"],
            hint_text,
            scan_mode,
        )
        return {
            "scan_id": str(scan_id),
            "image_id": str(image_docs[0]["_id"]),
            "image_ids": [str(d["_id"]) for d in image_docs],
            "quality_report": image_docs[0]["quality"],
            "scan": serialize_doc(scan_doc),
            "async_queued": True,
        }

    analyzed = await _execute_scan_analysis(
        db, scan_doc, image_docs, payloads, image_docs[0]["original_filename"], hint_text, scan_mode
    )
    return {
        "scan_id": str(scan_id),
        "image_id": str(image_docs[0]["_id"]),
        "image_ids": [str(d["_id"]) for d in image_docs],
        "quality_report": image_docs[0]["quality"],
        "scan": serialize_doc(analyzed["scan"]),
        "total_nutrition_preview": analyzed["total_nutrition_preview"],
    }


@router.post("/analyze")
async def analyze_scan_by_body(
    payload: ScanAnalyzeBody,
    background_tasks: BackgroundTasks,
    current_user: dict = Depends(get_current_user),
    db: AsyncDatabase = Depends(get_database),
) -> dict[str, Any]:
    """Run multimodal analysis on an already-uploaded scan_id."""
    return await analyze_existing_scan(
        scan_id=payload.scan_id,
        scan_mode=payload.scan_mode,
        hint_text=payload.hint_text,
        async_job=payload.async_job,
        background_tasks=background_tasks,
        current_user=current_user,
        db=db,
    )


@router.post("/{scan_id}/analyze")
async def analyze_existing_scan(
    scan_id: str,
    background_tasks: BackgroundTasks,
    scan_mode: str | None = Query(default=None),
    hint_text: str | None = Query(default=None),
    async_job: bool = Query(default=False),
    current_user: dict = Depends(get_current_user),
    db: AsyncDatabase = Depends(get_database),
) -> dict[str, Any]:
    sid = parse_object_id(scan_id, "scan_id")
    scan = await db[Collections.FOOD_SCANS].find_one({"_id": sid, "user_id": current_user["_id"]})
    if not scan:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Food scan not found.")

    img_ids = scan.get("image_ids") or ([scan["image_id"]] if scan.get("image_id") else [])
    image_docs = await db[Collections.FOOD_IMAGES].find(
        {"_id": {"$in": img_ids}, "user_id": current_user["_id"], "is_deleted": {"$ne": True}}
    ).to_list(length=4)
    if not image_docs:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Scan image(s) not found.")

    storage = StorageService()
    payloads: list[tuple[bytes, str]] = []
    for doc in image_docs:
        raw = await storage.read_private_image(doc)
        payloads.append((raw, doc["mime_type"]))

    effective_hint = hint_text if hint_text is not None else scan.get("hint_text")
    effective_mode = scan_mode or scan.get("scan_mode") or "smart_plate"

    if async_job:
        background_tasks.add_task(
            _execute_scan_analysis,
            db,
            scan,
            image_docs,
            payloads,
            image_docs[0].get("original_filename"),
            effective_hint,
            effective_mode,
        )
        return {"scan": serialize_doc(scan), "async_queued": True}

    analyzed = await _execute_scan_analysis(
        db, scan, image_docs, payloads, image_docs[0].get("original_filename"), effective_hint, effective_mode
    )
    return {
        "scan": serialize_doc(analyzed["scan"]),
        "total_nutrition_preview": analyzed["total_nutrition_preview"],
    }


@router.get("")
@router.get("/history")
async def list_my_scans(
    current_user: dict = Depends(get_current_user),
    db: AsyncDatabase = Depends(get_database),
) -> dict[str, Any]:
    scans = (
        await db[Collections.FOOD_SCANS]
        .find({"user_id": current_user["_id"]})
        .sort("created_at", -1)
        .limit(40)
        .to_list(length=40)
    )
    return {"items": [serialize_doc(s) for s in scans]}


@router.get("/images/{image_id}")
async def get_private_scan_image(
    image_id: str,
    current_user: dict = Depends(get_current_user),
    db: AsyncDatabase = Depends(get_database),
) -> Response:
    iid = parse_object_id(image_id, "image_id")
    image = await db[Collections.FOOD_IMAGES].find_one({"_id": iid, "is_deleted": {"$ne": True}})
    if not image:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Image not found.")
    if image["user_id"] != current_user["_id"]:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Access denied to this image.")

    storage = StorageService()
    raw = await storage.read_private_image(image)
    return Response(
        content=raw,
        media_type=image.get("mime_type", "image/jpeg"),
        headers={"X-Content-Type-Options": "nosniff", "Cache-Control": "private, max-age=300"},
    )


@router.get("/images/{image_id}/crop")
async def get_private_scan_image_crop(
    image_id: str,
    ymin: float = Query(ge=0.0, le=1.0),
    xmin: float = Query(ge=0.0, le=1.0),
    ymax: float = Query(ge=0.0, le=1.0),
    xmax: float = Query(ge=0.0, le=1.0),
    current_user: dict = Depends(get_current_user),
    db: AsyncDatabase = Depends(get_database),
) -> Response:
    """Return a cropped visual food item preview strictly to the authenticated owner."""
    iid = parse_object_id(image_id, "image_id")
    image = await db[Collections.FOOD_IMAGES].find_one({"_id": iid, "is_deleted": {"$ne": True}})
    if not image:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Image not found.")
    if image["user_id"] != current_user["_id"]:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Access denied.")

    storage = StorageService()
    raw = await storage.read_private_image(image)
    cropped = await anyio.to_thread.run_sync(crop_image_region, raw, [ymin, xmin, ymax, xmax])
    return Response(
        content=cropped,
        media_type="image/jpeg",
        headers={"X-Content-Type-Options": "nosniff", "Cache-Control": "private, max-age=300"},
    )


@router.delete("/images/{image_id}", response_model=MessageResponse)
async def delete_private_scan_image(
    image_id: str,
    current_user: dict = Depends(get_current_user),
    db: AsyncDatabase = Depends(get_database),
) -> MessageResponse:
    iid = parse_object_id(image_id, "image_id")
    image = await db[Collections.FOOD_IMAGES].find_one({"_id": iid})
    if not image:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Image not found.")
    if image["user_id"] != current_user["_id"]:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Access denied to delete this image.")

    storage = StorageService()
    await storage.delete_private_image(image)
    await db[Collections.FOOD_IMAGES].update_one(
        {"_id": iid},
        {"$set": {"is_deleted": True, "processing_status": "deleted", "deleted_at": utc_now()}},
    )
    return MessageResponse(message="Uploaded food image deleted.")


@router.get("/{scan_id}")
async def get_scan_detail(
    scan_id: str,
    current_user: dict = Depends(get_current_user),
    db: AsyncDatabase = Depends(get_database),
) -> dict[str, Any]:
    sid = parse_object_id(scan_id, "scan_id")
    scan = await db[Collections.FOOD_SCANS].find_one({"_id": sid})
    if not scan:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Food scan not found.")
    if scan["user_id"] != current_user["_id"]:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Access denied to this scan.")

    snaps = [item["nutrition_preview"] for item in (scan.get("detected_items") or []) if item.get("nutrition_preview")]
    total_preview = scan.get("total_nutrition_preview") or aggregate_nutrition_snapshots(snaps)
    return {"scan": serialize_doc(scan), "total_nutrition_preview": total_preview}


@router.patch("/{scan_id}")
@router.post("/{scan_id}/correct")
async def update_scan_items_and_portions(
    scan_id: str,
    payload: ScanPatchRequest,
    current_user: dict = Depends(get_current_user),
    db: AsyncDatabase = Depends(get_database),
) -> dict[str, Any]:
    """Allow user to correct identified food, cooking method, or grams; logs correction & recalculates via Nutrition Engine."""
    sid = parse_object_id(scan_id, "scan_id")
    uid = current_user["_id"]
    scan = await db[Collections.FOOD_SCANS].find_one({"_id": sid, "user_id": uid})
    if not scan:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Food scan not found.")
    if scan.get("status") == "confirmed":
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Confirmed scan cannot be modified.")

    rebuilt, total_preview = await _rebuild_scan_items_from_edits(db, payload.items)
    updates: dict[str, Any] = {
        "detected_items": rebuilt,
        "total_nutrition_preview": total_preview,
        "updated_at": utc_now(),
    }
    if payload.meal_name_guess:
        updates["meal_name_guess"] = payload.meal_name_guess.strip()

    await db[Collections.FOOD_SCANS].update_one({"_id": sid}, {"$set": updates})
    await _log_scan_event(
        db,
        sid,
        uid,
        scan.get("scan_mode", "smart_plate"),
        "user_correction",
        {"corrected_items_count": len(rebuilt), "meal_name": updates.get("meal_name_guess")},
    )
    updated = await db[Collections.FOOD_SCANS].find_one({"_id": sid})
    return {"scan": serialize_doc(updated), "total_nutrition_preview": total_preview}


@router.post("/{scan_id}/confirm", status_code=status.HTTP_201_CREATED)
async def confirm_scan_as_meal(
    scan_id: str,
    payload: ScanConfirmRequest,
    current_user: dict = Depends(get_current_user),
    db: AsyncDatabase = Depends(get_database),
) -> dict[str, Any]:
    """Confirm scanned meal, create immutable nutrition snapshot in meals, and update daily_summaries."""
    sid = parse_object_id(scan_id, "scan_id")
    uid = current_user["_id"]
    scan = await db[Collections.FOOD_SCANS].find_one({"_id": sid, "user_id": uid})
    if not scan:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Food scan not found.")
    if scan.get("status") == "confirmed" and scan.get("meal_id"):
        existing_meal = await db[Collections.MEALS].find_one({"_id": scan["meal_id"]})
        return {"message": "Scan already confirmed.", "meal": serialize_doc(existing_meal)}

    if payload.items:
        items_to_save, _ = await _rebuild_scan_items_from_edits(db, payload.items)
    else:
        items_to_save = scan.get("detected_items") or []

    matched_items: list[dict[str, Any]] = []
    snaps: list[dict[str, Any]] = []
    for item in items_to_save:
        fid_str = item.get("food_id")
        if not fid_str:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Food item '{item.get('detected_name')}' must be matched to a database food before confirming.",
            )
        food_doc = await db[Collections.FOODS].find_one({"_id": parse_object_id(fid_str, "food_id")})
        if not food_doc:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Assigned food record not found.")

        grams = float(item.get("estimated_grams") or 100.0)
        snap = calculate_food_item_nutrition(food_doc, grams)
        snaps.append(snap)
        matched_items.append(
            {
                "food_id": food_doc["_id"],
                "recipe_id": None,
                "food_name": food_doc["name"],
                "source": food_doc.get("source", "ADMIN_CURATED"),
                "external_source_id": food_doc.get("external_source_id"),
                "data_version": food_doc.get("data_version", "1.0"),
                "food_state": food_doc.get("food_state", "mixed_dish"),
                "preparation_method": item.get("preparation_method") or food_doc.get("preparation_method", "mixed_dish"),
                "serving_label": f"{round(grams, 1)} g",
                "quantity_grams": round(grams, 2),
                "servings_count": 1.0,
                "confidence": item.get("confidence", 1.0),
                "nutrition_snapshot": snap,
            }
        )

    if not matched_items:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="At least one food item is required.")

    total_nutrition = aggregate_nutrition_snapshots(snaps)
    now = utc_now()
    date_str = payload.date_str or today_utc_str()
    meal_id = ObjectId()

    meal_doc = {
        "_id": meal_id,
        "user_id": uid,
        "meal_type": payload.meal_type,
        "meal_name": payload.meal_name.strip(),
        "consumed_at": now,
        "date_str": date_str,
        "scan_id": sid,
        "image_id": scan.get("image_id"),
        "items": matched_items,
        "total_nutrition": total_nutrition,
        "notes": payload.notes,
        "status": "confirmed",
        "created_at": now,
        "updated_at": now,
    }

    async def _persist(session):
        await db[Collections.MEALS].insert_one(meal_doc, session=session)
        await db[Collections.FOOD_SCANS].update_one(
            {"_id": sid},
            {
                "$set": {
                    "status": "confirmed",
                    "meal_id": meal_id,
                    "detected_items": items_to_save,
                    "total_nutrition_preview": total_nutrition,
                    "updated_at": now,
                }
            },
            session=session,
        )
        if scan.get("image_id"):
            await db[Collections.FOOD_IMAGES].update_one(
                {"_id": scan["image_id"]},
                {"$set": {"meal_id": meal_id}},
                session=session,
            )
        await recompute_daily_summary(db, uid, date_str, session=session)

    await run_with_optional_transaction(db, _persist)
    return {"message": "Meal confirmed and saved.", "meal": serialize_doc(meal_doc)}


@router.post("/{scan_id}/report", response_model=MessageResponse)
async def report_incorrect_scan(
    scan_id: str,
    payload: ScanReportRequest,
    current_user: dict = Depends(get_current_user),
    db: AsyncDatabase = Depends(get_database),
) -> MessageResponse:
    sid = parse_object_id(scan_id, "scan_id")
    res = await db[Collections.FOOD_SCANS].update_one(
        {"_id": sid, "user_id": current_user["_id"]},
        {
            "$set": {
                "user_reported_incorrect": True,
                "report_reason": payload.reason.strip(),
                "admin_review_status": "pending",
                "updated_at": utc_now(),
            }
        },
    )
    if res.matched_count == 0:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Food scan not found.")
    return MessageResponse(message="Scan flagged for administrator review. Thank you for the feedback.")
