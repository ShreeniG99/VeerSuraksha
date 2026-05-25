from fastapi import FastAPI

app = FastAPI(title="VeerSuraksha ML Service")


@app.get("/v1/health")
def health() -> dict[str, str]:
    return {"status": "ok"}
