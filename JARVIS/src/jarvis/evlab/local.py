"""Opt-in city selection and public, time-stamped local information."""
import asyncio
import json
import time
import xml.etree.ElementTree as ET
from datetime import datetime, timedelta, timezone
from email.utils import parsedate_to_datetime
from pathlib import Path
from urllib.parse import urlencode, urlparse

import httpx

from ..config import DATA_DIR
from ..tools.weather_tools import _WMO_CODES as WMO

LOCATION = DATA_DIR / "evlab-place.json"
CACHE = {}
WEATHER = "https://api.open-meteo.com/v1/forecast"
GEOCODE = "https://geocoding-api.open-meteo.com/v1/search"
FEED = "https://news.google.com/rss/search"
LOCATION_LOCK = asyncio.Lock()


def selected():
    try:
        return json.loads(LOCATION.read_text("utf-8"))
    except (FileNotFoundError, ValueError):
        return None


async def fetch(url, params=None, xml=False):
    async with httpx.AsyncClient(timeout=12, follow_redirects=True) as client:
        r = await client.get(url, params=params, headers={"User-Agent":"EV-Lab/1.0 (personal desktop assistant)"})
        r.raise_for_status()
        return r.content if xml else r.json()


async def choose(city, approximate=False):
    async with LOCATION_LOCK:
        if approximate:
            r = await fetch("https://ipwho.is/")
            if r.get("success") is not True or not r.get("city"):
                raise ValueError("Network location is unavailable. Enter your city.")
            place = dict(name=r["city"], region=r.get("region",""), country=r.get("country_code",""),
                         lat=r["latitude"], lon=r["longitude"], method="Network estimate")
        else:
            if not city.strip() or len(city) > 100:
                raise ValueError("Enter a city name.")
            parts = [p.strip() for p in city.split(",") if p.strip()]
            data = await fetch(GEOCODE, {"name":parts[0],"count":25,"language":"en"})
            results = data.get("results", [])
            if len(parts) > 1:
                results = [p for p in results if all(any(t.casefold() == str(p.get(k,"")).casefold()
                           for k in ("admin1","admin2","country","country_code")) for t in parts[1:])]
            if not results:
                raise ValueError("City not found. Try a city name or city, country.")
            p = results[0]
            place = dict(name=p["name"],region=p.get("admin1",""),country=p.get("country_code",""),
                         lat=p["latitude"],lon=p["longitude"],method="Selected city")
        place["lat"], place["lon"] = round(float(place["lat"]),2), round(float(place["lon"]),2)
        tmp = LOCATION.with_suffix(".tmp")
        tmp.write_text(json.dumps(place,ensure_ascii=False),"utf-8")
        tmp.replace(LOCATION)
        return place


async def weather(p):
    params = {"latitude":p["lat"],"longitude":p["lon"],"current":"temperature_2m,relative_humidity_2m,weather_code,wind_speed_10m",
              "daily":"temperature_2m_min,temperature_2m_max,precipitation_probability_max","forecast_days":2,"timezone":"auto"}
    r = await fetch(WEATHER, params)
    c, d = r["current"], r["daily"]
    return dict(temp=c["temperature_2m"], humidity=c["relative_humidity_2m"],wind=c["wind_speed_10m"],
                condition=WMO.get(c["weather_code"], "Weather code "+str(c["weather_code"])),stamp=c["time"],
                zone=r["timezone"],utc_offset=r.get("utc_offset_seconds",0),low=d["temperature_2m_min"][0],high=d["temperature_2m_max"][0],
                tomorrow_low=d["temperature_2m_min"][1],tomorrow_high=d["temperature_2m_max"][1],tomorrow_rain=d["precipitation_probability_max"][1],
                url=WEATHER+"?"+urlencode(params))


async def reports(p):
    region = p["country"] if len(p["country"])==2 else "US"
    # Syndicated public reporting. Every result carries its publisher and publication time.
    query = f'"{p["name"]}" (police OR traffic OR advisory OR flooding OR outage OR crime) when:2d'
    params = {"q":query,"hl":"en","gl":region,"ceid":region+":en"}
    xml = ET.fromstring(await fetch(FEED, params, xml=True))
    cutoff = datetime.now(timezone.utc)-timedelta(hours=48)
    rows, seen = [], set()
    for item in xml.findall("./channel/item"):
        title, url = item.findtext("title",""), item.findtext("link","")
        if not title or urlparse(url).scheme != "https" or url in seen:
            continue
        try:
            dt = parsedate_to_datetime(item.findtext("pubDate","")).astimezone(timezone.utc)
        except (TypeError,ValueError):
            continue
        if not cutoff <= dt <= datetime.now(timezone.utc)+timedelta(minutes=10):
            continue
        seen.add(url)
        source = item.findtext("source","Publisher")
        rows.append(dict(title=title.removesuffix(" - "+source),url=url,source=source,stamp=dt.isoformat()))
    return sorted(rows,key=lambda r:r["stamp"],reverse=True)[:8]


async def current(kind):
    p = selected()
    if not p:
        raise ValueError("Choose your city in Neighborhood, or use the network estimate.")
    key = (p["name"], p["lat"], p["lon"], kind)
    cached = CACHE.get(key)
    if cached and time.monotonic()-cached[0] < (600 if kind=="weather" else 300):
        return cached[1]
    try:
        data = await (weather(p) if kind=="weather" else reports(p))
    except (httpx.HTTPError, ET.ParseError, KeyError, ValueError, IndexError):
        if cached:
            return {**cached[1],"stale":True}
        raise ValueError("The public feed is unavailable. Try Refresh shortly.")
    stale = False
    if kind == "weather":
        offset = timezone(timedelta(seconds=data["utc_offset"]))
        asof = datetime.fromisoformat(data["stamp"]).replace(tzinfo=offset)
        stale = abs((datetime.now(timezone.utc)-asof).total_seconds()) > 3*3600
    out = {"place":p,"data":data,"stale":stale,"checked":datetime.now(timezone.utc).isoformat()}
    CACHE[key] = (time.monotonic(),out)
    if len(CACHE) > 32:
        CACHE.pop(next(iter(CACHE)))
    return out

