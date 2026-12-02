FROM python:3.12-slim@sha256:2f17fc044b579bab302c2e8054d3a686e2cb9a83de48e70534b94cd8ebbe06a9
COPY --from=ghcr.io/astral-sh/uv:0.12.19 /uv /bin/uv

ENV PYTHONUNBUFFERED=1

WORKDIR /app

COPY backend/requirements.lock /app/requirements.lock
RUN uv pip install --system --no-cache --require-hashes --only-binary=:all: -r /app/requirements.lock

RUN useradd --create-home --uid 10001 --shell /usr/sbin/nologin appuser \
    && chown -R appuser:appuser /home/appuser /app

COPY --chown=appuser:appuser backend/app /app/app
COPY --chown=appuser:appuser backend/data /app/data
COPY --chown=appuser:appuser package.json /app/package.json

# Pre-compile Python bytecode (.pyc) for faster startup
RUN python -m compileall -q /app/app

USER appuser

EXPOSE 8000

CMD ["sh", "-c", "uvicorn app.main:app --host 0.0.0.0 --port ${PORT:-${BACKEND_PORT:-8000}} --no-proxy-headers"]
