#!/usr/bin/env python3
"""为 agent-cut MCP 单独安装本机图文匹配环境。运行服务时不联网加载模型。"""

import hashlib
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import urllib.request
import venv

REVISION = "dedd1e35000301332db9d8d769b3c0f9d5af72ad"
MODEL = "onnx-community/siglip2-base-patch16-224-ONNX"
FILES = {
    "onnx/vision_model_uint8.onnx": "5f2b401c1a4fc095702a5d45348e17ad46c4f87064085365b43c6e8eaa5c0070",
    "onnx/text_model_int8.onnx": "3a0603d3a00c05a80a6ded4743c16aaac7b1e62cdcc7e362e7ce418659b96400",
    "tokenizer.json": "cb9140fae3ac5122c972d37adf83e1248471a38147ad76f8215c8872c6fd8322",
}
PACKAGES = ["onnxruntime==1.23.2", "tokenizers==0.22.1", "numpy==2.3.5"]


def sha256(path):
    with path.open("rb") as handle:
        return hashlib.file_digest(handle, "sha256").hexdigest()


def download(root, name, checksum):
    target = root / Path(name).name
    if target.is_file() and sha256(target) == checksum:
        return
    print(f"下载并校验 {name}", flush=True)
    url = f"https://huggingface.co/{MODEL}/resolve/{REVISION}/{name}"
    with tempfile.TemporaryDirectory(dir=root) as tmp:
        partial = Path(tmp) / "weights"
        with urllib.request.urlopen(url, timeout=120) as response, partial.open("wb") as out:
            shutil.copyfileobj(response, out, 1024 * 1024)
        if sha256(partial) != checksum:
            sys.exit(f"{name} 校验不通过，未安装")
        partial.replace(target)


def main():
    if sys.version_info < (3, 11):
        sys.exit("请使用 Python 3.11 或更高版本运行安装脚本")
    default = Path.home() / ".local/share/agent-cut/vision-siglip2"
    root = Path(os.environ.get("AGENT_CUT_VISION_DIR", default)).expanduser()
    if not root.is_absolute() or root == root.parent:
        sys.exit("AGENT_CUT_VISION_DIR 需要使用独立目录的绝对路径")
    root.mkdir(parents=True, exist_ok=True)
    for name, checksum in FILES.items():
        download(root, name, checksum)
    env = root / "venv"
    python = env / ("Scripts/python.exe" if os.name == "nt" else "bin/python")
    if not python.exists():
        venv.create(env, with_pip=True)
    subprocess.run([python, "-I", "-m", "pip", "install", "--disable-pip-version-check",
                    "--only-binary=:all:", *PACKAGES], check=True)
    # 先验证 CPU 可以初始化两个模型，避免服务在收到计费任务时才发现安装不完整。
    subprocess.run([python, "-I", "-c", """
from tokenizers import Tokenizer
from onnxruntime import InferenceSession
Tokenizer.from_file("tokenizer.json")
for path in ("vision_model_uint8.onnx", "text_model_int8.onnx"):
    InferenceSession(path, providers=["CPUExecutionProvider"])
"""], check=True, cwd=root)
    (root / "ready").write_text(REVISION, encoding="ascii")
    print(f"本地视觉模型已安装至 {root}，请重新启动 MCP 服务")


if __name__ == "__main__":
    main()
