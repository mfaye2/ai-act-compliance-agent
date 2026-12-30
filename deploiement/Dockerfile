# Serveur RiskAct AI : seuls les fichiers utiles entrent dans l'image, jamais .env (voir Dockerfile.dockerignore).
FROM python:3.11-slim
WORKDIR /app
ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1 PYTHONPATH=/app/src VECTORSTORE_DIR=/app/index/base COMPTES_DIR=/app/comptes ANONYMIZED_TELEMETRY=False
COPY deploiement/requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY src src
COPY scripts scripts
COPY data data
RUN useradd --uid 1000 riskact && mkdir index comptes && chown riskact index comptes
USER riskact
EXPOSE 8000
CMD ["uvicorn", "complia.web.server:app", "--host", "0.0.0.0", "--port", "8000"]
