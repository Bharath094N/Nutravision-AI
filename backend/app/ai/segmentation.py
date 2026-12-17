"""Stage 3: Visual Plate/Bowl Detection & Food Region Segmentation (Pillow + NumPy).

Detects distinct visual food regions on plates/thalis and normalizes VLM bounding
boxes [ymin, xmin, ymax, xmax] so every item has a visual crop and plate coverage ratio.
"""

import io
from typing import Any

import numpy as np
from PIL import Image, ImageOps


def segment_food_regions(image_bytes: bytes, max_regions: int = 6) -> dict[str, Any]:
    """Detect plate boundary and salient food sub-regions using edge + color contrast clustering."""
    with Image.open(io.BytesIO(image_bytes)) as img:
        rgb = ImageOps.exif_transpose(img).convert("RGB").resize((192, 192))
        arr = np.asarray(rgb, dtype=np.float32)

    # Estimate background / plate edge color from outer border pixels
    border = np.concatenate([arr[0, :], arr[-1, :], arr[:, 0], arr[:, -1]], axis=0)
    bg_mean = np.mean(border, axis=0)
    dist = np.linalg.norm(arr - bg_mean, axis=2)

    # Foreground mask where pixels differ meaningfully from outer background
    thresh = max(16.0, float(np.percentile(dist, 55)))
    fg_mask = dist > thresh

    # Grid-based connected region grouping (6x6 grid -> clusters)
    grid_h, grid_w = 6, 6
    cell_h, cell_w = 192 // grid_h, 192 // grid_w
    active_cells: list[tuple[int, int, float]] = []
    for gy in range(grid_h):
        for gx in range(grid_w):
            patch = fg_mask[gy * cell_h : (gy + 1) * cell_h, gx * cell_w : (gx + 1) * cell_w]
            density = float(np.mean(patch))
            if density >= 0.22:
                active_cells.append((gy, gx, density))

    # Group adjacent active cells via BFS
    visited: set[tuple[int, int]] = set()
    active_set = {(gy, gx) for gy, gx, _ in active_cells}
    regions: list[dict[str, Any]] = []

    for gy, gx, _ in active_cells:
        if (gy, gx) in visited:
            continue
        queue = [(gy, gx)]
        comp: list[tuple[int, int]] = []
        visited.add((gy, gx))
        while queue:
            cy, cx = queue.pop(0)
            comp.append((cy, cx))
            for dy, dx in ((-1, 0), (1, 0), (0, -1), (0, 1)):
                ny, nx = cy + dy, cx + dx
                if (ny, nx) in active_set and (ny, nx) not in visited:
                    visited.add((ny, nx))
                    queue.append((ny, nx))

        ymin = min(c[0] for c in comp) / float(grid_h)
        xmin = min(c[1] for c in comp) / float(grid_w)
        ymax = (max(c[0] for c in comp) + 1) / float(grid_h)
        xmax = (max(c[1] for c in comp) + 1) / float(grid_w)
        area_pct = round(((ymax - ymin) * (xmax - xmin)) * 100.0, 1)
        regions.append(
            {
                "bbox_normalized": [round(ymin, 3), round(xmin, 3), round(ymax, 3), round(xmax, 3)],
                "plate_share_pct": area_pct,
            }
        )

    regions.sort(key=lambda r: r["plate_share_pct"], reverse=True)
    if not regions:
        regions = [
            {"bbox_normalized": [0.15, 0.15, 0.85, 0.85], "plate_share_pct": 49.0}
        ]

    # Estimate plate container bounding box across all active regions
    plate_bbox = [
        round(min(r["bbox_normalized"][0] for r in regions), 3),
        round(min(r["bbox_normalized"][1] for r in regions), 3),
        round(max(r["bbox_normalized"][2] for r in regions), 3),
        round(max(r["bbox_normalized"][3] for r in regions), 3),
    ]
    return {
        "plate_bbox": plate_bbox,
        "regions": regions[:max_regions],
        "foreground_coverage_pct": round(float(np.mean(fg_mask)) * 100.0, 1),
    }


def normalize_bbox(raw_box: list[float] | None, fallback_index: int, seg_regions: list[dict[str, Any]]) -> list[float]:
    """Normalize either 0..1 or 0..1000 bounding boxes, falling back to segmented visual regions."""
    if raw_box and len(raw_box) == 4:
        vals = [float(x) for x in raw_box]
        if max(vals) > 1.5:
            vals = [v / 1000.0 for v in vals]
        ymin, xmin, ymax, xmax = [round(max(0.0, min(1.0, v)), 3) for v in vals]
        if ymax > ymin + 0.02 and xmax > xmin + 0.02:
            return [ymin, xmin, ymax, xmax]

    if seg_regions:
        return seg_regions[fallback_index % len(seg_regions)]["bbox_normalized"]

    # Clean balanced fallback sub-region
    col = fallback_index % 2
    row = (fallback_index // 2) % 2
    return [0.1 + row * 0.4, 0.1 + col * 0.4, 0.48 + row * 0.4, 0.48 + col * 0.4]
