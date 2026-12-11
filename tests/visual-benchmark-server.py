"""Loopback-only visual test server; no database, commercial writes or credentials."""
import argparse
import functools
import http.server
import json
from pathlib import Path
from urllib.parse import urlsplit

class Handler(http.server.SimpleHTTPRequestHandler):
    def send_json(self, data, status=200):
        body=json.dumps(data,ensure_ascii=False).encode()
        self.send_response(status)
        self.send_header("Content-Type","application/json")
        self.send_header("Cache-Control","no-store")
        self.send_header("Content-Length",str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        path=urlsplit(self.path).path
        if path=="/api/catalog":
            return self.send_json(json.loads((Path(self.directory)/"cardapio.json").read_text()))
        if path=="/api/store-status":
            return self.send_json({"enabled":True,"open":False,"reason":"scheduled_closed","date":"2026-12-10","canSubscribe":False,"demoAvailable":False,"timeZone":"America/Sao_Paulo"})
        if path.startswith("/api/"):
            return self.send_json({"error":"Isolated visual QA: route disabled"},503)
        return super().do_GET()

    def do_POST(self):
        self.send_json({"error":"Writes forbidden in visual QA"},405)

if __name__=="__main__":
    p=argparse.ArgumentParser()
    p.add_argument("root")
    p.add_argument("port",type=int)
    a=p.parse_args()
    http.server.ThreadingHTTPServer(("127.0.0.1",a.port),functools.partial(Handler,directory=a.root)).serve_forever()
