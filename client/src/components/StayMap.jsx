/**
 * Stays and stops on one map.
 *
 * Two marker languages so they cannot be confused: stops are small numbered
 * dots in the day colour, stays are pin-shaped and neutral, with the best base
 * highlighted. The whole point is to see at a glance whether a hotel sits
 * inside the cluster of places you are visiting.
 */

import { useEffect, useMemo } from 'react';
import {
  Circle,
  MapContainer,
  Marker,
  Popup,
  TileLayer,
  useMap,
} from 'react-leaflet';
import L from 'leaflet';

import { formatMoney } from '../dayColors.js';

function stopIcon(index) {
  return L.divIcon({
    className: 'map-pin-wrapper',
    html: `<span class="map-stop-dot">${index}</span>`,
    iconSize: [22, 22],
    iconAnchor: [11, 11],
    popupAnchor: [0, -12],
  });
}

function hotelIcon(isBest) {
  return L.divIcon({
    className: 'map-pin-wrapper',
    html: `<span class="map-hotel-pin${isBest ? ' is-best' : ''}">${
      isBest ? '★' : '⌂'
    }</span>`,
    iconSize: [26, 26],
    iconAnchor: [13, 26],
    popupAnchor: [0, -26],
  });
}

/** Fit everything in view when the data changes; fly to a focused hotel. */
function Viewport({ points, focused }) {
  const map = useMap();

  useEffect(() => {
    if (focused) {
      map.setView([focused.lat, focused.lng], 15, { animate: true });
      return;
    }
    if (!points.length) return;
    if (points.length === 1) {
      map.setView(points[0], 14, { animate: true });
      return;
    }
    map.fitBounds(L.latLngBounds(points), {
      padding: [40, 40],
      maxZoom: 15,
      animate: true,
    });
  }, [map, points, focused]);

  // Leaflet needs a nudge when its container was sized while hidden.
  useEffect(() => {
    const timer = setTimeout(() => map.invalidateSize(), 150);
    return () => clearTimeout(timer);
  }, [map]);

  return null;
}

export default function StayMap({ hotels = [], stops = [], bestBaseId, focused }) {
  const points = useMemo(
    () => [
      ...stops
        .filter((s) => Number.isFinite(s.lat) && Number.isFinite(s.lng))
        .map((s) => [s.lat, s.lng]),
      ...hotels.map((h) => [h.lat, h.lng]),
    ],
    [stops, hotels]
  );

  const centre = points.length ? points[0] : [20.59, 78.96];
  const bestBase = hotels.find((h) => h.id === bestBaseId);

  return (
    <div className="map-shell">
      <MapContainer
        center={centre}
        zoom={points.length ? 13 : 4}
        scrollWheelZoom
        className="map"
      >
        <TileLayer
          attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
          url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
          maxZoom={19}
        />

        {/* A ring around the best base, so "how central is it" is visible. */}
        {bestBase ? (
          <Circle
            center={[bestBase.lat, bestBase.lng]}
            radius={1500}
            pathOptions={{
              color: '#059669',
              weight: 1,
              opacity: 0.7,
              fillOpacity: 0.07,
            }}
          />
        ) : null}

        {stops
          .filter((s) => Number.isFinite(s.lat) && Number.isFinite(s.lng))
          .map((stop, index) => (
            <Marker
              key={`stop-${stop.name}-${index}`}
              position={[stop.lat, stop.lng]}
              icon={stopIcon(index + 1)}
            >
              <Popup>
                <strong>{stop.name}</strong>
                <br />
                A stop on your itinerary
              </Popup>
            </Marker>
          ))}

        {hotels.map((hotel) => (
          <Marker
            key={hotel.id}
            position={[hotel.lat, hotel.lng]}
            icon={hotelIcon(hotel.id === bestBaseId)}
          >
            <Popup>
              <strong>{hotel.name}</strong>
              <br />
              {Number.isFinite(hotel.pricePerNight)
                ? `${formatMoney(hotel.pricePerNight)} per night (estimate)`
                : 'Rate unknown'}
              {Number.isFinite(hotel.avgKm) ? (
                <>
                  <br />
                  {hotel.avgKm} km from your stops on average
                </>
              ) : null}
              {hotel.id === bestBaseId ? (
                <>
                  <br />
                  <strong>Best base for this stretch</strong>
                </>
              ) : null}
            </Popup>
          </Marker>
        ))}

        <Viewport points={points} focused={focused} />
      </MapContainer>

      <div className="map-legend">
        <span>
          <span className="legend-dot" aria-hidden="true" /> Your stops
        </span>
        <span>
          <span className="legend-pin" aria-hidden="true" /> Stays
        </span>
        <span>
          <span className="legend-pin is-best" aria-hidden="true" /> Best base
        </span>
      </div>

      {!points.length ? (
        <p className="map-empty">Nothing to map for this selection yet.</p>
      ) : null}
    </div>
  );
}
