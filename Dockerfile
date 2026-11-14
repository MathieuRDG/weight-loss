FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    BALANCE_DATA_DIR=/data \
    BALANCE_HOST=0.0.0.0 \
    BALANCE_PORT=8080

WORKDIR /opt/balance
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt \
 && useradd --system --uid 1000 --home-dir /data balance \
 && mkdir -p /data && chown balance:balance /data
COPY app ./app

USER balance
VOLUME ["/data"]
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s \
  CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8080/api/health', timeout=4)"
CMD ["python", "-m", "app"]
