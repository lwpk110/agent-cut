#!/usr/bin/env python3
"""平台侧 stdio 调用示例。默认离线，使用百炼时须显式传入 --bailian。"""

import argparse
import json
import os
from pathlib import Path
import subprocess
import sys
import time


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("request", type=Path, help="只包含工具参数的 JSON 文件")
    parser.add_argument("--tool", default="compose_video", choices=[
        "create_voice", "synthesize_speech", "compose_video", "match_media", "index_media", "produce_video", "job_status",
    ])
    parser.add_argument("--bailian", action="store_true", help="启用可能产生费用的百炼请求")
    parser.add_argument("--server", type=Path, default=Path(__file__).resolve().parents[1]
                        / "target" / "release" / ("agent-cut-mcp.exe" if os.name == "nt" else "agent-cut-mcp"))
    options = parser.parse_args()
    arguments = json.loads(options.request.read_text(encoding="utf-8"))
    if not isinstance(arguments, dict) or not arguments.get("job_id"):
        parser.error("请求 JSON 必须包含 job_id")
    command = [str(options.server.resolve()), "--automation"]
    if options.bailian:
        command.append("--bailian")
    if options.tool != "job_status":
        arguments.setdefault("background", True)

    process = subprocess.Popen(command, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                               encoding="utf-8", text=True)
    sequence = 0

    def rpc(method, params, notify=False):
        nonlocal sequence
        request = {"jsonrpc": "2.0", "method": method, "params": params}
        if not notify:
            sequence += 1
            request["id"] = sequence
        process.stdin.write(json.dumps(request, ensure_ascii=False) + "\n")
        process.stdin.flush()
        if notify:
            return
        for line in process.stdout:
            message = json.loads(line)
            if message.get("id") != sequence:
                continue
            if "error" in message:
                raise RuntimeError(message["error"]["message"])
            return message["result"]
        raise RuntimeError("服务进程已退出，请检查启动参数和环境变量")

    try:
        rpc("initialize", {"protocolVersion": "2025-03-26", "capabilities": {},
                           "clientInfo": {"name": "platform-example", "version": "1.0"}})
        rpc("notifications/initialized", {}, notify=True)
        tool = options.tool
        deadline = time.monotonic() + 3600
        while True:
            result = rpc("tools/call", {"name": tool, "arguments": arguments})["structuredContent"]
            if options.tool == "job_status" or result.get("status") not in ("running", "deploying"):
                print(json.dumps(result, ensure_ascii=False, indent=2))
                return 0 if result.get("ok") else 1
            if time.monotonic() > deadline:
                raise RuntimeError("等待超时，请使用原 job_id 查询，不要自动新建计费任务")
            time.sleep(1)
            tool = "job_status"
            arguments = {"job_id": arguments["job_id"]}
    finally:
        process.stdin.close()
        process.wait()


if __name__ == "__main__":
    try:
        sys.exit(main())
    except (RuntimeError, OSError, ValueError) as error:
        sys.exit(str(error))
