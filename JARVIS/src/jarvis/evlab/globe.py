"""Public Earth observations with source timestamps, bounded feeds and per-layer caches."""
import asyncio
import json
import math
import time
import xml.etree.ElementTree as ET
from collections import defaultdict
from datetime import datetime, timezone
from pathlib import Path

import httpx

from .local import selected

USGS="https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/2.5_day.geojson"
NASA="https://eonet.gsfc.nasa.gov/api/v3/events"
ISS="https://api.wheretheiss.at/v1/satellites/25544"
WEATHER="https://api.open-meteo.com/v1/forecast"
FAA="https://nasstatus.faa.gov/api/airport-status-information"
GFW="https://tiledimageservices7.arcgis.com/rUSNqhFNeFnLs98e/arcgis/rest/services/vessel_presence_hours_monthly_v02/ImageServer"
AIS_INFO="https://www.arcgis.com/home/item.html?id=fcefc3e8e9034aeca13374319abab931"
WB="https://api.worldbank.org/v2"
AIS_BACKUP=Path(__file__).with_name("ais-snapshot.json")
CACHE={}
LOCKS=defaultdict(asyncio.Lock)
TTL={"quakes":300,"fires":1800,"weather":600,"space":12,"air":300,"sea":86400,"cams":86400}
AIRPORTS={"SFO":(37.62,-122.38),"SAN":(32.73,-117.19),"SEA":(47.45,-122.31),"LAX":(33.94,-118.41),
 "JFK":(40.64,-73.78),"LGA":(40.77,-73.87),"EWR":(40.69,-74.17),"BOS":(42.36,-71.01),
 "IAD":(38.95,-77.46),"DCA":(38.85,-77.04),"PHL":(39.87,-75.24),"ATL":(33.64,-84.43),
 "DFW":(32.90,-97.04),"DEN":(39.86,-104.67),"ORD":(41.98,-87.90),"MDW":(41.79,-87.75),
 "LAS":(36.08,-115.15),"PHX":(33.43,-112.01),"IAH":(29.99,-95.34),"MIA":(25.79,-80.29),
 "MCO":(28.43,-81.31),"HNL":(21.32,-157.92),"DTW":(42.21,-83.35),"MSP":(44.88,-93.22),
 "SLC":(40.79,-111.98),"PDX":(45.59,-122.6),"CLT":(35.21,-80.94),"AUS":(30.20,-97.67)}

def iso(seconds):
    return datetime.fromtimestamp(seconds,timezone.utc).isoformat(timespec="seconds")

def point(title,lat,lon,detail,stamp,source,url):
    return {"title":title,"lat":float(lat),"lon":float(lon),"detail":detail,"stamp":stamp,"source":source,"url":url}

async def get(client,url,params=None):
    r=await client.get(url,params=params)
    r.raise_for_status()
    return r.json()

async def quakes(c):
    data=await get(c,USGS)
    rows=[]
    for row in data["features"]:
        lon,lat,depth=row["geometry"]["coordinates"]
        v=row["properties"]
        rows.append(point(v["title"],lat,lon,f"Depth {depth:g} km · magnitude {v['mag']}",iso(v["time"]/1000),"USGS",v["url"]))
    return rows

async def fires(c):
    events=(await get(c,NASA,{"category":"wildfires","status":"open","limit":70}))["events"]
    rows=[]
    for e in events:
        shape=next((g for g in reversed(e["geometry"]) if g["type"]=="Point"),None)
        if shape:
            lon,lat=shape["coordinates"]
            rows.append(point(e["title"],lat,lon,"Open wildfire event · latest point reported by EONET",shape["date"],
                              "NASA EONET",f"https://eonet.gsfc.nasa.gov/api/v3/events/{e['id']}"))
    return rows

