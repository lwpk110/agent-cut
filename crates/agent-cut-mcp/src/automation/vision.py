"""本地 SigLIP 2 推理。只读取匿名 RGB 帧和文案，文件选择与剪辑由 Rust 完成。"""

import base64
import hashlib
import json
import os
from pathlib import Path
import sys
import tempfile

import numpy as np
import onnxruntime as ort
from tokenizers import Tokenizer


def session(filename):
    options = ort.SessionOptions()
    options.intra_op_num_threads = 4
    options.log_severity_level = 3
    return ort.InferenceSession(filename, options, providers=["CPUExecutionProvider"])


def embed(model, name, data):
    vectors = model.run(["pooler_output"], {name: data})[0]
    return vectors / np.linalg.norm(vectors, axis=1, keepdims=True)


def visual_vectors(cache):
    model = None
    vectors = []
    sources = []
    hits = 0
    while source := sys.stdin.buffer.read(1):
        sources.append(source)
        pixels = sys.stdin.buffer.read(224 * 224 * 3)
        if len(pixels) != 224 * 224 * 3:
            raise ValueError("画面采样数据不完整")
        # 按解码后的实际像素复用特征，文件同名替换后不会命中旧画面。
        entry = cache / hashlib.sha256(pixels).hexdigest()
        if not entry.is_symlink() and entry.is_file() and entry.stat().st_size == 768 * 4:
            vec = np.fromfile(entry, dtype="<f4", count=768)
            if vec.size == 768 and abs(np.linalg.norm(vec) - 1) < 0.001:
                hits += 1
                vectors.append(vec)
                continue
        if model is None:
            model = session("vision_model_uint8.onnx")
        image = np.frombuffer(pixels, dtype=np.uint8).reshape(1, 224, 224, 3)
        image = image.transpose(0, 3, 1, 2).astype(np.float32) / 127.5 - 1
        vec = embed(model, "pixel_values", image)[0]
        vectors.append(vec)
        # 两个并发任务可以计算同一帧，读者只能看到已经完整写入的向量。
        with tempfile.NamedTemporaryFile(dir=cache, delete=False) as tmp:
            tmp.write(vec.astype("<f4").tobytes())
        try:
            os.replace(tmp.name, entry)
        finally:
            Path(tmp.name).unlink(missing_ok=True)
    return np.stack(vectors), sources, hits


def stable_scenes(images, sources):
    # 近乎静止的连续帧可能因压缩噪声产生分数尖峰。用同一段的平均特征比较素材，
    # 保留原始帧得分供剪辑选择采样点。每段都与首帧比较以免缓慢变化累积成跨场景合并。
    scenes = images.copy()
    sizes = []
    start = 0
    while start < len(images):
        end = start + 1
        while (end < len(images) and sources[end] == sources[start]
               and images[start] @ images[end] >= 0.98):
            end += 1
        if end - start > 1:
            center = images[start:end].mean(axis=0)
            scenes[start:end] = center / np.linalg.norm(center)
        sizes.append(end - start)
        start = end
    return scenes, sizes


def text_vectors(lines):
    tokenizer = Tokenizer.from_file("tokenizer.json")
    tokenizer.enable_truncation(max_length=64)
    tokenizer.enable_padding(length=64, pad_id=0, pad_token="<pad>")
    # 只统一检索用的句末标点。逐句推理，避免动态量化范围受同批其他句子影响。
    encoder = session("text_model_int8.onnx")
    vectors = []
    for line in lines:
        query = line.lower().rstrip("。！？!?；;.…") + "."
        tokens = np.array([tokenizer.encode(query).ids], dtype=np.int64)
        vectors.append(embed(encoder, "input_ids", tokens)[0])
    return np.stack(vectors)


def main():
    request = json.loads(sys.stdin.buffer.readline())
    # 素材入库与文案查询分别只初始化所需的编码器。向量随快照保存，清理缓存不影响检索。
    if request.get("encode") == "text":
        vectors = text_vectors(request["lines"])
    else:
        images, sources, hits = visual_vectors(Path(request["cache"]))
        vectors = images
    if "encode" in request:
        print(json.dumps([base64.b64encode(v.astype("<f4").tobytes()).decode("ascii")
                          for v in vectors]))
        return
    text = text_vectors(request["lines"])
    scenes, sizes = stable_scenes(images, sources)
    scores = (text @ scenes.T).clip(-1, 1)
    frame_scores = (text @ images.T).clip(-1, 1)
    print(json.dumps({"scores": scores.tolist(), "frame_scores": frame_scores.tolist(),
                      "scene_sizes": sizes, "hits": hits}, allow_nan=False))


if __name__ == "__main__":
    main()
