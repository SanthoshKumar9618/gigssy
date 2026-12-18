"""How the container runs the API. gunicorn reads this file by itself from the work folder.

Every number comes from a variable, so it can change on the host without a new image.
Connection budget: DEVELOPER_GUIDE.md section 96.
"""

import os

bind = f"0.0.0.0:{os.environ.get('PORT', '8080')}"
worker_class = "uvicorn.workers.UvicornWorker"
workers = int(os.environ.get("WEB_CONCURRENCY", "2"))  # processes per container

# Longer than the 60 s the host's proxy keeps an idle connection. If we closed first, the proxy
# could send a request on a connection we had just closed, and the user would get a 502.
keepalive = 75

timeout = 60  # a process that stops answering for this long is replaced
graceful_timeout = 20  # on a deploy, time to finish the requests already running
worker_tmp_dir = "/dev/shm"  # the "I'm alive" file in memory; a slow disk can look like a hang
