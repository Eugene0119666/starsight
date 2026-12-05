"""Local photo-to-GLB service for the scene editor."""
import argparse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import math
from pathlib import Path
import re
import shutil
import struct
import subprocess
import tempfile
from threading import Lock, Thread
from uuid import uuid4

import trimesh

ROOT = Path(__file__).resolve().parent
PAGE = ROOT / "Scene Builder - Photos to 3D.html"
LIMIT = 384 * 1024 * 1024
FORMATS = {".jpg", ".jpeg", ".png", ".heic", ".heif", ".webp"}


class CaptureServer(ThreadingHTTPServer):
    def __init__(self, port, binary, storage):
        super().__init__(("127.0.0.1", port), Handler)
        self.binary = binary
        self.storage = storage
        self.jobs = {}
        self.worker = Lock()

    def reconstruct(self, job, directory, width):
        try:
            output = directory / "mesh"
            output.mkdir()
            process = subprocess.run(
                [str(self.binary), str(directory / "photos"), str(output)],
                stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, timeout=1800,
            )
            if process.returncode:
                raise RuntimeError(process.stderr.strip() or "摄影测量没有生成模型。")
            models = sorted(output.rglob("*.obj"))
            if len(models) != 1:
                raise RuntimeError("摄影测量没有返回可转换的 OBJ。")
            model = trimesh.load(models[0], force="scene", process=False)
            if not model.geometry or sum(len(mesh.faces) for mesh in model.geometry.values()) < 100:
                raise RuntimeError("重建的几何不足，请补拍相邻视角。")
            observed_width = float(model.extents[0])
            if not math.isfinite(observed_width) or observed_width <= 0:
                raise RuntimeError("模型缺少可校准的宽度。")
            model.apply_scale(width / observed_width)
            model.export(directory / "scene.glb", file_type="glb")
            job.update(status="ready")
        except (OSError, ValueError, RuntimeError, subprocess.SubprocessError) as exc:
            job.update(status="error", error=str(exc)[-800:])
        finally:
            shutil.rmtree(directory / "photos", ignore_errors=True)
            self.worker.release()


class Handler(BaseHTTPRequestHandler):
    def send_bytes(self, status, data, content_type):
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(data)

    def reply(self, status, data):
        self.send_bytes(status, json.dumps(data, ensure_ascii=False).encode(), "application/json; charset=utf-8")

    def do_GET(self):
        if self.path == "/":
            self.send_bytes(200, PAGE.read_bytes(), "text/html; charset=utf-8")
            return
        match = re.fullmatch(r"/api/recon/([a-f0-9]{32})(/model)?", self.path)
        job = self.server.jobs.get(match[1]) if match else None
        if not job:
            self.reply(404, {"error": "找不到该重建任务。"})
        elif not match[2]:
            self.reply(200, job.copy())
        elif job["status"] == "ready":
            model = self.server.storage / match[1] / "scene.glb"
            self.send_bytes(200, model.read_bytes(), "model/gltf-binary")
        else:
            self.reply(409, {"error": "模型还未生成。"})

    def do_POST(self):
        if (self.path != "/api/recon" or self.headers.get("Origin") != f"http://127.0.0.1:{self.server.server_port}"
                or self.headers.get("Content-Type") != "application/octet-stream"):
            self.reply(403, {"error": "请从本机编辑器提交照片。"})
            return
        if not self.server.worker.acquire(blocking=False):
            self.reply(409, {"error": "已有重建任务正在运行。"})
            return
        directory = None
        try:
            length = int(self.headers.get("Content-Length", 0))
            if not 4 < length <= LIMIT:
                raise ValueError("照片总大小须在 384 MiB 以内。")
            meta_size = struct.unpack("<I", self.rfile.read(4))[0]
            if not 0 < meta_size < 65536:
                raise ValueError("无效的照片清单。")
            manifest = json.loads(self.rfile.read(meta_size))
            if not isinstance(manifest, dict):
                raise ValueError("无效的照片清单。")
            width = float(manifest["width"])
            if not math.isfinite(width) or not 0.1 <= width <= 150:
                raise ValueError("请填写有效的实测净宽。")
            items = manifest["photos"]
            if not isinstance(items, list) or not 24 <= len(items) <= 160:
                raise ValueError("请提供 24 到 160 张现场照片作为初次重建输入。")
            if any(not isinstance(item["size"], int) or not 0 < item["size"] <= 30*1024*1024
                   or Path(item["name"]).suffix.lower() not in FORMATS for item in items):
                raise ValueError("请使用受支持的原始照片，单张最多 30 MiB。")
            if sum(item["size"] for item in items) + meta_size + 4 != length:
                raise ValueError("照片长度与清单不一致。")
            identifier = uuid4().hex
            directory = self.server.storage / identifier
            photos = directory / "photos"
            photos.mkdir(parents=True)
            for i, item in enumerate(items, 1):
                data = self.rfile.read(item["size"])
                if len(data) != item["size"]:
                    raise ValueError("照片传输中断。")
                (photos / f"{i:04d}{Path(item['name']).suffix.lower()}").write_bytes(data)
            job = {"status": "running"}
            self.server.jobs[identifier] = job
            Thread(target=self.server.reconstruct, args=(job, directory, width), daemon=True).start()
        except (ValueError, TypeError, KeyError, OSError, struct.error) as exc:
            if directory:
                shutil.rmtree(directory, ignore_errors=True)
            self.server.worker.release()
            self.reply(400, {"error": str(exc)})
            return
        self.reply(202, {"id": identifier})


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=8766)
    args = parser.parse_args()
    with tempfile.TemporaryDirectory(prefix="scene-reconstruction-") as scratch:
        storage = Path(scratch)
        binary = storage / "capture"
        subprocess.run(["swiftc", "-parse-as-library", str(Path(__file__).with_name("Capture.swift")),
                        "-o", str(binary)], check=True)
        subprocess.run([str(binary), "--check"], check=True)
        with CaptureServer(args.port, binary, storage) as server:
            print(f"http://127.0.0.1:{args.port}/", flush=True)
            server.serve_forever()


if __name__ == "__main__":
    main()
