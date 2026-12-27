"""Windows microphone selection and an independent local wake-phrase check."""
import json
import logging
from functools import lru_cache

from ..config import DATA_DIR
from .sensors import MODEL_ROOT

PREFERENCE = DATA_DIR / "microphone.json"


def microphones():
    import sounddevice as sd
    devices=sd.query_devices()
    hosts=sd.query_hostapis()
    result=[{"name":d["name"],"index":i} for i,d in enumerate(devices)
            if d["max_input_channels"] and hosts[d["hostapi"]]["name"]=="Windows WASAPI"]
    try:
        selected=json.loads(PREFERENCE.read_text("utf-8"))["name"]
    except (OSError,KeyError,ValueError):
        selected=""
    return {"devices":result,"selected":selected}


def select(name):
    if name and not any(d["name"]==name for d in microphones()["devices"]):
        raise ValueError("This input is no longer connected.")
    tmp=PREFERENCE.with_suffix(".tmp")
    tmp.write_text(json.dumps({"name":name}),encoding="utf-8")
    tmp.replace(PREFERENCE)


def input_stream(sd, rate, block):
    cfg=microphones()
    host=next((h for h in sd.query_hostapis() if h["name"]=="Windows WASAPI"),{})
    index=next((d["index"] for d in cfg["devices"] if d["name"]==cfg["selected"]),host.get("default_input_device",-1))
    kwargs=dict(samplerate=rate,channels=1,dtype="int16",blocksize=block)
    if index>=0:
        try:
            return sd.InputStream(device=index,extra_settings=sd.WasapiSettings(auto_convert=True),**kwargs),str(sd.query_devices(index)["name"])
        except sd.PortAudioError:
            if cfg["selected"]:
                raise
    return sd.InputStream(**kwargs),str(sd.query_devices(kind="input")["name"])


@lru_cache(maxsize=1)
def acoustic_model():
    try:
        from vosk import Model, SetLogLevel
        SetLogLevel(-1)
        return Model(str(MODEL_ROOT/"vosk-model-small-en-us-0.15"))
    except Exception:
        logging.getLogger(__name__).warning("Additional E.V. wake recognizer unavailable")
        return None


def acoustic_end(pcm):
    """Time in seconds after the name, or zero when speech does not match."""
    from vosk import KaldiRecognizer
    import numpy as np
    model=acoustic_model()
    if model is None or len(pcm)<4000:
        return 0.0
    prefix=pcm[:32000].astype(np.float32)
    peak=float(np.abs(prefix).max())
    if peak<12:
        return 0.0
    prefix=(prefix*min(12000/peak,16)).astype(np.int16)
    # Include unknown speech so arbitrary sentences can be rejected.
    grammar=["hey evie","hey e v","hey eve","hey ivy","[unk]"]
    decoder=KaldiRecognizer(model,16000,json.dumps(grammar))
    decoder.SetWords(True)
    decoder.AcceptWaveform(prefix.tobytes())
    words=json.loads(decoder.FinalResult()).get("result",[])
    if not words or words[0]["word"]!="hey" or words[0]["start"]>0.55:
        return 0.0
    names=[w["word"] for w in words]
    for suffix in (["e","v"],["evie"],["eve"],["ivy"]):
        end=1+len(suffix)
        if names[1:end]==suffix and min(w["conf"] for w in words[:end])>=0.88 and words[end-1]["end"]<=1.65:
            return float(words[end-1]["end"])
    return 0.0

