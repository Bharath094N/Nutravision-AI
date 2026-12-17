"""Private image & workout media storage service with EXIF orientation, compression, blur/lighting quality analysis, and region cropping."""

import hashlib
import io
import json
import uuid
from pathlib import Path
from typing import Any

import anyio
import boto3
from bson import Binary
from botocore.exceptions import BotoCoreError, ClientError
import cloudinary
import cloudinary.uploader
import cloudinary.utils
import httpx
import numpy as np
from fastapi import HTTPException, UploadFile, status
from PIL import Image, ImageOps, UnidentifiedImageError

from app.core.config import get_settings
from app.database.collections import Collections
from app.database.mongodb import MongoDBManager
from app.models.common import utc_now

ALLOWED_IMAGE_MIME_TYPES = {
    "image/jpeg": "jpg",
    "image/jpg": "jpg",
    "image/png": "png",
    "image/webp": "webp",
}


async def read_upload_bounded(upload: UploadFile, max_bytes: int, label: str = "File") -> bytes:
    """Stream UploadFile in 1 MB chunks and abort early with 413 if it exceeds max_bytes."""
    chunks: list[bytes] = []
    total = 0
    chunk_size = 1024 * 1024
    while True:
        chunk = await upload.read(chunk_size)
        if not chunk:
            break
        total += len(chunk)
        if total > max_bytes:
            raise HTTPException(
                status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
                detail=f"{label} exceeds max size of {round(max_bytes / (1024 * 1024), 1)} MB.",
            )
        chunks.append(chunk)
    return b"".join(chunks)


def analyze_image_quality(img: Image.Image) -> dict[str, Any]:
    """Compute blur (Laplacian variance), brightness, and contrast using Pillow + NumPy."""
    gray = img.convert("L").resize((256, 256))
    arr = np.asarray(gray, dtype=np.float32)

    brightness = float(np.mean(arr))
    contrast = float(np.std(arr))

    # Discrete 2D Laplacian kernel: [0,1,0; 1,-4,1; 0,1,0]
    lap = (
        arr[:-2, 1:-1]
        + arr[2:, 1:-1]
        + arr[1:-1, :-2]
        + arr[1:-1, 2:]
        - 4.0 * arr[1:-1, 1:-1]
    )
    blur_variance = float(np.var(lap))

    warnings: list[str] = []
    # Note: small solid test images have low variance; threshold 18 flags real motion blur while keeping diagnostics clear
    is_blurry = blur_variance < 18.0 and contrast > 3.0
    is_too_dark = brightness < 42.0
    is_overexposed = brightness > 235.0

    if is_blurry:
        warnings.append("Image appears slightly blurry; dish edges and garnishes may be harder to distinguish.")
    if is_too_dark:
        warnings.append("Low lighting detected; dark areas may hide ingredients or oils.")
    if is_overexposed:
        warnings.append("Image is overexposed; bright highlights may reduce food recognition accuracy.")

    quality_score = round(
        min(100.0, max(10.0, (min(blur_variance, 250.0) / 250.0) * 55.0 + (1.0 - abs(brightness - 128.0) / 128.0) * 45.0)),
        1,
    )
    return {
        "blur_variance": round(blur_variance, 2),
        "brightness": round(brightness, 1),
        "contrast": round(contrast, 1),
        "quality_score": quality_score,
        "is_blurry": is_blurry,
        "is_too_dark": is_too_dark,
        "is_overexposed": is_overexposed,
        "warnings": warnings,
    }


