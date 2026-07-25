#!/usr/bin/env python3
# serve.py — dev server for the voxel game. Same as `python -m http.server`
# but sends Cache-Control: no-store so the browser never serves stale JS
# modules between milestones (SimpleHTTPRequestHandler otherwise allows
# heuristic caching, which mixes old/new modules and breaks the page).
#
# Binds to localhost only: it serves the whole working directory (including
# .git) with no access control, so it must not be reachable from the network.
# Set HOST=0.0.0.0 explicitly to override.
import http.server
import os
import sys


class Handler(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header('Cache-Control', 'no-store')
        super().end_headers()


if __name__ == '__main__':
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8000
    host = os.environ.get('HOST', '127.0.0.1')
    print(f'serving http://{host}:{port}')
    http.server.ThreadingHTTPServer((host, port), Handler).serve_forever()
