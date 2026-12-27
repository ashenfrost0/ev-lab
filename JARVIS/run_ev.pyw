"""Start the JARVIS gateway and open the E.V. HUD in its own Windows app window."""
import ctypes
import json
import logging
import os
import secrets
import shutil
import subprocess
import sys
import threading
import time
import urllib.request
import webbrowser
from pathlib import Path

ROOT=Path(__file__).resolve().parent
DATA=Path(os.environ.get("LOCALAPPDATA",Path.home()))/"EV Apartment Lab"
DATA.mkdir(parents=True,exist_ok=True)
os.environ.update(EV_LAB="1",JARVIS_ROOT=str(ROOT),JARVIS_DATA_DIR=str(DATA),JARVIS_PORT="47829")
PORT=47829
BASE=f"http://127.0.0.1:{PORT}"
LOG=DATA/"startup.log"


def serve():
    import win32api, win32event, winerror
    owner=win32event.CreateMutex(None,False,"Local\\EVApartmentLabCore47829")
    if win32api.GetLastError()==winerror.ERROR_ALREADY_EXISTS:
        return
    import uvicorn
    from jarvis.config import DB_PATH
    from jarvis.store import Store
    from jarvis.gateway import Hub, create_app
    from jarvis.evlab.sensors import MODEL_ROOT
    store=Store(DB_PATH)
    settings=store.get_settings()
    voice_file=MODEL_ROOT/"piper"/"en_US-amy-medium.onnx"
    if not settings.get("onboarding_complete"):
        store.update_settings({"assistant_name":"E.V.","onboarding_complete":True,"privacy_mode":"local",
            "models":{"ollama":"qwen3:4b-instruct-2507-q4_K_M","gemini":"gemini-3.1-flash-lite"},
            "routing":{"mode":"auto","order":["gemini","ollama"]},"autonomy":"guarded","theme":"ion",
            "voice":{"speak":False,"auto_send":False,"wake_word":True,"stt_model":"ev-moonshine","stt_engine":"local",
                     "wake_listen":True,"wake_reply":"I'm here.","listen_pause_s":1.4,
                     "wake_aliases":["hey ev","hey evie","hey e v"],"tts_engine":"piper",
                     "tts_cloud_model":str(voice_file)}})
    elif Path(settings["voice"].get("tts_cloud_model") or "") == Path.home()/"Downloads"/"NISH"/"models"/"piper"/voice_file.name:
        store.update_settings({"voice":{"tts_cloud_model":str(voice_file)}})
    store.close()
    token=secrets.token_urlsafe(32)
    hub=Hub(token)
    app=create_app(hub,PORT)
    server=uvicorn.Server(uvicorn.Config(app,host="127.0.0.1",port=PORT,log_config=None,access_log=False))
    app.state.stop_lab=lambda: setattr(server,"should_exit",True)
    from jarvis.hotkeys import HotkeyThread
    wake_popup_lock=threading.Lock()
    def wake_popup():
        def show():
            if not wake_popup_lock.acquire(blocking=False):
                return
            try:
                open_desk()
            finally:
                wake_popup_lock.release()
        threading.Thread(target=show,name="ev-popup",daemon=True).start()
    hub.summon=wake_popup
    def summon():
        wake_popup()
        hub.call_soon(lambda:hub.broadcast({"type":"ui.focus","reason":"hotkey"}))
    keys=HotkeyThread(summon,lambda:hub.call_soon(lambda:hub.orchestrator.cancel("Stopped by kill switch.")))
    keys.start()
    try:
        server.run()
    finally:
        keys.stop()


def current_session():
    try:
        with urllib.request.urlopen(BASE+"/api/pair",timeout=1.5) as resp:
            info=json.load(resp)
        return info["token"] if info.get("ws")==f"ws://127.0.0.1:{PORT}/ws" else None
    except (OSError,ValueError,KeyError):
        return None


def raise_existing():
    import psutil, win32gui, win32con, win32process
    windows=[]
    def collect(hwnd,_):
        if not win32gui.IsWindowVisible(hwnd) or win32gui.GetWindowText(hwnd)!="E.V. Lab":
            return
        if win32gui.GetClassName(hwnd)!="Chrome_WidgetWin_1":
            return
        try:
            proc=psutil.Process(win32process.GetWindowThreadProcessId(hwnd)[1])
            if proc.name().lower()=="msedge.exe" and any(a.casefold()==("--user-data-dir="+str(DATA/"HUD")).casefold() for a in proc.cmdline()):
                windows.append(hwnd)
        except (psutil.Error,OSError):
            pass
    win32gui.EnumWindows(collect,None)
    if not windows:
        return False
    hwnd=windows[0]
    if win32gui.IsIconic(hwnd):
        win32gui.ShowWindow(hwnd,win32con.SW_RESTORE)
    flags=win32con.SWP_NOMOVE|win32con.SWP_NOSIZE|win32con.SWP_SHOWWINDOW
    for z in (win32con.HWND_TOPMOST,win32con.HWND_NOTOPMOST):
        win32gui.SetWindowPos(hwnd,z,0,0,0,0,flags)
    try:
        win32gui.SetForegroundWindow(hwnd)
    except win32gui.error:
        win32gui.FlashWindow(hwnd,True)
    return True


def open_desk(background=False):
    token=current_session()
    if not token:
        if not shutil.which("ollama"):
            raise RuntimeError("Install Ollama for Windows to run the local models.")
        try:
            urllib.request.urlopen("http://127.0.0.1:11434/api/version",timeout=2).close()
        except OSError:
            subprocess.Popen([shutil.which("ollama"),"serve"],creationflags=subprocess.CREATE_NO_WINDOW)
        with LOG.open("a",encoding="utf-8") as out:
            proc=subprocess.Popen([sys.executable,str(Path(__file__).resolve()),"--core"],cwd=ROOT,stdout=out,stderr=out,
                                  creationflags=subprocess.CREATE_NO_WINDOW)
        for _ in range(180):
            time.sleep(1)
            token=current_session()
            if token: break
            if proc.poll() not in (None,0): break
    if not token:
        raise RuntimeError("E.V. could not start. Details are in "+str(LOG))
    if background or raise_existing():
        return
    url=BASE+"/#t="+token
    edge=Path(os.environ["ProgramFiles(x86)"])/"Microsoft/Edge/Application/msedge.exe"
    if edge.exists():
        subprocess.Popen([str(edge),"--app="+url,"--user-data-dir="+str(DATA/"HUD"),"--no-first-run"],creationflags=subprocess.CREATE_NO_WINDOW)
    else:
        webbrowser.open(url)


if __name__=="__main__":
    try:
        if "--core" in sys.argv: serve()
        else: open_desk(background="--background" in sys.argv)
    except Exception as exc:
        logging.basicConfig(filename=LOG,level=logging.ERROR)
        logging.exception("E.V. startup")
        if "--core" not in sys.argv:
            ctypes.windll.user32.MessageBoxW(0,str(exc),"E.V. Lab",0x10)
        raise

