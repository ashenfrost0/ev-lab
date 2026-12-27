import asyncio
import hmac
import time
import threading
import uuid
from functools import lru_cache
from pathlib import Path

import numpy as np
from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import Response
from pydantic import BaseModel, Field

from . import bench, local, sensors, workbench

browser_model=lru_cache(maxsize=1)(sensors.Moonshine)
browser_decode_lock=threading.Lock()


class City(BaseModel):
    city: str = Field("",max_length=100)
    approximate: bool = False


class Drawing(BaseModel):
    width: float = Field(gt=0,le=5000)
    height: float = Field(gt=0,le=5000)
    extra: float = Field(ge=0,le=5000)


class GeminiKey(BaseModel):
    key: str = Field(min_length=15,max_length=512)
    free_project: bool


def mount(app, hub, hosts):
    def authorize(request: Request):
        if request.headers.get("host") not in hosts or not hmac.compare_digest(
                request.headers.get("authorization","").encode(),f"Bearer {hub.token}".encode()):
            raise HTTPException(403,"Open the lab from its launcher.")
    router=APIRouter(prefix="/api/lab",dependencies=[Depends(authorize)])
    hud_mic_session=None

    @router.post("/hud-mic/start")
    async def start_hud_mic():
        nonlocal hud_mic_session
        if getattr(hub.wake,"hud_input_until",0)>time.monotonic():
            raise HTTPException(409,"Another E.V. window is recording.")
        hud_mic_session=uuid.uuid4().hex
        hub.wake.hud_input_until=time.monotonic()+12
        return {"session":hud_mic_session}

    @router.post("/hud-mic/end")
    async def end_hud_mic(session:str):
        nonlocal hud_mic_session
        if session==hud_mic_session:
            hub.wake.hud_input_until=0
            hud_mic_session=None
        return {"done":True}

    @router.get("/panel")
    def requested_panel():
        at,name=getattr(hub.orchestrator,"last_ev_panel",(0,None))
        return {"panel":name if time.monotonic()-at<15 else None}

    async def read_limited(request, limit):
        raw=bytearray()
        async for chunk in request.stream():
            if len(raw)+len(chunk)>limit:
                raise HTTPException(413,"This file exceeds the workbench size limit.")
            raw.extend(chunk)
        return bytes(raw)

    @router.post("/documents/{kind}")
    async def read_document(kind: str, request: Request):
        if kind not in ("pdf","text"):
            raise HTTPException(415,"Choose a PDF or text document.")
        raw=await read_limited(request,8*1024*1024)
        try:
            return await asyncio.to_thread(workbench.document,raw,kind)
        except ValueError as exc:
            raise HTTPException(422,str(exc)) from exc
        except Exception:
            raise HTTPException(422,"The document could not be read.")

    @router.post("/film")
    async def film(request: Request):
        from pydantic import ValidationError
        raw=await read_limited(request,6_100_000)
        try:
            selection=workbench.Film.model_validate_json(raw)
        except ValidationError:
            raise HTTPException(422,"Select one image or up to ten timestamped frames.")
        try:
            return await workbench.film_review(selection,hub.store.get_settings())
        except ValueError as exc:
            raise HTTPException(422,str(exc)) from exc
        except Exception:
            raise HTTPException(503,"Frame review is unavailable. Check the Gemini connection.")

    @router.get("/godseye")
    async def godseye(q: str):
        if not 2<=len(q.strip())<=200:
            raise HTTPException(422,"Enter a public research topic of 2–200 characters.")
        return await workbench.public_sources(q)

    @router.get("/globe/{layer}")
    async def globe_layer(layer: str):
        from . import globe
        if layer not in globe.TTL:
            raise HTTPException(404)
        try:
            return await globe.layer(layer)
        except Exception:
            raise HTTPException(503,"The publisher feed is unavailable. Try refreshing the layer.")

    @router.post("/listen")
    async def listen():
        if hub.wake.state!="listening" or hub.wake.speech!="ready":
            raise HTTPException(409,"Enable the wake microphone and wait for the speech model.")
        if not hub.wake.capturing:
            await asyncio.to_thread(hub.wake.start_request)
        return {"listening":hub.wake.capturing}

    @router.post("/hud-utterance")
    async def hud_utterance(request: Request):
        from ..wake import transcribe
        from .voice_io import acoustic_end
        raw=await read_limited(request,360000)
        if len(raw)<4800 or len(raw)%2:
            raise HTTPException(422,"Expected a complete speech segment.")
        if hub.wake.state!="listening" or time.monotonic()<getattr(hub.wake,"hud_input_until",0):
            return {"wake":False}
        samples=np.frombuffer(raw,dtype="<i2")
        def recognize():
            with browser_decode_lock:
                model=browser_model()
                text=transcribe(model,samples)
                match,rest=sensors.wake_phrase(text,hub.wake.aliases)
                if not match:
                    end=acoustic_end(samples)
                    if end:
                        from ..voiceprint import trim
                        tail=trim(samples[int(16000*end):])
                        rest=transcribe(model,tail) if len(tail)>4800 else ""
                        match=True
                return text,match,rest
        text,match,rest=await asyncio.to_thread(recognize)
        if hub.wake.state!="listening":return {"wake":False}
        if (match or hub.wake.capturing) and text.strip().lower().rstrip(".,!?") not in ("i'm listening","i am listening"):
            hub.wake._fire_final(1.0,rest,match,text)
            if hub.wake.capturing and hub.wake._capture_parts:hub.wake._finish_capture()
        return {"wake":match}

    @router.post("/voice-sample")
    async def voice_sample():
        hub._say("Hey, I'm Amy, your E.V. Lab voice.")
        return {"speaking":True}

    @router.post("/spoken-command")
    async def spoken_command(request: Request):
        from ..wake import transcribe
        raw=await read_limited(request,320000)
        if len(raw)<4800 or len(raw)%2:
            raise HTTPException(422,"The recording is too short.")
        samples=np.frombuffer(raw,dtype="<i2")
        if np.abs(samples.astype(np.int32)).max()<9:
            raise HTTPException(422,"No microphone signal reached this window.")
        def decode():
            with browser_decode_lock:
                return transcribe(browser_model(),samples)
        heard=await asyncio.to_thread(decode)
        woke,command=sensors.wake_phrase(heard)
        if woke and not command:
            hub._say("I'm listening.")
            if hub.wake.state=="listening":
                await asyncio.to_thread(hub.wake.start_request)
            return {"heard":heard}
        text=command if woke else heard
        if not text.strip():
            raise HTTPException(422,"No words were recognized. Try a shorter recording.")
        if hub.orchestrator.busy:
            raise HTTPException(409,"E.V. is finishing the previous task.")
        hub._speak_reply=True
        await hub.orchestrator.submit(text[:2000])
        return {"heard":text[:2000]}

    @router.get("/microphones")
    def microphones():
        from . import voice_io
        return voice_io.microphones()

    @router.post("/microphones")
    async def choose_microphone(name: str):
        from . import voice_io
        try:
            await asyncio.to_thread(voice_io.select,name)
        except ValueError as exc:
            raise HTTPException(422,str(exc)) from exc
        await asyncio.to_thread(hub.wake.stop)
        await asyncio.to_thread(hub._apply_wake,hub.store.get_settings())
        return {"selected":name}

    @router.post("/quit")
    async def quit_lab(request: Request):
        stop=getattr(request.app.state,"stop_lab",None)
        if not stop:
            raise HTTPException(409,"Use the tray to quit this instance.")
        asyncio.get_running_loop().call_later(.5,stop)
        return {"stopping":True}

    @router.post("/gemini")
    async def connect_gemini(args: GeminiKey):
        import httpx
        from .. import secrets
        if not args.free_project:
            raise HTTPException(422,"Use a Google project with billing disabled.")
        try:
            async with httpx.AsyncClient(timeout=12) as client:
                response=await client.get("https://generativelanguage.googleapis.com/v1beta/models",
                    headers={"x-goog-api-key":args.key.strip()},params={"pageSize":1000})
                response.raise_for_status()
                names={m["name"].split("/")[-1] for m in response.json().get("models",[])}
        except Exception:
            raise HTTPException(422,"Google could not verify this key. Check the key and network connection.")
        if not {"gemini-3.1-flash-lite","gemini-3.5-flash-lite"}.issubset(names):
            raise HTTPException(422,"This project does not expose both configured Flash-Lite models.")
        await asyncio.to_thread(secrets.set_key,"gemini",args.key.strip())
        cfg=await asyncio.to_thread(hub.store.update_settings,{"privacy_mode":"hybrid"})
        await hub.refresh_providers()
        await hub.broadcast({"type":"settings","settings":cfg})
        return {"connected":True}

    @router.get("/place")
    def place():
        return local.selected()

    @router.get("/spotify")
    async def now_playing():
        from .spotify import status
        return await status()

    @router.post("/spotify/{action}")
    async def music(action: str):
        from .spotify import ACTIONS, act
        if action not in (*ACTIONS,"open"):
            raise HTTPException(404)
        return {"text":await act(action)}

    @router.post("/place")
    async def choose(args: City):
        try:
            return await local.choose(args.city,args.approximate)
        except Exception as exc:
            raise HTTPException(422,str(exc) if isinstance(exc,ValueError) else "Location service unavailable.") from exc

    @router.get("/feed/{kind}")
    async def feed(kind: str):
        if kind not in ("weather","reports"):
            raise HTTPException(404)
        try:
            return await local.current(kind)
        except ValueError as exc:
            raise HTTPException(503,str(exc)) from exc

    @router.get("/calculate")
    def calculate(q: str):
        try:
            return {"result":bench.calculate(q)}
        except ValueError as exc:
            raise HTTPException(422,str(exc)) from exc

    @router.post("/draw/{kind}")
    def draw(kind: str, args: Drawing):
        if kind not in ("stl","svg"):
            raise HTTPException(404)
        try:
            out=(bench.block if kind=="stl" else bench.pattern)(args.width,args.height,args.extra)
        except ValueError as exc:
            raise HTTPException(422,str(exc)) from exc
        name="calibration-block.stl" if kind=="stl" else "utility-patch.svg"
        return Response(out,media_type="application/octet-stream",headers={"Content-Disposition":f'attachment; filename="{name}"'})

    @router.post("/inspect")
    async def inspect(request: Request):
        if request.headers.get("content-type") != "image/jpeg":
            raise HTTPException(415)
        raw=bytearray()
        async for chunk in request.stream():
            raw.extend(chunk)
            if len(raw)>950000:
                raise HTTPException(413)
        from PIL import Image
        import io
        def analyze():
            import cv2
            with Image.open(io.BytesIO(raw)) as im:
                if im.format!="JPEG" or max(im.size)>1600:
                    raise ValueError("Use a camera preview frame of 1600 pixels or less.")
                return sensors.inspect_frame(cv2.cvtColor(np.asarray(im.convert("RGB")),cv2.COLOR_RGB2BGR))
        try:
            return await asyncio.to_thread(analyze)
        except Exception as exc:
            raise HTTPException(422,"Frame analysis unavailable. Check the camera and local vision models.") from exc

    app.include_router(router)

