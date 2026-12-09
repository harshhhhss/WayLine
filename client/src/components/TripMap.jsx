import { useEffect, useMemo, useState } from 'react';
import {
  MapContainer,
  Marker,
  Polyline,
  Popup,
  TileLayer,
  useMap,
} from 'react-leaflet';
import L from 'leaflet';

import { formatMinutes, formatMoney } from '../dayColors.js';
import { getTileConfig } from '../api.js';

/**
 * Numbered pin built from a divIcon, so no marker image assets are needed and
 * the colour can follow the active day.
 */
function numberedIcon(number, color) {
  return L.divIcon({
    className: 'map-pin-wrapper',
    html: `<span class="map-pin" style="background:${color}">${number}</span>`,
    iconSize: [30, 30],
    iconAnchor: [15, 15],
    popupAnchor: [0, -16],
  });
}

/** Re-fits the viewport whenever the visible stops change (e.g. day switch). */
function FitBounds({ points }) {
  const map = useMap();

  useEffect(() => {
    if (!points.length) return;

    if (points.length === 1) {
      map.setView(points[0], 14, { animate: true });
      return;
    }

    map.fitBounds(L.latLngBounds(points), {
      padding: [48, 48],
      maxZoom: 15,
      animate: true,
    });
  }, [map, points]);

  // Leaflet needs a nudge when its container was resized while hidden.
  useEffect(() => {
    const timer = setTimeout(() => map.invalidateSize(), 150);
    return () => clearTimeout(timer);
  }, [map]);

  return null;
}

/**
 * Tile configuration, fetched once per session.
 *
 * The URL this returns points back at OUR server, not at a tile vendor.
 * That matters for two reasons set up in Phase 1a: a Mapbox token must
 * never reach the browser, and the choice of provider is an environment
 * switch rather than a hardcoded URL. Hardcoding the OSM endpoint here -
 * as this component used to - quietly bypassed both, so a deployment
 * configured for Mapbox still hammered OpenStreetMap's donated tile
 * servers, which their usage policy forbids commercially.
 *
 * Falls back to the proxy path anyway if the config call fails: the proxy
 * knows what to serve, so a failed config fetch should not blank the map.
 */
function useTileConfig() {
  const [config, setConfig] = useState({
    url: '/api/tiles/{z}/{x}/{y}.png',
    attribution: '© OpenStreetMap contributors',
    maxZoom: 19,
  });

  useEffect(() => {
    let cancelled = false;
    getTileConfig()
      .then((next) => {
        if (!cancelled && next?.url) setConfig(next);
      })
      .catch(() => {
        /* keep the default; the proxy still answers */
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return config;
}

export default function TripMap({ day, color }) {
  const tiles = useTileConfig();

  const stops = useMemo(
    () => day.stops.filter((item) => item.type === 'stop'),
    [day]
  );

  const points = useMemo(
    () => stops.map((stop) => [stop.lat, stop.lng]),
    [stops]
  );

  const center = points.length ? points[0] : [20, 0];

  return (
    <div className="map-shell">
      <MapContainer
        center={center}
        zoom={points.length ? 13 : 2}
        scrollWheelZoom
        className="map"
      >
        <TileLayer
          attribution={tiles.attribution}
          url={tiles.url}
          maxZoom={tiles.maxZoom}
        />

        {points.length > 1 ? (
          <Polyline
            positions={points}
            pathOptions={{
              color,
              weight: 3,
              opacity: 0.85,
              dashArray: '8 10',
            }}
          />
        ) : null}

        {stops.map((stop, index) => (
          <Marker
            key={`${stop.name}-${index}`}
            position={[stop.lat, stop.lng]}
            icon={numberedIcon(stop.order, color)}
          >
            <Popup>
              <strong>
                {stop.order}. {stop.name}
              </strong>
              <br />
              {stop.startTime} – {stop.endTime} · {stop.category}
              <br />
              {formatMinutes(stop.durationMin)} · {formatMoney(stop.estCost)}
            </Popup>
          </Marker>
        ))}

        <FitBounds points={points} />
      </MapContainer>

      {!stops.length ? (
        <p className="map-empty">No mapped stops for this day.</p>
      ) : null}
    </div>
  );
}
