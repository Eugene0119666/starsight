"""Quote, explicitly submit, poll and retrieve generated props."""
import base64
from datetime import datetime, timezone
import json
from threading import Lock
import time
from urllib.error import HTTPError
from urllib.parse import parse_qs, urlsplit

from hi3d_mcp import Hi3D

ORIGIN = 'http://127.0.0.1:8767'


class PropRoutes:
    def init_props(self):
        self.hi3d = Hi3D(ORIGIN)
        self.props = {}
        self.prop_lock = Lock()

    def prop_get(self):
        path = urlsplit(self.path)
        if path.path == '/hi3d/connect':
            self.send_response(302)
            self.send_header('Location', self.server.hi3d.begin())
            self.end_headers()
        elif path.path == '/hi3d/callback':
            params = parse_qs(path.query)
            self.server.hi3d.finish(params.get('state', [''])[0], params.get('code', [''])[0])
            self.send_bytes(200, '<meta charset="utf-8">Hi3D 已连接。请返回场景编辑器。'.encode(), 'text/html; charset=utf-8')
        elif path.path == '/api/hi3d/status':
            self.reply(200, {'connected': bool(self.server.hi3d.token)})
        elif path.path.startswith('/api/hi3d/prop/'):
            parts = path.path.split('/')
            record = self.server.props.get(parts[4])
            if not record or len(parts) > 6:
                self.reply(404, {'error': '找不到这件道具。'})
            elif len(parts) == 6 and parts[5] == 'model':
                self.prop_model(record)
            elif len(parts) == 5:
                self.prop_status(record)
            else:
                self.reply(404, {'error': '找不到这件道具。'})
        else:
            self.reply(404, {'error': '未找到 Hi3D 路径。'})

    def prop_post(self):
        if self.headers.get('Origin') != ORIGIN or self.headers.get('Content-Type') != 'application/json':
            self.reply(403, {'error': '请从本机编辑器发起操作。'})
            return
        size = int(self.headers.get('Content-Length', 0))
        limit = 108*1024*1024 if self.path == '/api/hi3d/quote' else 8192
        if not 0 < size <= limit:
            raise ValueError('最多 4 张参考图，单张最多 20 MiB。')
        payload = json.loads(self.rfile.read(size))
        if self.path == '/api/hi3d/quote':
            references = payload.get('references')
            if references is None:
                references = [payload]
            if not isinstance(references, list) or not 1 <= len(references) <= 4:
                raise ValueError('请选择 1 到 4 张参考图或视频帧。')
            for reference in references:
                mime = reference.get('mime_type')
                if mime not in ('image/png', 'image/jpeg', 'image/webp'):
                    raise ValueError('请选择 PNG、JPG 或 WebP。')
                image = base64.b64decode(reference['image'], validate=True)
                if not 0 < len(image) <= 20*1024*1024:
                    raise ValueError('单张参考图最多 20 MiB。')
            prompt = str(payload.get('prompt', '')).strip()
            if len(prompt) > 1000:
                raise ValueError('提示词最多 1000 字。')
            tokens = [
                self.server.hi3d.call('upload_input', {
                    'image_base64': reference['image'], 'mime_type': reference['mime_type'],
                })['file_token']
                for reference in references
            ]
            quote = self.server.hi3d.call('quote_generation', {
                'file_tokens': tokens, 'prompt': prompt,
                'version': 'v3.0', 'model_type': 'quality', 'generation_type': 'model_with_texture',
                'pbr': True, 'license': 'private',
            })
            identifier = quote['quote_id']
            self.server.props[identifier] = {'quote': quote, 'name': str(payload.get('name') or 'Hi3D 道具')[:90]}
            self.reply(200, {k: quote.get(k) for k in ('quote_id','estimated_points','available_points','expires_at','can_submit')})
        elif self.path == '/api/hi3d/submit':
            identifier = payload['quote_id']
            with self.server.prop_lock:
                record = self.server.props.get(identifier)
                if not record or payload.get('confirmed') is not True:
                    raise ValueError('请先确认本次报价。')
                quote = record['quote']
                if not quote.get('can_submit') or datetime.fromisoformat(quote['expires_at'].replace('Z','+00:00')) <= datetime.now(timezone.utc):
                    raise ValueError('报价已过期或不可提交。')
                if record.get('submitted'):
                    raise ValueError('这笔报价已提交，请查看原任务。')
                record['submitted'] = True
            task = self.server.hi3d.call('create_generation', {'quote_id': identifier, 'confirmed': True})
            record.update(task=task, checked=time.monotonic())
            self.reply(202, {'id':identifier,'status':task['status']})
        else:
            self.reply(404, {'error': '未找到 Hi3D 路径。'})

    def prop_status(self, record):
        with self.server.prop_lock:
            task = record.get('task')
            if not task:
                self.reply(409, {'error': '此报价尚未生成模型。'})
                return
            if task['status'] in ('queued','running','processing','pending') and time.monotonic()-record['checked'] >= (task.get('next_poll_after') or 10):
                task = self.server.hi3d.call('get_task', {'task_id':task['task_id']})
                record.update(task=task, checked=time.monotonic())
        self.reply(200, {**{k:task.get(k) for k in ('status','progress','error','next_poll_after','model_page_url')},'name':record['name']})

    def prop_model(self, record):
        task = record.get('task', {})
        if task.get('status') != 'succeeded':
            self.reply(409, {'error':'模型尚未完成。'})
            return
        with self.server.prop_lock:
            if 'model' not in record:
                output = self.server.hi3d.call('get_task_outputs', {'task_id':task['task_id']})
                record['model'] = self.server.hi3d.fetch_glb(output.get('assets', []))
        self.send_bytes(200, record['model'], 'model/gltf-binary')

    def prop_error(self, error):
        if isinstance(error, HTTPError):
            self.reply(502, {'error':f'Hi3D 服务返回 {error.code}。请检查连接或稍后重试。'})
        else:
            self.reply(400, {'error':str(error)[:400]})
