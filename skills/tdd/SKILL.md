# tdd — 红绿重构，先写失败测试

Matt Pocock 式小 skill：不要一次写完整功能再测。先让测试变红，再写最少代码让它变绿，最后重构。

## 什么时候用

- 写 `agent-cut-core` 的 timeline、render、media 等纯逻辑时。
- 修 bug 时，先写一个能复现 bug 的测试。
- 改动可能破坏 timeline JSON 兼容性时。

## 流程

1. 红：先写一个失败测试。只测一个行为，名字说清在测什么。
   例如：`parses_prototype_timeline`——解析原型 timeline，4 个片段、3 个 fade、bgm 为 null，总时长等于片段和减去转场重叠。
2. 绿：写最少代码让测试通过。不要顺手加功能，不要重构。
3. 重构：测试全绿之后再整理代码，整理完再跑一遍测试。
4. 回归：每次改动都跑 `cargo test`，红了就停下来修，不要继续加功能。

## 规则

- 测试只测行为，不测实现细节。改实现不应该要改测试。
- 一个测试只断言一件事，失败时一眼能看出是哪条规则坏了。
- timeline 兼容性测试是必备项：Python 原型的 `timeline-csjn-test.json` 字段必须能被 Rust 解析，反过来 Rust 生成的 timeline 也要能被 Python `render.py` 读。
- 不要为了测试通过而放宽校验。例如转场比片段长、bgm 音量超出 0-1、字幕 start >= end，都必须报错。

## 本仓库的测试入口

```bash
cargo test -p agent-cut-core
cargo fmt --check
cargo clippy -p agent-cut-core -- -D warnings
```

CI 里同样跑这三条（见 `.github/workflows/ci.yml`）。本地没装 Rust 工具链时不要假装跑过，写明“未在本地验证，需在 CI 或用户机器上跑”。
