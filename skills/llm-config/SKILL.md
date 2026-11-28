# llm-config — 用户自配大模型

大模型由用户自己配，自己换，自己撤。Agent 不替用户选模型，不存 key。

## 配置文件

- 示例：`config/llm.example.toml`，仓库里只有这个。
- 用户自己的配置：复制成 `config/llm.toml`，此文件不进仓库。
- 字段：`provider`、`base_url`、`model`、`api_key_env`、`timeout_secs`。
- `api_key_env` 只写环境变量名，例如 `AGENT_CUT_LLM_API_KEY`，不写真实 key。

## 支持的提供方

- Codex：OpenAI 兼容接口，`provider = "codex"`。
- OpenAI 兼容接口：任何 base_url 以 `/v1` 结尾的服务。
- Ollama：本地模型，`base_url = "http://localhost:11434/v1"`，本地跑，不联网也行。
- 换模型只改配置，不改代码。

## 流程

1. 用户说要用什么模型，Agent 先问 base_url 和 model，没有就按示例里的占位写清楚“待用户填”。
2. 用户在本地设环境变量，例如：`export AGENT_CUT_LLM_API_KEY="你的 key"`，不要发在聊天里，不要写进文件。
3. Agent 读配置时只读 `api_key_env` 这个名字去取环境变量，取不到就报错停下，不要猜、不要用默认值、不要联网去找 key。
4. 调用失败先报 provider、base_url、model 和错误码，不重试、不换模型、不把 key 打进日志。

## 禁止

- 禁止把真实 key、token 写进 .toml、.md、.json、代码、日志、commit message。
- 禁止把用户的 key 发给第三方、发给其他模型、放进 prompt 里。
- 禁止默认用某个付费模型。用户没配之前，Agent 只做不需要大模型的本地规划（timeline 校验、渲染规划）。