def validate_and_inspect_image(
    data: bytes,
    content_type: str | None,
    max_size_bytes: int | None = None,
    compress_max_dim: int = 1280,
) -> tuple[bytes, dict[str, Any]]:
    """Validate image, auto-orient EXIF, compress if oversized, and compute quality metrics."""
    settings = get_settings()
    limit = max_size_bytes or settings.MAX_IMAGE_SIZE_BYTES
    if not data:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Uploaded image is empty.")
    if len(data) > limit:
        raise HTTPException(
            status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
            detail=f"Image exceeds max size of {round(limit / (1024 * 1024), 1)} MB.",
        )

    mime = (content_type or "").lower().split(";")[0].strip()
    if mime not in ALLOWED_IMAGE_MIME_TYPES:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Unsupported image format. Please upload JPEG, PNG, or WebP.",
        )

    try:
        with Image.open(io.BytesIO(data)) as img:
            img.verify()
        with Image.open(io.BytesIO(data)) as img2:
            fmt = (img2.format or "").upper()
            if fmt not in ("JPEG", "PNG", "WEBP"):
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Image payload format is not JPEG, PNG, or WebP.",
                )
            oriented = ImageOps.exif_transpose(img2)
            quality = analyze_image_quality(oriented)

            # Resize & compress large high-res camera shots for fast multimodal scanning
            processed_bytes = data
            out_mime = "image/jpeg" if mime == "image/jpg" else mime
            out_ext = ALLOWED_IMAGE_MIME_TYPES[mime]
            w, h = oriented.size
            if max(w, h) > compress_max_dim or len(data) > 2 * 1024 * 1024:
                copy_img = oriented.convert("RGB")
                copy_img.thumbnail((compress_max_dim, compress_max_dim), Image.Resampling.LANCZOS)
                buf = io.BytesIO()
                copy_img.save(buf, format="JPEG", quality=86, optimize=True)
                processed_bytes = buf.getvalue()
                w, h = copy_img.size
                out_mime = "image/jpeg"
                out_ext = "jpg"
    except HTTPException:
        raise
    except (UnidentifiedImageError, Image.DecompressionBombError, OSError) as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid, oversized pixel dimensions, or corrupted image file.",
        ) from exc

    sha256 = hashlib.sha256(processed_bytes).hexdigest()
    return processed_bytes, {
        "mime_type": out_mime,
        "ext": out_ext,
        "width": w,
        "height": h,
        "file_size_bytes": len(processed_bytes),
        "original_size_bytes": len(data),
        "sha256": sha256,
        "quality": quality,
    }


def crop_image_region(image_bytes: bytes, bbox_norm: list[float]) -> bytes:
    """Crop normalized [ymin, xmin, ymax, xmax] (0..1) region from image bytes into JPEG."""
    with Image.open(io.BytesIO(image_bytes)) as img:
        rgb = ImageOps.exif_transpose(img).convert("RGB")
        w, h = rgb.size
        ymin, xmin, ymax, xmax = [max(0.0, min(1.0, float(v))) for v in bbox_norm]
        left = max(0, min(w - 2, int(xmin * w)))
        top = max(0, min(h - 2, int(ymin * h)))
        right = max(left + 2, min(w, int(xmax * w)))
        bottom = max(top + 2, min(h, int(ymax * h)))
        cropped = rgb.crop((left, top, right, bottom))
        buf = io.BytesIO()
        cropped.save(buf, format="JPEG", quality=88)
        return buf.getvalue()


def validate_workout_media(data: bytes, content_type: str | None, filename: str | None) -> dict[str, Any]:
    """Validate uploaded exercise reference image, demo video, or 3D GLB/GLTF asset."""
    if not data:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Uploaded media is empty.")
    if len(data) > 50 * 1024 * 1024:
        raise HTTPException(status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE, detail="Media exceeds 50 MB limit.")

    mime = (content_type or "").lower().split(";")[0].strip()
    ext_hint = Path(filename or "").suffix.lower().lstrip(".")

    if mime in ALLOWED_IMAGE_MIME_TYPES:
        _, meta = validate_and_inspect_image(data, mime, max_size_bytes=15 * 1024 * 1024)
        return {"media_type": "image", "mime_type": meta["mime_type"], "ext": meta["ext"], "file_size_bytes": len(data)}

    if mime in ("video/mp4", "video/webm") or ext_hint in ("mp4", "webm"):
        target_ext = "webm" if (mime == "video/webm" or ext_hint == "webm") else "mp4"
        if target_ext == "mp4" and (len(data) < 12 or b"ftyp" not in data[4:12]):
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid MP4 container signature.")
        if target_ext == "webm" and not data.startswith(b"\x1a\x45\xdf\xa3"):
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid WebM EBML header.")
        return {
            "media_type": "video",
            "mime_type": f"video/{target_ext}",
            "ext": target_ext,
            "file_size_bytes": len(data),
        }

    if ext_hint in ("glb", "gltf") or mime in ("model/gltf-binary", "model/gltf+json"):
        is_glb = ext_hint == "glb" or mime == "model/gltf-binary"
        if is_glb:
            if len(data) < 12 or data[:4] != b"glTF":
                raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid GLB binary header.")
        else:
            try:
                parsed = json.loads(data.decode("utf-8"))
                if not isinstance(parsed, dict) or "asset" not in parsed:
                    raise ValueError("Missing asset metadata")
            except (UnicodeDecodeError, ValueError, json.JSONDecodeError) as exc:
                raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid GLTF JSON asset.") from exc
        return {
            "media_type": "model_3d",
            "mime_type": "model/gltf-binary" if is_glb else "model/gltf+json",
            "ext": "glb" if is_glb else "gltf",
            "file_size_bytes": len(data),
        }

    raise HTTPException(
        status_code=status.HTTP_400_BAD_REQUEST,
        detail="Unsupported workout media type. Upload JPEG/PNG/WebP, MP4/WebM, or GLB/GLTF.",
    )


