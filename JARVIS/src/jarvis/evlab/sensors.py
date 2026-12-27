"""Local camera and speech using E.V. Lab's own model files."""
import os
import re
import threading
from functools import lru_cache
from pathlib import Path

import numpy as np

MODEL_ROOT = Path(os.environ.get("LOCALAPPDATA", Path.home())) / "EV Apartment Lab" / "models"
VISION_LOCK = threading.Lock()


class Moonshine:
    def __init__(self):
        import sherpa_onnx
        folder = MODEL_ROOT / "phone" / "sherpa-onnx-moonshine-base-en-int8"
        files = [str(folder / n) for n in ("preprocess.onnx", "encode.int8.onnx", "uncached_decode.int8.onnx",
                                          "cached_decode.int8.onnx", "tokens.txt")]
        self.rec = sherpa_onnx.OfflineRecognizer.from_moonshine(*files, num_threads=2)

    def decode(self, audio):
        stream = self.rec.create_stream()
        stream.accept_waveform(16000, audio)
        self.rec.decode_stream(stream)
        return stream.result.text.strip()


def wake_phrase(text, aliases=()):
    # E.V. can be transcribed as a name, two letters, or two syllables.
    m = re.match(r"^[\s.,!?]*(?:hey|hay|pay|hi|okay|ok|hello)[\s,.-]+(?:e\.?[\s-]*v\.?|evie|evy|evee|eevee|ee[ -]?vee|eve|evey|ivy|eavy|e vey)\b[\s.,!?-]*",text,re.I)
    if not m:
        for phrase in aliases:
            if " " in phrase:
                m=re.match(r"^\s*"+r"[\s,.!-]+".join(re.escape(w) for w in phrase.split())+r"\b[\s.,!?-]*",text,re.I)
                if m: break
    return (True, text[m.end():].strip()) if m else (False, "")


@lru_cache(maxsize=1)
def voice_model(model):
    import json
    import onnxruntime as ort
    from piper import PiperVoice
    from piper.config import PiperConfig
    options=ort.SessionOptions()
    options.intra_op_num_threads=2
    options.inter_op_num_threads=1
    config=PiperConfig.from_dict(json.loads(Path(str(model)+".json").read_text("utf-8")))
    return PiperVoice(session=ort.InferenceSession(str(model),sess_options=options,providers=["CPUExecutionProvider"]),config=config)


@lru_cache(maxsize=1)
def classifier():
    import cv2
    root = MODEL_ROOT / "vision"
    net = cv2.dnn.readNetFromONNX(str(root / "mobilenetv2.onnx"))
    labels = [l.split(" ",1)[1].split(",")[0].strip() for l in (root / "imagenet_labels.txt").read_text("utf-8").splitlines() if " " in l]
    return net, labels


def inspect_frame(frame):
    import cv2
    if frame is None or not frame.size:
        raise ValueError("The camera returned an empty frame.")
    with VISION_LOCK:
        qr, *_ = cv2.QRCodeDetector().detectAndDecode(frame)
        if qr:
            return {"text":"QR reads “"+qr[:400]+"”.","kind":"QR decoded"}
        luminance = float(np.mean(cv2.cvtColor(frame,cv2.COLOR_BGR2GRAY)))
        if luminance < 16:
            return {"text":"The frame is dark. Add light or check the camera shutter.","kind":"Exposure"}
        net, labels = classifier()
        h,w = frame.shape[:2]
        s=min(h,w)
        center=frame[(h-s)//2:(h+s)//2,(w-s)//2:(w+s)//2]
        rgb=cv2.cvtColor(cv2.resize(center,(224,224)),cv2.COLOR_BGR2RGB).astype(np.float32)/255
        rgb=(rgb-np.array([.485,.456,.406],np.float32))/np.array([.229,.224,.225],np.float32)
        net.setInput(rgb.transpose(2,0,1)[None])
        scores=net.forward().ravel()
        probs=np.exp(scores-scores.max())
        probs/=probs.sum()
        i=int(probs.argmax())
        guess=f"{labels[i]} ({probs[i]:.0%} model score)"
        return {"text":("The center of the frame looks like "+guess+"." if probs[i]>=.35 else
                        "I can’t identify this confidently. Closest image class: "+guess+"."),"kind":"Local image classifier"}


def capture():
    import cv2
    cam = cv2.VideoCapture(0, cv2.CAP_DSHOW)
    try:
        if not cam.isOpened():
            raise ValueError("Camera unavailable. Close other previews and check Windows camera access.")
        frame=None
        for _ in range(5):
            ok, f = cam.read()
            if ok:
                frame=f
        return inspect_frame(frame)
    finally:
        cam.release()

