"""Deterministic Geometric Pose & Movement Form Analysis Rules.

Evaluates body keypoints (MediaPipe 33-landmark convention or named landmark map)
against exercise-specific reference joint angles and alignment heuristics.
Never claims clinical diagnosis or injury prevention; always surfaces confidence
scores, visible-joint checks, and clear limitations.
"""

import math
from typing import Any

# MediaPipe Pose Landmarker index -> canonical landmark key
MEDIAPIPE_INDEX_TO_NAME: dict[int, str] = {
    0: "nose",
    11: "left_shoulder",
    12: "right_shoulder",
    13: "left_elbow",
    14: "right_elbow",
    15: "left_wrist",
    16: "right_wrist",
    23: "left_hip",
    24: "right_hip",
    25: "left_knee",
    26: "right_knee",
    27: "left_ankle",
    28: "right_ankle",
    31: "left_foot_index",
    32: "right_foot_index",
}

POSE_LIMITATIONS_NOTICE = (
    "AI Form Coach estimates joint angles from 2D camera frames for general technique cues only. "
    "It cannot diagnose injuries, replace certified coaching, or guarantee injury prevention."
)


def _normalize_landmarks(raw: dict[str, Any] | list[dict[str, Any]]) -> dict[str, dict[str, float]]:
    """Accept either a list of 33 MediaPipe points or a keyed dict of landmarks."""
    out: dict[str, dict[str, float]] = {}
    if isinstance(raw, list):
        for idx, pt in enumerate(raw):
            name = MEDIAPIPE_INDEX_TO_NAME.get(idx)
            if name and isinstance(pt, dict) and "x" in pt and "y" in pt:
                out[name] = {
                    "x": float(pt["x"]),
                    "y": float(pt["y"]),
                    "z": float(pt.get("z", 0.0)),
                    "visibility": float(pt.get("visibility", 0.9)),
                }
        return out

    if isinstance(raw, dict):
        for k, pt in raw.items():
            if not isinstance(pt, dict) or "x" not in pt or "y" not in pt:
                continue
            key = MEDIAPIPE_INDEX_TO_NAME.get(int(k), k) if str(k).isdigit() else str(k).lower()
            out[key] = {
                "x": float(pt["x"]),
                "y": float(pt["y"]),
                "z": float(pt.get("z", 0.0)),
                "visibility": float(pt.get("visibility", 0.9)),
            }
    return out


def _pick_side(lms: dict[str, dict[str, float]], joint_suffixes: list[str]) -> tuple[str, float]:
    """Select whichever body side (left vs right) has higher average landmark visibility."""
    left_vis = [lms.get(f"left_{s}", {}).get("visibility", 0.0) for s in joint_suffixes if f"left_{s}" in lms]
    right_vis = [lms.get(f"right_{s}", {}).get("visibility", 0.0) for s in joint_suffixes if f"right_{s}" in lms]
    avg_l = sum(left_vis) / len(joint_suffixes) if len(left_vis) == len(joint_suffixes) else 0.0
    avg_r = sum(right_vis) / len(joint_suffixes) if len(right_vis) == len(joint_suffixes) else 0.0
    return ("left", avg_l) if avg_l >= avg_r else ("right", avg_r)


def calculate_angle_2d(a: dict[str, float], b: dict[str, float], c: dict[str, float]) -> float:
    """Compute interior angle ABC in degrees (0..180) in normalized screen space."""
    ba = (a["x"] - b["x"], a["y"] - b["y"])
    bc = (c["x"] - b["x"], c["y"] - b["y"])
    mag_ba = math.hypot(*ba)
    mag_bc = math.hypot(*bc)
    if mag_ba < 1e-6 or mag_bc < 1e-6:
        return 0.0
    cos_val = (ba[0] * bc[0] + ba[1] * bc[1]) / (mag_ba * mag_bc)
    cos_val = max(-1.0, min(1.0, cos_val))
    return round(math.degrees(math.acos(cos_val)), 1)