async def space(c):
    async def station():
        v=await get(c,ISS)
        return [point("International Space Station",v["latitude"],v["longitude"],
            f"Orbital estimate · altitude {v['altitude']:.0f} km · speed {v['velocity']:,.0f} km/h",
            iso(v["timestamp"]),"Where the ISS at?","https://wheretheiss.at/")]
    async def weather_satellites():
        async def latest(number,longitude):
            url=f"https://cdn.star.nesdis.noaa.gov/GOES{number}/ABI/FD/GEOCOLOR/1808x1808.jpg"
            r=await c.head(url)
            r.raise_for_status()
            return point(f"GOES-{number} · full disk",0,longitude,
                "Nominal geostationary slot · timestamp is the latest NOAA GeoColor image. Open source to view it.",
                r.headers["last-modified"],"NOAA / NESDIS",url)
        records=await asyncio.gather(latest(18,-137),latest(19,-75.2),return_exceptions=True)
        out=[r for r in records if isinstance(r,dict)]
        if not out:raise ValueError("The NOAA imagery feed is unavailable")
        return out
    results=await asyncio.gather(station(),cached("goes-images",600,weather_satellites),return_exceptions=True)
    rows=[]
    for result in results:
        if isinstance(result,list):rows.extend(result)
        if isinstance(result,dict):rows.extend(result["rows"])
    if not rows:raise ValueError("Satellite feeds unavailable")
    return rows

async def weather(c):
    places=[("Nairobi",-1.29,36.82),("Delhi",28.61,77.21),("Tokyo",35.68,139.69),
            ("New York",40.71,-74.01),("London",51.51,-.13),("São Paulo",-23.55,-46.63),
            ("Sydney",-33.87,151.21),("Singapore",1.35,103.82),("Los Angeles",34.05,-118.24),("Cairo",30.04,31.24)]
    local=selected()
    if local and local["name"] not in {p[0] for p in places}:
        places.insert(0,(local["name"],local["lat"],local["lon"]))
    data=await get(c,WEATHER,{"latitude":",".join(str(p[1]) for p in places),"longitude":",".join(str(p[2]) for p in places),
         "current":"temperature_2m,wind_speed_10m,wind_direction_10m","timezone":"GMT"})
    rows=[]
    for (name,lat,lon),city in zip(places,data,strict=True):
        v=city["current"]
        rows.append(point(name,lat,lon,f"{v['temperature_2m']} °C · wind {v['wind_speed_10m']} km/h from {v['wind_direction_10m']}°",
                    v["time"]+"Z","Open-Meteo",f"https://open-meteo.com/en/docs#latitude={lat}&longitude={lon}"))
    return rows

async def departures(c):
    async def load():
        countries,totals=await asyncio.gather(get(c,WB+"/country",{"format":"json","per_page":400}),
            get(c,WB+"/country/all/indicator/IS.AIR.DPRT",{"format":"json","mrnev":1,"per_page":400}))
        by_id={r["id"]:r for r in countries[1] if r.get("latitude") and r.get("longitude") and r["region"]["value"]!="Aggregates"}
        rows=[]
        for item in totals[1]:
            place=by_id.get(item["countryiso3code"])
            if not place or item.get("value") is None:continue
            rows.append(point(place["name"],place["latitude"],place["longitude"],
              f"{int(item['value']):,} registered carrier departures · annual country total, plotted at the capital.",
              item["date"],"World Bank / ICAO","https://data.worldbank.org/indicator/IS.AIR.DPRT?locations="+place["iso2Code"]))
        return rows
    return (await cached("annual-air",86400,load))["rows"]

async def delays(c):
    r=await c.get(FAA);r.raise_for_status();root=ET.fromstring(r.content)
    rows=[]
    for layer in root.findall("Delay_type"):
        name=layer.findtext("Name","Airport status")
        if "delay" not in name.lower():continue
        for airport in layer.findall(".//ARPT"):
            code=airport.text
            if code in AIRPORTS:
                entry=next((e for e in layer.iter() if e.find("ARPT") is airport),None)
                if entry is None:continue
                reason=entry.findtext("Reason","");duration=entry.findtext("Avg") or entry.findtext(".//Max","")
                rows.append(point(code+" · "+name,*AIRPORTS[code],reason+" · "+duration,root.findtext("Update_Time",""),
                                  "FAA NAS Status","https://nasstatus.faa.gov/"))
    return rows

