"""Local, per-launch Hi3D OAuth and Streamable HTTP MCP client."""
import base64
import hashlib
import json
import secrets
import time
from threading import Lock
from urllib.error import HTTPError
from urllib.parse import urlencode, urlparse
from urllib.request import Request, urlopen

RESOURCE = 'https://agent.hi3d.ai/mcp'
SITE = 'https://www.hi3d.ai'
AUTH_API = SITE + '/aigc/api/auth/mcp'
SCOPES = 'account:read generation:create task:read'


class Hi3D:
    def __init__(self, origin):
        self.redirect = origin + '/hi3d/callback'
        self.client_id = None
        self.pending = {}
        self.token = None
        self.expires = 0
        self.session = None
        self.protocol = '2025-03-26'
        self.lock = Lock()

    def begin(self):
        with self.lock:
            if not self.client_id:
                result = self.request(AUTH_API + '/register', {
                    'client_name': 'Scene Builder Local', 'redirect_uris': [self.redirect],
                    'token_endpoint_auth_method': 'none',
                    'grant_types': ['authorization_code', 'refresh_token'],
                    'response_types': ['code'],
                })
                self.client_id = result['client_id']
            state, verifier = secrets.token_urlsafe(32), secrets.token_urlsafe(48)
            self.pending = {state: (verifier, time.monotonic()+600)}
            challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).decode().rstrip('=')
        return SITE + '/authorize?' + urlencode({
            'response_type': 'code', 'client_id': self.client_id, 'redirect_uri': self.redirect,
            'scope': SCOPES, 'state': state, 'code_challenge': challenge,
            'code_challenge_method': 'S256', 'resource': RESOURCE,
        })

    def finish(self, state, code):
        with self.lock:
            pending = self.pending.pop(state, None)
            if not pending or pending[1] < time.monotonic() or not code:
                raise ValueError('Hi3D 授权已失效，请重新连接。')
            self.exchange({
                'grant_type': 'authorization_code', 'code': code, 'code_verifier': pending[0],
                'redirect_uri': self.redirect, 'client_id': self.client_id, 'resource': RESOURCE,
            })

    def exchange(self, fields):
        previous = self.token or {}
        result = self.request(AUTH_API + '/token', fields, form=True)
        self.token = {**previous, **result}
        self.expires = time.monotonic() + int(result.get('expires_in', 3600))
        self.session = None

    @staticmethod
    def request(url, body, form=False):
        data = urlencode(body).encode() if form else json.dumps(body).encode()
        headers = {'Content-Type': 'application/x-www-form-urlencoded' if form else 'application/json'}
        with urlopen(Request(url, data=data, headers=headers), timeout=35) as response:
            return json.load(response)

    def rpc(self, payload):
        headers = {'Authorization': 'Bearer ' + self.token['access_token'],
                   'Content-Type': 'application/json', 'Accept': 'application/json, text/event-stream',
                   'MCP-Protocol-Version': self.protocol}
        if self.session:
            headers['Mcp-Session-Id'] = self.session
        with urlopen(Request(RESOURCE, data=json.dumps({'jsonrpc': '2.0', **payload}).encode(),
                             headers=headers), timeout=65) as response:
            self.session = response.headers.get('Mcp-Session-Id', self.session)
            if response.status == 202:
                return {}
            if response.headers.get_content_type() == 'text/event-stream':
                parts = []
                for raw in response:
                    line = raw.decode().rstrip('\r\n')
                    if line.startswith('data:'):
                        parts.append(line[5:].lstrip())
                    elif not line and parts:
                        value = json.loads('\n'.join(parts))
                        parts.clear()
                        if value.get('id') == payload.get('id') and ('result' in value or 'error' in value):
                            break
                else:
                    raise RuntimeError('Hi3D 没有返回 MCP 响应。')
            else:
                value = json.load(response)
        if 'error' in value:
            raise RuntimeError(value['error'].get('message', 'Hi3D MCP 请求失败。'))
        return value.get('result', {})

    def call(self, name, args):
        with self.lock:
            if not self.token:
                raise ValueError('请先连接 Hi3D。')
            if self.expires < time.monotonic()+15:
                if not self.token.get('refresh_token'):
                    raise ValueError('Hi3D 授权到期，请重新连接。')
                self.exchange({'grant_type': 'refresh_token', 'refresh_token': self.token['refresh_token'],
                               'client_id': self.client_id, 'resource': RESOURCE})
            if not self.session:
                opened = self.rpc({'id': 1, 'method': 'initialize', 'params': {
                    'protocolVersion': self.protocol, 'capabilities': {},
                    'clientInfo': {'name': 'scene-builder-local', 'version': '1.0'},
                }})
                self.protocol = opened.get('protocolVersion', self.protocol)
                self.rpc({'method': 'notifications/initialized'})
            result = self.rpc({'id': 2, 'method': 'tools/call', 'params': {'name': name, 'arguments': args}})
            value = result.get('structuredContent')
            if value is None:
                message = next((block['text'] for block in result.get('content', []) if block.get('type') == 'text'), '{}')
                try:
                    value = json.loads(message)
                except ValueError:
                    raise RuntimeError(message)
            if result.get('isError') or 'error' in value and not value.get('task_id'):
                raise RuntimeError(value.get('message') or str(value.get('error')) or 'Hi3D 操作失败。')
            return value

    @staticmethod
    def fetch_glb(assets):
        for asset in assets:
            url = asset.get('url', '')
            host = urlparse(url).hostname
            if str(asset.get('format', '')).upper() != 'GLB' or not host or urlparse(url).scheme != 'https':
                continue
            if not (host.endswith('.zaohaowu.net') or host.endswith('.hi3d.ai')):
                continue
            try:
                with urlopen(url, timeout=45) as response:
                    model = response.read(201*1024*1024)
                if model[:4] == b'glTF' and len(model) <= 200*1024*1024:
                    return model
            except (HTTPError, OSError):
                continue
        raise RuntimeError('Hi3D 已生成模型，但暂时无法下载 GLB。')
