// The flight path and the live plane on a real street map: Google Maps or Apple
// Maps, whichever key the server has. Without a key (and in the preview) it falls
// back to the built-in outline map, which needs no outside service.
//
// The map library runs in your browser, so the provider sees which part of the map
// you're looking at (and your IP address), like any embedded map.
import { useEffect, useRef, useState } from "react";
import type { MapConfig } from "../../../shared/service.ts";
import { airport } from "../../../shared/airports.ts";
import type { LatLon } from "../../../shared/geo.ts";
import { api } from "../lib/api";
import { LiveMap, legGeometry, type MapLeg } from "./LiveMap";

let configOnce: Promise<MapConfig> | null = null;
const mapConfig = () => (configOnce ??= api.mapConfig());

const PLANE = "M 12,0 L -8,-9 L -4,0 L -8,9 Z"; // points along +x

/** Loads a script once, carrying the page's CSP nonce. */
const loaded = new Map<string, Promise<void>>();
function loadScript(src: string, attrs: Record<string, string> = {}): Promise<void> {
  if (loaded.has(src)) return loaded.get(src)!;
  const p = new Promise<void>((resolve, reject) => {
    const s = document.createElement("script");
    s.src = src;
    s.async = true;
    const nonce = (document.querySelector("script[nonce]") as HTMLScriptElement | null)?.nonce;
    if (nonce) s.nonce = nonce;
    for (const [k, v] of Object.entries(attrs)) s.setAttribute(k, v);
    s.onload = () => resolve();
    s.onerror = () => reject(new Error(`could not load ${src}`));
    document.head.appendChild(s);
  });
  loaded.set(src, p);
  return p;
}

// ---------------------------------------------------------------- Google Maps
async function googleReady(key: string): Promise<any> {
  const w = window as any;
  if (w.google?.maps?.Map) return w.google.maps;
  await new Promise<void>((resolve, reject) => {
    w.__inboundGoogleReady = () => resolve();
    loadScript(`https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(key)}&v=weekly&loading=async&callback=__inboundGoogleReady`).catch(reject);
  });
  return w.google.maps;
}

function drawGoogle(gm: any, map: any, legs: MapLeg[], fit: boolean): () => void {
  const items: any[] = [];
  const bounds = new gm.LatLngBounds();
  const ll = (p: LatLon) => ({ lat: p.lat, lng: p.lon });
  const codes = new Set<string>();
  for (const l of legs) {
    const g = legGeometry(l.flight);
    if (!g) continue;
    [g.from, g.to].forEach((p) => bounds.extend(ll(p)));
    if (g.flown.length > 1) items.push(new gm.Polyline({ map, path: g.flown.map(ll), geodesic: true, strokeColor: l.color, strokeWeight: 4, strokeOpacity: 0.95 }));
    if (g.ahead.length > 1)
      items.push(
        new gm.Polyline({
          map,
          path: g.ahead.map(ll),
          geodesic: true,
          strokeOpacity: 0,
          icons: [{ icon: { path: "M 0,-1 0,1", strokeOpacity: 0.9, strokeColor: l.color, strokeWeight: 3, scale: 3 }, offset: "0", repeat: "14px" }],
        }),
      );
    if (g.plane) {
      items.push(
        new gm.Marker({
          map,
          position: ll(g.plane),
          title: l.label,
          zIndex: 10,
          // Symbol paths point "up" at rotation 0; ours points along +x, so subtract 90.
          icon: { path: PLANE, fillColor: l.color, fillOpacity: 1, strokeColor: "#ffffff", strokeWeight: 2, scale: 1.4, rotation: g.heading - 90, anchor: new gm.Point(0, 0), labelOrigin: new gm.Point(0, -16) },
          label: { text: l.label, className: "inbound-map-label", fontSize: "12px", fontWeight: "600" },
        }),
      );
    }
    codes.add(l.flight.origin.airport);
    codes.add(l.flight.destination.airport);
  }
  for (const code of codes) {
    const a = airport(code);
    if (!a) continue;
    items.push(
      new gm.Marker({
        map,
        position: ll(a),
        title: a.name,
        icon: { path: gm.SymbolPath.CIRCLE, scale: 6, fillColor: "#ffffff", fillOpacity: 1, strokeColor: "#1a1a1a", strokeWeight: 2, labelOrigin: new gm.Point(0, -2.6) },
        label: { text: code, fontSize: "12px", fontWeight: "700", color: "#1a1a1a", className: "inbound-airport-label" },
      }),
    );
  }
  if (fit && !bounds.isEmpty()) map.fitBounds(bounds, 48);
  return () => items.forEach((i) => i.setMap(null));
}

// ---------------------------------------------------------------- Apple Maps (MapKit JS)
async function appleReady(token: string): Promise<any> {
  const w = window as any;
  if (w.mapkit?.Map) return w.mapkit;
  await new Promise<void>((resolve, reject) => {
    w.__inboundMapkitReady = () => resolve();
    loadScript("https://cdn.apple-mapkit.com/mk/5.x.x/mapkit.core.js", {
      "data-callback": "__inboundMapkitReady",
      "data-libraries": "map,overlays,annotations",
    }).catch(reject);
  });
  w.mapkit.init({ authorizationCallback: (done: (t: string) => void) => done(token) });
  return w.mapkit;
}