def _vertical_tilt_deg(upper: dict[str, float], lower: dict[str, float]) -> float:
    """Angle in degrees away from vertical axis (0 = upright, 90 = horizontal)."""
    dx = abs(upper["x"] - lower["x"])
    dy = abs(lower["y"] - upper["y"])
    if dy < 1e-5 and dx < 1e-5:
        return 0.0
    return round(math.degrees(math.atan2(dx, max(1e-5, dy))), 1)


def evaluate_exercise_form(
    exercise_key: str,
    raw_landmarks: dict[str, Any] | list[dict[str, Any]],
    min_confidence: float = 0.55,
) -> dict[str, Any]:
    """Analyze body pose landmarks against exercise-specific biomechanical rules."""
    lms = _normalize_landmarks(raw_landmarks)
    ex = (exercise_key or "squats").lower().replace("-", "_").replace(" ", "_")

    # Determine required joint set per movement family
    if ex in ("bicep_curls", "bicep_curl", "shoulder_press", "overhead_press", "bench_press"):
        req = ["shoulder", "elbow", "wrist", "hip"]
    elif ex in ("push_ups", "push_up", "pushup", "planks", "plank", "mountain_climbers"):
        req = ["shoulder", "elbow", "wrist", "hip", "ankle"]
    else:
        req = ["shoulder", "hip", "knee", "ankle"]

    side, vis_conf = _pick_side(lms, req)
    confidence = round(min(1.0, max(0.0, vis_conf)), 2)

    if confidence < min_confidence:
        missing = [j for j in req if f"{side}_{j}" not in lms or lms[f"{side}_{j}"].get("visibility", 0.0) < min_confidence]
        return {
            "exercise_key": ex,
            "status": "low_confidence",
            "confidence": confidence,
            "phase": "unknown",
            "joint_angles": {},
            "cues": [
                "Move slightly further back so your full body stays inside the camera frame.",
                "Ensure bright, even front/side lighting so landmarks can be tracked reliably.",
            ],
            "warnings": [f"Low keypoint confidence ({int(confidence * 100)}%). Check visibility for: {', '.join(missing) or 'full body'}."],
            "alignment_score": None,
            "limitations_notice": POSE_LIMITATIONS_NOTICE,
        }

    sh = lms[f"{side}_shoulder"]
    hip = lms[f"{side}_hip"]
    cues: list[str] = []
    warnings: list[str] = []
    angles: dict[str, float] = {}
    phase = "active"
    score = 92

    if ex in ("squats", "squat", "burpees", "jumping_jacks"):
        knee = lms[f"{side}_knee"]
        ankle = lms[f"{side}_ankle"]
        knee_angle = calculate_angle_2d(hip, knee, ankle)
        torso_lean = _vertical_tilt_deg(sh, hip)
        angles = {"knee_angle_deg": knee_angle, "torso_lean_deg": torso_lean}

        if knee_angle > 158:
            phase = "standing"
        elif knee_angle <= 105:
            phase = "bottom_depth"
        else:
            phase = "mid_squat"

        if torso_lean > 42:
            cues.append("Try to keep your back more neutral and chest lifted.")
            score -= 18
        if phase != "standing" and abs(knee["x"] - ankle["x"]) > 0.14:
            cues.append("Keep your knees aligned with your feet and avoid inward collapse.")
            score -= 15
        if phase == "mid_squat" and knee_angle > 125:
            cues.append("Lower under control toward a comfortable parallel depth if mobility allows.")
            score -= 8

    elif ex in ("lunges", "lunge"):
        knee = lms[f"{side}_knee"]
        ankle = lms[f"{side}_ankle"]
        knee_angle = calculate_angle_2d(hip, knee, ankle)
        torso_lean = _vertical_tilt_deg(sh, hip)
        angles = {"front_knee_angle_deg": knee_angle, "torso_lean_deg": torso_lean}
        phase = "bottom_lunge" if knee_angle <= 105 else ("standing" if knee_angle >= 155 else "lowering")
        if torso_lean > 28:
            cues.append("Keep your torso tall and brace your core through the lunge.")
            score -= 15
        if abs(knee["x"] - ankle["x"]) > 0.16:
            cues.append("Check front knee tracking over mid-foot for smoother balance.")
            score -= 12

    elif ex in ("push_ups", "push_up", "pushup"):
        elbow = lms[f"{side}_elbow"]
        wrist = lms[f"{side}_wrist"]
        ankle = lms[f"{side}_ankle"]
        elbow_angle = calculate_angle_2d(sh, elbow, wrist)
        body_line = calculate_angle_2d(sh, hip, ankle)
        angles = {"elbow_angle_deg": elbow_angle, "body_line_deg": body_line}
        phase = "top_plank" if elbow_angle >= 155 else ("bottom_press" if elbow_angle <= 100 else "lowering")

        if body_line < 158:
            cues.append("Maintain a stable body position from shoulders to ankles; avoid hip sag.")
            score -= 22
        if elbow_angle > 105 and phase == "lowering":
            cues.append("Control the descent smoothly and press evenly through both palms.")
            score -= 8

    elif ex in ("planks", "plank", "mountain_climbers"):
        ankle = lms[f"{side}_ankle"]
        elbow = lms[f"{side}_elbow"]
        body_line = calculate_angle_2d(sh, hip, ankle)
        sh_stack = _vertical_tilt_deg(sh, elbow)
        angles = {"body_line_deg": body_line, "shoulder_elbow_tilt_deg": sh_stack}
        phase = "isometric_hold"

        if body_line < 160:
            if hip["y"] > (sh["y"] + ankle["y"]) / 2:
                cues.append("Lift hips slightly and engage your core to avoid lower-back sag.")
            else:
                cues.append("Lower hips slightly into a neutral plank line between shoulders and heels.")
            score -= 20
        if sh_stack > 22:
            cues.append("Stack your shoulders directly over your elbows or wrists.")
            score -= 10

    elif ex in ("bicep_curls", "bicep_curl"):
        elbow = lms[f"{side}_elbow"]
        wrist = lms[f"{side}_wrist"]
        elbow_angle = calculate_angle_2d(sh, elbow, wrist)
        upper_arm_swing = _vertical_tilt_deg(sh, elbow)
        angles = {"elbow_flexion_deg": elbow_angle, "upper_arm_swing_deg": upper_arm_swing}
        phase = "top_squeeze" if elbow_angle <= 55 else ("bottom_extend" if elbow_angle >= 150 else "curling")
        if upper_arm_swing > 24:
            cues.append("Keep elbows tucked softly at your sides rather than swinging your upper arms.")
            score -= 18

    elif ex in ("shoulder_press", "overhead_press", "bench_press"):
        elbow = lms[f"{side}_elbow"]
        wrist = lms[f"{side}_wrist"]
        elbow_angle = calculate_angle_2d(sh, elbow, wrist)
        torso_lean = _vertical_tilt_deg(sh, hip)
        angles = {"elbow_angle_deg": elbow_angle, "torso_lean_deg": torso_lean}
        phase = "lockout" if elbow_angle >= 160 else ("rack" if elbow_angle <= 95 else "pressing")
        if torso_lean > 20:
            cues.append("Brace your ribs down and avoid leaning backward during the press.")
            score -= 18

    else:
        knee = lms[f"{side}_knee"]
        hip_hinge = calculate_angle_2d(sh, hip, knee)
        torso_lean = _vertical_tilt_deg(sh, hip)
        angles = {"hip_angle_deg": hip_hinge, "torso_lean_deg": torso_lean}
        phase = "hinged" if hip_hinge < 135 else "upright"
        if torso_lean > 58:
            cues.append("Slow down the movement and keep your spine long through the hinge.")
            score -= 14

    if not cues:
        cues.append("Movement alignment looks steady. Keep breathing rhythmically and control the tempo.")

    return {
        "exercise_key": ex,
        "status": "good" if score >= 80 else "adjust",
        "confidence": confidence,
        "tracked_side": side,
        "phase": phase,
        "joint_angles": angles,
        "cues": cues,
        "warnings": warnings,
        "alignment_score": max(0, min(100, score)),
        "limitations_notice": POSE_LIMITATIONS_NOTICE,
    }