class StorageService:
    """Unified private image & media storage adapter."""

    def __init__(self) -> None:
        self.settings = get_settings()

    def _effective_provider(self) -> str:
        provider = self.settings.IMAGE_STORAGE_PROVIDER
        if provider == "cloudinary":
            if (
                self.settings.CLOUDINARY_CLOUD_NAME
                and self.settings.CLOUDINARY_API_KEY
                and self.settings.CLOUDINARY_API_SECRET
            ):
                return "cloudinary"
            if self.settings.APP_ENV in ("production", "staging"):
                raise HTTPException(
                    status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                    detail="Cloudinary credentials are missing for configured cloud storage.",
                )
        if provider == "mongodb":
            return "mongodb"
        if provider == "s3":
            if (
                self.settings.AWS_ACCESS_KEY_ID
                and self.settings.AWS_SECRET_ACCESS_KEY
                and self.settings.AWS_S3_BUCKET
            ):
                return "s3"
            if self.settings.APP_ENV in ("production", "staging"):
                raise HTTPException(
                    status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                    detail="AWS S3 credentials are missing for configured cloud storage.",
                )
        return "local_private"

    @staticmethod
    def _cloudinary_resource_type(doc: dict[str, Any]) -> str:
        media_type = str(doc.get("media_type") or "").lower()
        mime = str(doc.get("mime_type") or "").lower()
        key = str(doc.get("storage_key") or "").lower()
        if media_type == "video" or mime.startswith("video/") or key.endswith((".mp4", ".webm")):
            return "video"
        if media_type == "model_3d" or mime.startswith("model/") or key.endswith((".glb", ".gltf")):
            return "raw"
        return "image"

    async def upload_private_image(
        self,
        owner_scope: str,
        payload_bytes: bytes,
        meta: dict[str, Any],
        prefix_folder: str = "private_scans",
    ) -> dict[str, Any]:
        """Store image or media file privately and return storage metadata."""
        provider = self._effective_provider()
        obj_uuid = uuid.uuid4().hex
        ext = meta["ext"]
        storage_key = f"{owner_scope}/{obj_uuid}.{ext}"

        if provider == "cloudinary":
            cloudinary.config(
                cloud_name=self.settings.CLOUDINARY_CLOUD_NAME,
                api_key=self.settings.CLOUDINARY_API_KEY,
                api_secret=self.settings.CLOUDINARY_API_SECRET,
                secure=True,
            )
            res_type = "video" if meta.get("media_type") == "video" else ("raw" if meta.get("media_type") == "model_3d" else "image")
            public_id = f"{self.settings.CLOUDINARY_FOLDER}/{owner_scope}/{obj_uuid}"

            def _cld_upload():
                return cloudinary.uploader.upload(
                    io.BytesIO(payload_bytes),
                    public_id=public_id,
                    type="authenticated",
                    resource_type=res_type,
                    overwrite=True,
                )

            result = await anyio.to_thread.run_sync(_cld_upload)
            return {
                "storage_provider": "cloudinary",
                "storage_key": result["public_id"],
                "private_url": result.get("secure_url", ""),
            }

        if provider == "s3":
            def _s3_put():
                s3 = boto3.client(
                    "s3",
                    aws_access_key_id=self.settings.AWS_ACCESS_KEY_ID,
                    aws_secret_access_key=self.settings.AWS_SECRET_ACCESS_KEY,
                    region_name=self.settings.AWS_REGION,
                )
                key = f"{prefix_folder}/{storage_key}"
                s3.put_object(
                    Bucket=self.settings.AWS_S3_BUCKET,
                    Key=key,
                    Body=payload_bytes,
                    ContentType=meta["mime_type"],
                )
                return key

            key = await anyio.to_thread.run_sync(_s3_put)
            return {
                "storage_provider": "s3",
                "storage_key": key,
                "private_url": f"s3://{self.settings.AWS_S3_BUCKET}/{key}",
            }

        if provider == "mongodb":
            if len(payload_bytes) > 12 * 1024 * 1024:
                raise HTTPException(
                    status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
                    detail="Assets above 12 MB require Cloudinary or AWS S3 storage.",
                )
            db = MongoDBManager.get_db()
            full_key = f"{prefix_folder}/{storage_key}"
            await db[Collections.STORED_ASSETS].update_one(
                {"storage_key": full_key},
                {
                    "$set": {
                        "storage_key": full_key,
                        "mime_type": meta.get("mime_type", "application/octet-stream"),
                        "file_size_bytes": len(payload_bytes),
                        "payload": Binary(payload_bytes),
                        "updated_at": utc_now(),
                    },
                    "$setOnInsert": {"created_at": utc_now()},
                },
                upsert=True,
            )
            return {
                "storage_provider": "mongodb",
                "storage_key": full_key,
                "private_url": "",
            }

        base_dir = Path(self.settings.LOCAL_STORAGE_DIR).resolve()
        target_path = (base_dir / storage_key).resolve()
        if not target_path.is_relative_to(base_dir):
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid storage path.")

        def _local_write():
            target_path.parent.mkdir(parents=True, exist_ok=True)
            target_path.write_bytes(payload_bytes)

        await anyio.to_thread.run_sync(_local_write)
        return {
            "storage_provider": "local_private",
            "storage_key": storage_key,
            "private_url": "",
        }

    async def read_private_image(self, doc: dict[str, Any]) -> bytes:
        """Retrieve stored binary bytes for authorized viewer or AI pipeline."""
        provider = doc.get("storage_provider", "local_private")
        storage_key = doc["storage_key"]

        if provider == "mongodb":
            db = MongoDBManager.get_db()
            asset = await db[Collections.STORED_ASSETS].find_one({"storage_key": storage_key})
            if not asset or not asset.get("payload"):
                raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Stored asset not found.")
            return bytes(asset["payload"])

        if provider == "local_private":
            base_dir = Path(self.settings.LOCAL_STORAGE_DIR).resolve()
            target_path = (base_dir / storage_key).resolve()
            if not target_path.is_relative_to(base_dir) or not target_path.exists():
                raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Stored asset not found.")
            return await anyio.to_thread.run_sync(target_path.read_bytes)

        if provider == "s3":
            def _s3_get() -> bytes:
                s3 = boto3.client(
                    "s3",
                    aws_access_key_id=self.settings.AWS_ACCESS_KEY_ID,
                    aws_secret_access_key=self.settings.AWS_SECRET_ACCESS_KEY,
                    region_name=self.settings.AWS_REGION,
                )
                obj = s3.get_object(Bucket=self.settings.AWS_S3_BUCKET, Key=storage_key)
                return obj["Body"].read()

            try:
                return await anyio.to_thread.run_sync(_s3_get)
            except (ClientError, BotoCoreError) as exc:
                raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Stored asset unavailable.") from exc

        if provider == "cloudinary":
            cloudinary.config(
                cloud_name=self.settings.CLOUDINARY_CLOUD_NAME,
                api_key=self.settings.CLOUDINARY_API_KEY,
                api_secret=self.settings.CLOUDINARY_API_SECRET,
                secure=True,
            )
            res_type = self._cloudinary_resource_type(doc)
            signed_url, _ = cloudinary.utils.cloudinary_url(
                storage_key,
                type="authenticated",
                resource_type=res_type,
                sign_url=True,
                secure=True,
            )
            try:
                async with httpx.AsyncClient(timeout=15.0) as client:
                    resp = await client.get(signed_url)
                    resp.raise_for_status()
                    return resp.content
            except httpx.HTTPError as exc:
                raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail="Cloud asset fetch failed.") from exc

        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Unsupported storage provider.")

    async def delete_private_image(self, doc: dict[str, Any]) -> None:
        """Delete stored binary from backing object store."""
        provider = doc.get("storage_provider", "local_private")
        storage_key = doc["storage_key"]

        if provider == "mongodb":
            db = MongoDBManager.get_db()
            await db[Collections.STORED_ASSETS].delete_one({"storage_key": storage_key})
            return

        if provider == "local_private":
            base_dir = Path(self.settings.LOCAL_STORAGE_DIR).resolve()
            target_path = (base_dir / storage_key).resolve()
            if target_path.is_relative_to(base_dir) and target_path.exists():
                await anyio.to_thread.run_sync(target_path.unlink)
            return

        if provider == "s3" and self.settings.AWS_S3_BUCKET:
            def _s3_del():
                s3 = boto3.client(
                    "s3",
                    aws_access_key_id=self.settings.AWS_ACCESS_KEY_ID,
                    aws_secret_access_key=self.settings.AWS_SECRET_ACCESS_KEY,
                    region_name=self.settings.AWS_REGION,
                )
                s3.delete_object(Bucket=self.settings.AWS_S3_BUCKET, Key=storage_key)

            await anyio.to_thread.run_sync(_s3_del)
            return

        if provider == "cloudinary" and self.settings.CLOUDINARY_CLOUD_NAME:
            cloudinary.config(
                cloud_name=self.settings.CLOUDINARY_CLOUD_NAME,
                api_key=self.settings.CLOUDINARY_API_KEY,
                api_secret=self.settings.CLOUDINARY_API_SECRET,
                secure=True,
            )
            res_type = self._cloudinary_resource_type(doc)

            def _cld_del():
                cloudinary.uploader.destroy(storage_key, type="authenticated", resource_type=res_type)

            await anyio.to_thread.run_sync(_cld_del)