function planeElement(color: string, heading: number, label: string) {
  const el = document.createElement("div");
  el.style.cssText = "position:relative;width:28px;height:28px";
  el.innerHTML = `<svg viewBox="-14 -14 28 28" width="28" height="28" style="transform:rotate(${heading - 90}deg)"><path d="${PLANE}" fill="${color}" stroke="#fff" stroke-width="2" stroke-linejoin="round"/></svg>`;
  const tag = document.createElement("span");
  tag.textContent = label;
  tag.style.cssText = "position:absolute;left:30px;top:2px;white-space:nowrap;font:600 12px Inter,system-ui,sans-serif;color:#1a1a1a;text-shadow:0 0 3px #fff,0 0 3px #fff";
  el.appendChild(tag);
  return el;
}

function drawApple(mk: any, map: any, legs: MapLeg[], fit: boolean): () => void {
  const overlays: any[] = [];
  const annotations: any[] = [];
  const c = (p: LatLon) => new mk.Coordinate(p.lat, p.lon);
  const codes = new Set<string>();
  for (const l of legs) {
    const g = legGeometry(l.flight);
    if (!g) continue;
    if (g.flown.length > 1) overlays.push(new mk.PolylineOverlay(g.flown.map(c), { style: new mk.Style({ lineWidth: 4, strokeColor: l.color, strokeOpacity: 0.95 }) }));
    if (g.ahead.length > 1) overlays.push(new mk.PolylineOverlay(g.ahead.map(c), { style: new mk.Style({ lineWidth: 3, strokeColor: l.color, strokeOpacity: 0.85, lineDash: [6, 8] }) }));
    if (g.plane) annotations.push(new mk.Annotation(c(g.plane), () => planeElement(l.color, g.heading, l.label), { anchorOffset: new DOMPoint(0, 0), title: l.label }));
    codes.add(l.flight.origin.airport);
    codes.add(l.flight.destination.airport);
  }
  for (const code of codes) {
    const a = airport(code);
    if (a) annotations.push(new mk.MarkerAnnotation(c(a), { title: code, subtitle: a.name, color: "#1a1a1a", glyphText: "✈" }));
  }
  map.addOverlays(overlays);
  map.addAnnotations(annotations);
  if (fit) map.showItems([...overlays, ...annotations], { animate: false, padding: new mk.Padding(48, 48, 48, 48) });
  return () => {
    map.removeOverlays(overlays);
    map.removeAnnotations(annotations);
  };
}

// ---------------------------------------------------------------- component
export function FlightMap({ legs, height = 380 }: { legs: MapLeg[]; height?: number }) {
  const [cfg, setCfg] = useState<MapConfig | null>(null);
  const [failed, setFailed] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const inst = useRef<{ lib: any; map: any; clear: () => void; key: string } | null>(null);

  useEffect(() => {
    mapConfig().then(setCfg, () => setCfg({ provider: "none" }));
  }, []);

  const routeKey = legs.map((l) => `${l.flight.callsign}${l.flight.origin.airport}${l.flight.destination.airport}`).join("|");
  const stateKey = legs.map((l) => `${l.flight.phase}${l.flight.position?.at ?? ""}${l.flight.progress ?? ""}`).join("|");

  useEffect(() => {
    if (!cfg || cfg.provider === "none" || !box.current) return;
    let cancelled = false;
    (async () => {
      try {
        if (!inst.current) {
          if (cfg.provider === "google") {
            const gm = await googleReady(cfg.key);
            if (cancelled) return;
            const map = new gm.Map(box.current, { mapTypeId: "roadmap", disableDefaultUI: true, zoomControl: true, mapTypeControl: true, gestureHandling: "cooperative", clickableIcons: false });
            inst.current = { lib: gm, map, clear: () => {}, key: "" };
          } else {
            const mk = await appleReady(cfg.key);
            if (cancelled) return;
            const map = new mk.Map(box.current, { showsMapTypeControl: true, isRotationEnabled: false, showsCompass: mk.FeatureVisibility.Hidden });
            inst.current = { lib: mk, map, clear: () => {}, key: "" };
          }
        }
        const i = inst.current!;
        i.clear();
        const fit = i.key !== routeKey;
        i.clear = cfg.provider === "google" ? drawGoogle(i.lib, i.map, legs, fit) : drawApple(i.lib, i.map, legs, fit);
        i.key = routeKey;
      } catch {
        if (!cancelled) setFailed(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [cfg, routeKey, stateKey]);

  useEffect(
    () => () => {
      inst.current?.clear();
      if (cfg?.provider === "apple") inst.current?.map.destroy?.();
      inst.current = null;
    },
    [],
  );

  if (!cfg) return <div style={{ height }} className="bg-panel" />;
  if (cfg.provider === "none" || failed) {
    return (
      <div>
        <LiveMap legs={legs} height={Math.round(height * 0.9)} />
        {failed && <p className="border-t border-line px-4 py-2 text-xs text-red">The street map didn't load, so this is the built-in map.</p>}
      </div>
    );
  }
  return <div ref={box} style={{ height }} className="w-full bg-panel" aria-label="Map of the flight path and the plane's position" />;
}
