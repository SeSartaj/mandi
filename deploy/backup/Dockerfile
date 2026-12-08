FROM postgres:17.12-bookworm
RUN apt-get update && apt-get install -y --no-install-recommends age rclone redis-tools python3 ca-certificates && rm -rf /var/lib/apt/lists/*
COPY backup.py /opt/backup.py
ENTRYPOINT ["python3", "/opt/backup.py"]
