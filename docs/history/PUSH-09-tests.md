# 推送清单 09 — 边界测试补齐

功能名：边界测试补齐（6 → 16 个通过）

commit message 建议：test(core): 补 timeline / render / media 边界测试

涉及文件：

- crates/agent-cut-core/src/timeline.rs — 新增 rejects_zero_duration_clip、rejects_subtitle_out_of_bounds（越界、负数、倒序）、rejects_transition_longer_than_clip、rejects_illegal_aspect；字幕校验已加越界拒绝。
- crates/agent-cut-core/src/render.rs — 新增 transition_overlap_calculation_is_correct（总时长 5.5、xfade offset 2.500、淡出起点 5.000）、subtitle_time_is_correct（ASS 时间与分辨率）。
- crates/agent-cut-core/src/media.rs — 新增 kind_by_extension_is_case_insensitive、search_empty_query_returns_all、missing_path_does_not_panic_and_stays_unprobed、add_root_dedups。
