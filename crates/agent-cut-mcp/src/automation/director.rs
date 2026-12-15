//! 先按原始语义分数检查缺口，再比较整篇文案的多组镜头方案。
use std::collections::HashSet;

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use super::{
    compose::Visual,
    library::{self, Snapshot},
    vision::{self, Frame, Matches},
    Automation, Result,
};

#[derive(Default, Serialize, Deserialize, Clone, Copy)]
#[serde(rename_all = "lowercase")]
pub(super) enum Style {
    #[default]
    Balanced,
    Documentary,
    Fast,
}

impl Style {
    pub fn transition(self) -> usize {
        match self {
            Self::Balanced => 300,
            Self::Documentary => 500,
            Self::Fast => 80,
        }
    }

    fn cost(self, frames: &[Frame], path: &[usize], idx: usize) -> f64 {
        // 同一镜头的多个代表帧共享使用次数，避免把相邻时间点当成新镜头。
        let current = frames[idx];
        let same = |&prev: &usize| {
            frames[prev].source == current.source && frames[prev].window == current.window
        };
        if path.last().is_some_and(same) {
            return match self {
                Self::Balanced => 0.012,
                Self::Documentary => 0.005,
                Self::Fast => 0.019,
            };
        }
        if path.iter().any(same) {
            return 0.007;
        }
        if let Some(&prev) = path.last() {
            let previous = frames[prev];
            if previous.source == current.source {
                return match self {
                    Self::Documentary if previous.at_ms < current.at_ms => -0.003,
                    Self::Fast => 0.002,
                    _ => 0.,
                };
            }
        }
        0.
    }
}

pub(super) struct Plan {
    pub visuals: Vec<Visual>,
    pub matches: Matches,
    pub summary: Value,
    pub gaps: Vec<usize>,
}

fn contextual_scores(raw: &[Vec<f64>]) -> Vec<Vec<f64>> {
    // 主题分等价于句向量均值与候选向量的内积，不受编码器单句长度上限截断整篇文案。
    let mut theme = vec![0.; raw[0].len()];
    for row in raw {
        for (sum, value) in theme.iter_mut().zip(row) {
            *sum += value / raw.len() as f64;
        }
    }
    raw.iter()
        .enumerate()
        .map(|(i, row)| {
            row.iter()
                .enumerate()
                .map(|(j, &score)| {
                    let before = if i > 0 { raw[i - 1][j] } else { score };
                    let after = raw.get(i + 1).map_or(score, |r| r[j]);
                    score * 0.92 + theme[j] * 0.04 + (before + after) * 0.02
                })
                .collect()
        })
        .collect()
}

fn cosine(a: &[f32], b: &[f32]) -> f64 {
    a.iter()
        .zip(b)
        .map(|(x, y)| f64::from(*x) * f64::from(*y))
        .sum::<f64>()
        .clamp(-1., 1.)
}

fn shortlist(scores: &[f64], frames: &[Frame], limit: usize) -> Vec<usize> {
    let mut order: Vec<usize> = (0..scores.len()).collect();
    order.sort_by(|&a, &b| scores[b].total_cmp(&scores[a]));
    let mut seen = HashSet::new();
    order
        .into_iter()
        .filter(|&idx| seen.insert((frames[idx].source, frames[idx].window)))
        .take(limit)
        .collect()
}

pub(super) fn direct(
    api: &Automation,
    library: &Snapshot,
    lines: &[String],
    style: Style,
    minimum: f64,
) -> Result<Plan> {
    let model = api.vision.as_deref().ok_or(vision::INSTALL)?;
    let queries = vision::encode(model, &api.root, lines, &[])?
        .iter()
        .map(|v| library::vector(v))
        .collect::<Result<Vec<_>>>()?;
    plan_from_queries(api, library, lines, style, minimum, &queries)
}

