import io
import os
import soundfile as sf
import torch
import torchaudio
from fastapi import FastAPI, File, Form, UploadFile
from transformers import AutoModel

app = FastAPI(title="SplitVoice IndicConformer STT")

MODEL_ID = os.environ.get("INDIC_MODEL_ID", "ai4bharat/indic-conformer-600m-multilingual")
_model = None


def get_model():
    global _model
    if _model is None:
        _model = AutoModel.from_pretrained(MODEL_ID, trust_remote_code=True)
        _model.eval()
    return _model


@app.get("/health")
def health():
    return {"status": "ok", "model": MODEL_ID}


@app.post("/transcribe")
async def transcribe(
    file: UploadFile = File(...),
    language: str = Form("ta"),
):
    raw = await file.read()
    data, sr = sf.read(io.BytesIO(raw), dtype="float32")
    wav = torch.from_numpy(data)
    if wav.ndim > 1:
        wav = wav.mean(dim=1)
    wav = wav.unsqueeze(0)
    if sr != 16000:
        wav = torchaudio.functional.resample(wav, sr, 16000)

    lang_code = language if language in ("ta", "hi", "en") else "hi"
    model = get_model()
    with torch.no_grad():
        transcript = model(wav, lang_code, "ctc")

    return {"transcript": str(transcript).strip(), "language": lang_code}
