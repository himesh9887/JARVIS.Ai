from __future__ import annotations

from video_director import run_intelligent_director


def test_8_categories() -> None:
    cases = [
        ("talking_head_creator.mp4", {"duration_sec": 12.0, "width": 1080, "height": 1920, "fps": 30}, {"frames": {"motion_score": 5.0, "avg_brightness": 120.0, "blur_score": 250.0}, "scenes": [{}]}, {"face_ratio": 0.9}, None, "talking_head", "corporate", False),
        ("rahul_wedding_highlights.mp4", {"duration_sec": 18.0, "width": 1080, "height": 1920, "fps": 30}, {"frames": {"motion_score": 18.0, "avg_brightness": 95.0, "blur_score": 180.0}, "scenes": [{}]}, {"face_ratio": 0.3}, None, "wedding", "warm", True),
        ("manali_travel_vlog.mp4", {"duration_sec": 15.0, "width": 1080, "height": 1920, "fps": 30}, {"frames": {"motion_score": 32.0, "avg_brightness": 140.0, "blur_score": 300.0}, "scenes": [{}]}, {"face_ratio": 0.1}, None, "travel_vlog", "vibrant", True),
        ("founder_podcast_ep12.mp4", {"duration_sec": 25.0, "width": 1920, "height": 1080, "fps": 30}, {"frames": {"motion_score": 3.0, "avg_brightness": 115.0, "blur_score": 220.0}, "scenes": [{}]}, {"face_ratio": 0.8}, None, "podcast", "documentary", False),
        ("valorant_gaming_clutch.mp4", {"duration_sec": 14.0, "width": 1920, "height": 1080, "fps": 60}, {"frames": {"motion_score": 45.0, "avg_brightness": 105.0, "blur_score": 400.0}, "scenes": [{}]}, {"face_ratio": 0.0}, None, "gaming", "vibrant", False),
        ("new_product_ad_launch.mp4", {"duration_sec": 10.0, "width": 1080, "height": 1920, "fps": 30}, {"frames": {"motion_score": 22.0, "avg_brightness": 130.0, "blur_score": 350.0}, "scenes": [{}]}, {"face_ratio": 0.2}, None, "product_ad", "teal_orange", True),
        ("python_tutorial_step1.mp4", {"duration_sec": 20.0, "width": 1920, "height": 1080, "fps": 30}, {"frames": {"motion_score": 4.0, "avg_brightness": 125.0, "blur_score": 500.0}, "scenes": [{}]}, {"face_ratio": 0.5}, None, "educational", "natural", False),
        ("outdoor_action_shot.mp4", {"duration_sec": 9.0, "width": 1080, "height": 1920, "fps": 30}, {"frames": {"motion_score": 55.0, "avg_brightness": 135.0, "blur_score": 600.0}, "scenes": [{}]}, {"face_ratio": 0.0}, None, "cinematic", "teal_orange", True),
    ]

    for fname, minfo, analysis, vextra, trans, exp_cat, exp_color, exp_slow in cases:
        res = run_intelligent_director(fname, minfo, analysis, vextra, trans)
        assert res["detected_category"] == exp_cat, f"{fname}: got {res['detected_category']}"
        assert res["recommended_color_preset"] == exp_color, f"{fname}: got {res['recommended_color_preset']}"
        mid_op = next(d for d in res["decisions"] if d["operation_id"] == "op_highlight_mid")
        is_slow = mid_op["operation_type"] == "slow_motion_3d"
        assert is_slow == exp_slow, f"{fname}: expected slow_mo={exp_slow}, got {is_slow}"
        assert len(res["decisions"]) >= 4
        print(f"PASS Category '{exp_cat}': color={exp_color}, slow_mo={is_slow}, conf={int(res['category_confidence']*100)}%")

    print("ALL 8 VIDEO DIRECTOR CATEGORY TESTS PASSED!")


if __name__ == "__main__":
    test_8_categories()