pub(super) fn plan_from_queries(
    api: &Automation,
    library: &Snapshot,
    lines: &[String],
    style: Style,
    minimum: f64,
    queries: &[Vec<f32>],
) -> Result<Plan> {
    let (sources, stale) = library.available(api);
    let mut visuals = vec![];
    let mut names = vec![];
    let mut frames = vec![];
    let mut raw = vec![vec![]; lines.len()];
    let mut seen = HashSet::new();
    for (name, visual, analysis) in sources {
        let source = visuals.len();
        for scene in &analysis.scenes {
            if !seen.insert(scene.fingerprint) {
                continue;
            }
            let mut frame = Frame::new(source, scene.sample_ms);
            if let Some(len) = visual.duration {
                if !(scene.start_ms <= scene.sample_ms
                    && scene.sample_ms < scene.end_ms
                    && scene.end_ms <= len)
                {
                    return Err("素材库场景边界异常，请重建索引".into());
                }
                frame.window = Some((scene.start_ms, scene.end_ms));
                frame.hard_cut = true;
            }
            for (row, query) in raw.iter_mut().zip(queries) {
                row.push(cosine(&scene.vector, query));
            }
            frames.push(frame);
        }
        visuals.push(visual);
        names.push(name);
    }
    let scores = contextual_scores(&raw);
    let orders: Vec<_> = raw.iter().map(|row| shortlist(row, &frames, 16)).collect();
    let mut gaps = vec![];
    let mut valid = vec![];
    let mut ranked = vec![];
    for (i, (order, row)) in orders.iter().zip(&scores).enumerate() {
        let choices: Vec<_> = order
            .iter()
            .copied()
            .filter(|&idx| raw[i][idx] >= minimum)
            .collect();
        if choices.is_empty() {
            gaps.push(i);
        } else {
            ranked.push(choices);
            valid.push(row.as_slice());
        }
    }
    let path = vision::plan(&valid, &ranked, |path, idx| style.cost(&frames, path, idx));
    let mut chosen = path.into_iter();
    let mut selected = vec![];
    let mut rows = vec![];
    for (i, line) in lines.iter().enumerate() {
        let choice = if gaps.contains(&i) {
            None
        } else {
            chosen.next()
        };
        let describe = |idx: usize| {
            let frame = frames[idx];
            json!({"media":names[frame.source],"sample_ms":frame.at_ms,"score":raw[i][idx],
                "scene_start_ms":frame.window.map(|w|w.0),"scene_end_ms":frame.window.map(|w|w.1)})
        };
        let mut row = if let Some(idx) = choice {
            selected.push(frames[idx]);
            let mut item = describe(idx);
            item["context_score"] = json!(scores[i][idx]);
            item["reason"] = json!(if orders[i][0] == idx {
                "best_match"
            } else {
                "story_plan"
            });
            item
        } else {
            json!({"media":null,"reason":if frames.is_empty(){"no_usable_scene"}else{"below_min_score"}})
        };
        row["segment"] = json!(i);
        row["text"] = json!(line);
        row["alternatives"] = Value::Array(
            orders[i]
                .iter()
                .copied()
                .filter(|&idx| Some(idx) != choice)
                .take(2)
                .map(describe)
                .collect(),
        );
        rows.push(row);
    }
    let summary = json!({"style":style,"min_score":minimum,"stale_files":stale,"candidates":frames.len(),
        "gaps":gaps,"ready":gaps.is_empty()});
    Ok(Plan {
        visuals,
        matches: Matches {
            selected,
            rows,
            sampled_frames: frames.len(),
            cached_frames: frames.len(),
        },
        summary,
        gaps,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn theme_and_neighbor_scores_resolve_ambiguous_line() {
        let raw = vec![vec![0.12, 0.06], vec![0.08, 0.081], vec![0.12, 0.07]];
        let adjusted = contextual_scores(&raw);
        assert!(adjusted[1][0] > adjusted[1][1]);
        assert_eq!(raw[1][1], 0.081);
    }
    #[test]
    fn fast_cut_and_documentary_have_different_reuse_costs() {
        let frames = [Frame::new(0, 0), Frame::new(1, 0)];
        let scores = vec![vec![0.14, 0.06], vec![0.11, 0.10]];
        let ranked = vec![vec![0, 1], vec![0, 1]];
        for (style, expected) in [(Style::Documentary, 0), (Style::Fast, 1)] {
            let path = vision::plan(&scores, &ranked, |path, idx| style.cost(&frames, path, idx));
            assert_eq!(path, vec![0, expected]);
        }
    }
}
