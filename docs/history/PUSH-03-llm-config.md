# 推送清单 03 — LLM 自配

功能名：大模型用户自配

commit message 建议：feat(llm): 用户自配大模型示例与流程

涉及文件：

- config/llm.example.toml — OpenAI 兼容配置示例，字段 provider、base_url、model、api_key_env、timeout，无真实 key。
- skills/llm-config/SKILL.md — 用户自配大模型流程，支持 Codex / OpenAI / Ollama，key 只放环境变量。