async def air(c):
    results=await asyncio.gather(delays(c),departures(c),return_exceptions=True)
    if all(isinstance(r,Exception) for r in results):raise ValueError("Civil aviation feeds unavailable")
    return [x for r in results if isinstance(r,list) for x in r]

async def ais(c):
    import lerc
    import numpy as np
    slices=await get(c,GFW+"/slices",{"f":"json"})
    latest=max(slices["slices"],key=lambda x:x["sliceId"])
    date=latest["multidimensionalDefinition"][0]["values"][0]
    month=iso((date[0] if isinstance(date,list) else date)/1000)[:7]
    if AIS_BACKUP.exists():
        snap=json.loads(AIS_BACKUP.read_text("utf-8"))
        if snap["month"]==month:return snap["rows"]
    # Read only the published low-resolution raster. No vessel identities or tracks.
    level=2
    meta=await get(c,GFW,{"f":"json"})
    tile=meta["tileInfo"]
    res=next(l["resolution"] for l in tile["lods"] if l["level"]==level)
    width,height=tile["cols"],tile["rows"]
    async def fetch_tile(x,y):
        r=await c.get(f"{GFW}/tile/{level}/{y}/{x}",params={"sliceId":latest["sliceId"]})
        r.raise_for_status()
        code,arr,valid=lerc.decode(r.content)
        if code:raise ValueError("AIS raster is unavailable")
        good=arr>0
        if valid is not None:good &= valid
        ys,xs=np.where(good)
        bins={}
        for j,i in zip(ys,xs):
            lon=-180+(x*width+i+.5)*res;lat=90-(y*height+j+.5)*res
            if not -90<=lat<=90 or not -180<=lon<=180:continue
            cell=(math.floor(lat/10)*10+5,math.floor(lon/10)*10+5)
            bins[cell]=max(bins.get(cell,0),float(arr[j,i]))
        return bins
    grids=await asyncio.gather(*(fetch_tile(x,y) for x in range(math.ceil(360/(width*res))) for y in range(math.ceil(180/(height*res)))))
    bins={}
    for g in grids:
        for cell,value in g.items():bins[cell]=max(value,bins.get(cell,0))
    return [point("AIS vessel presence",lat,lon,f"10° region · peak sampled raster value {val:,.1f} vessel-hours in one cell, monthly composite.",
                 month,"Global Fishing Watch",AIS_INFO) for (lat,lon),val in sorted(bins.items())]

async def cameras(_):
    return [point("Old Faithful",44.46,-110.83,"Public geyser webcam · open the National Park Service feed.","Provider page","National Park Service",
              "https://www.nps.gov/media/webcam/view.htm?id=CE843A37-74A2-4408-9176-26A8DCC97294"),
            point("Hyak / Snoqualmie Pass",47.39,-121.39,"Public pass-conditions camera · open the WSDOT feed.","Provider page","WSDOT",
              "https://wsdot.wa.gov/travel/aviation/airports-list/hyak-snoqualmie-pass-web-camera")]

async def cached(key,ttl,make):
    async with LOCKS[key]:
        old=CACHE.get(key)
        if old and time.monotonic()-old[0]<ttl:return old[1]
        try:
            result={"rows":await make(),"checked":iso(time.time()),"cached":False}
        except Exception:
            if old:return {**old[1],"cached":True}
            if key=="sea" and AIS_BACKUP.is_file():
                snap=json.loads(AIS_BACKUP.read_text("utf-8"))
                return {"rows":snap["rows"],"checked":snap["checked"],"cached":True}
            raise
        CACHE[key]=(time.monotonic(),result)
        return result

async def layer(key):
    names={"quakes":quakes,"fires":fires,"weather":weather,"space":space,"air":air,"sea":ais,"cams":cameras}
    if key not in names:raise KeyError(key)
    async def fetch():
        async with httpx.AsyncClient(timeout=15,follow_redirects=True,headers={"User-Agent":"EV-Lab/1.0 public globe"}) as c:
            return await names[key](c)
    return await cached(key,TTL[key],fetch)

