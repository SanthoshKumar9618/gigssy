# syntax=docker/dockerfile:1.7
# One image, two roles: API (default CMD) and worker (override CMD in Cloud Run).

FROM python:3.12-slim AS build
ENV PIP_NO_CACHE_DIR=1 PIP_DISABLE_PIP_VERSION_CHECK=1
WORKDIR /app
RUN pip install uv==0.13.17
COPY pyproject.toml uv.lock ./
# Deployed image = base deps + the real vendor adapters (GCS/FCM auth, Razorpay SDK).
# Exact versions from uv.lock, checked by hash. If pyproject.toml changed without a new lock,
# the build stops here instead of quietly picking other versions.
RUN uv lock --check \
 && uv export --frozen --no-emit-project --extra gcp --extra razorpay -q -o requirements.txt \
 && pip wheel --require-hashes --wheel-dir /wheels -r requirements.txt

FROM python:3.12-slim AS runtime
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 PORT=8080
RUN useradd --create-home --uid 10001 app
WORKDIR /app
COPY --from=build /wheels /wheels
RUN pip install --no-cache-dir --no-index --no-deps /wheels/* && rm -rf /wheels
COPY --chown=app:app gigssy ./gigssy
COPY --chown=app:app migrations ./migrations
COPY --chown=app:app alembic.ini gunicorn.conf.py ./
COPY --chown=app:app sql ./sql
USER app
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s CMD python -c "import urllib.request,os;urllib.request.urlopen(f'http://127.0.0.1:{os.environ[\"PORT\"]}/healthz')"
# API: settings in gunicorn.conf.py. No shell in between, so the stop signal reaches gunicorn.
CMD ["gunicorn", "gigssy.main:app"]
# Worker role (Cloud Run 'worker' service): CMD ["python", "-m", "gigssy.workers"]
