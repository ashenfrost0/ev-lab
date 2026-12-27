"""Control the user's Spotify for Windows session without a Spotify developer account."""
import asyncio
import os
import re
import time
import webbrowser
from urllib.parse import quote

import psutil

ACTIONS={"pause":"try_pause_async","resume":"try_play_async","next":"try_skip_next_async","previous":"try_skip_previous_async"}


async def session():
    from winrt.windows.media.control import GlobalSystemMediaTransportControlsSessionManager as Manager
    manager=await Manager.request_async()
    return next((s for s in manager.get_sessions() if "spotify" in s.source_app_user_model_id.lower()),None)


async def status():
    s=await session()
    if s is None:
        return {"connected":False,"state":"No active Spotify session","track":"","artist":""}
    meta=await s.try_get_media_properties_async()
    info=s.get_playback_info()
    return {"connected":True,"state":info.playback_status.name.title(),"track":meta.title,"artist":meta.artist}


def launch(query=""):
    try:
        os.startfile("spotify:search:"+quote(query,safe="") if query else "spotify:")
    except OSError:
        webbrowser.open("https://open.spotify.com/search/"+quote(query,safe=""))
        return False
    return True


def play_result(query):
    """Only invoke a named play control in a Spotify-owned window matching the requested music."""
    import uiautomation as ui
    target=set(re.findall(r"[\w]+",query.casefold()))-{"by","the","a","and","on","spotify"}
    if not target:return False
    with ui.UIAutomationInitializerInThread():
        deadline=time.monotonic()+7
        while time.monotonic()<deadline:
            for window in ui.GetRootControl().GetChildren():
                try:
                    if psutil.Process(window.ProcessId).name().lower()!="spotify.exe": continue
                    nodes=[(window,0)]
                    for node,depth in nodes:
                        if len(nodes)>1100 or time.monotonic()>deadline: break
                        name=(node.Name or "").casefold()
                        if node.ControlTypeName=="ButtonControl" and re.match(r"^play\b",name) and target.issubset(set(re.findall(r"[\w]+",name))):
                            node.GetInvokePattern().Invoke()
                            return True
                        if depth<15:
                            nodes.extend((c,depth+1) for c in node.GetChildren())
                except (OSError,psutil.Error,LookupError,RuntimeError):
                    continue
            time.sleep(.35)
    return False


async def act(action,query=""):
    if action=="status":
        s=await status()
        return s["state"]+(f" · {s['track']} by {s['artist']}" if s["track"] else "")
    if action in ("open","search","play_track"):
        opened=await asyncio.to_thread(launch,query)
        if not query:return "Opened Spotify."
        if action=="play_track" and opened:
            try:
                invoked=await asyncio.wait_for(asyncio.to_thread(play_result,query),10)
                if invoked:
                    for _ in range(4):
                        await asyncio.sleep(.5)
                        s=await status()
                        if s["state"]=="Playing" and s["track"] and any(w in (s["track"]+" "+s["artist"]).lower() for w in re.findall(r"[\w]+",query.lower()) if len(w)>2):
                            return f"Playing {s['track']} by {s['artist']}."
            except Exception:
                pass
        return f"Opened Spotify results for “{query}”. Select a result to play it."
    if action not in ACTIONS:raise ValueError("Unknown Spotify control.")
    s=await session()
    if not s:return "Open Spotify and start a track to connect its Windows playback session."
    accepted=await getattr(s,ACTIONS[action])()
    if not accepted:return f"Spotify declined {action} for this playback session."
    return {"pause":"Spotify paused.","resume":"Spotify resumed.","next":"Skipped to the next track.","previous":"Requested the previous track."}[action]


def intent(text):
    t=text.strip().strip("?.!").lower()
    commands={"pause":r"(?:pause|stop)(?: (?:the |my )?(?:music|spotify|song|track))?(?: on spotify)?",
        "resume":r"(?:resume|unpause|play)(?: (?:the |my )?(?:music|spotify|playback))?(?: on spotify)?",
        "next":r"(?:next|skip)(?: (?:song|track))?(?: on spotify)?","previous":r"(?:previous|last)(?: (?:song|track))?(?: on spotify)?",
        "status":r"(?:what(?:'s| is) playing|what song is (?:this|playing)|now playing)(?: on spotify)?",
        "open":r"(?:open|launch) spotify"}
    for action,pattern in commands.items():
        if re.fullmatch(pattern,t):return action,""
    m=re.fullmatch(r"(play|search spotify for|find on spotify) (.+?)(?: on spotify)?",t)
    if m and not re.search(r"\b(youtube|video|podcast app|game)\b",m[2]):
        return ("play_track" if m[1]=="play" else "search"),m[2][:180]
    return None

