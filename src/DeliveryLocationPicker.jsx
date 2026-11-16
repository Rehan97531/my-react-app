import React, { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';

const DEFAULT_CENTER = [30.3753, 69.3451]; // Pakistan
const PAKISTAN_BOUNDS = L.latLngBounds([23.5, 60.8], [37.1, 77.9]);
const PAKISTAN_AREAS = [
  ['Pakistan overview', [30.3753, 69.3451], 5],
  ['Islamabad', [33.6844, 73.0479], 12],
  ['Rawalpindi', [33.5651, 73.0169], 12],
  ['Lahore', [31.5204, 74.3587], 12],
  ['Faisalabad', [31.4504, 73.1350], 12],
  ['Multan', [30.1575, 71.5249], 12],
  ['Karachi', [24.8607, 67.0011], 11],
  ['Hyderabad', [25.3960, 68.3578], 12],
  ['Sukkur', [27.7052, 68.8574], 12],
  ['Peshawar', [34.0151, 71.5249], 12],
  ['Abbottabad', [34.1688, 73.2215], 12],
  ['Quetta', [30.1798, 66.9750], 12],
  ['Gilgit', [35.9208, 74.3144], 12],
  ['Muzaffarabad', [34.3700, 73.4700], 12]
];
const TILE_URL = import.meta.env.VITE_MAP_TILE_URL || 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';

export default function DeliveryLocationPicker({ location, onChange }) {
  const mapElement = useRef(null);
  const mapRef = useRef(null);
  const markerRef = useRef(null);
  const latestLocation = useRef(location);
  const [locating, setLocating] = useState(false);
  const [locationError, setLocationError] = useState('');
  const [selectedArea, setSelectedArea] = useState('');

  latestLocation.current = location;

  useEffect(() => {
    if (!mapElement.current || mapRef.current) return undefined;

    const hasSavedPin = Number.isFinite(latestLocation.current?.latitude) && Number.isFinite(latestLocation.current?.longitude);
    const map = L.map(mapElement.current, {
      center: hasSavedPin ? [latestLocation.current.latitude, latestLocation.current.longitude] : DEFAULT_CENTER,
      zoom: hasSavedPin ? 15 : 5,
      minZoom: 5,
      maxZoom: 18,
      maxBounds: PAKISTAN_BOUNDS,
      maxBoundsViscosity: 1,
      scrollWheelZoom: true
    });
    L.tileLayer(TILE_URL, {
      maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap contributors</a>'
    }).addTo(map);

    map.on('click', event => {
      setLocationError('');
      onChange({
        latitude: event.latlng.lat,
        longitude: event.latlng.lng,
        address: latestLocation.current?.address || ''
      });
    });

    mapRef.current = map;
    requestAnimationFrame(() => map.invalidateSize());

    return () => {
      map.remove();
      mapRef.current = null;
      markerRef.current = null;
    };
  }, [onChange]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !Number.isFinite(location?.latitude) || !Number.isFinite(location?.longitude)) return;

    const point = [location.latitude, location.longitude];
    const icon = L.divIcon({
      className: 'freshmart-location-marker',
      html: '<span></span>',
      iconSize: [24, 24],
      iconAnchor: [12, 12]
    });

    if (markerRef.current) markerRef.current.setLatLng(point);
    else markerRef.current = L.marker(point, { icon }).addTo(map);
  }, [location?.latitude, location?.longitude]);

  function findMyLocation() {
    if (!navigator.geolocation) {
      setLocationError('Location detection is not available in this browser. Click your location on the map instead.');
      return;
    }

    setLocating(true);
    setLocationError('');
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        const latitude = coords.latitude;
        const longitude = coords.longitude;
        if (!PAKISTAN_BOUNDS.contains([latitude, longitude])) {
          setLocationError('Your detected location is outside Pakistan. Choose a delivery point in Pakistan on the map.');
          setLocating(false);
          return;
        }
        onChange({ latitude, longitude, address: latestLocation.current?.address || '' });
        mapRef.current?.setView([latitude, longitude], 16);
        setLocating(false);
      },
      error => {
        const message = error.code === error.PERMISSION_DENIED
          ? 'Location permission was denied. Allow location access or click your location on the map.'
          : error.code === error.TIMEOUT
            ? 'Finding your location took too long. Try again or click the map.'
            : 'Could not detect your location. Click your location on the map instead.';
        setLocationError(message);
        setLocating(false);
      },
      { enableHighAccuracy: true, timeout: 12000, maximumAge: 60000 }
    );
  }

  function focusArea(event) {
    setSelectedArea(event.target.value);
    if (event.target.value === '') return;
    const area = PAKISTAN_AREAS[Number(event.target.value)];
    if (area) mapRef.current?.setView(area[1], area[2]);
  }

  function updateAddress(event) {
    onChange({
      latitude: latestLocation.current?.latitude ?? null,
      longitude: latestLocation.current?.longitude ?? null,
      address: event.target.value
    });
  }

  const hasLocation = Number.isFinite(location?.latitude) && Number.isFinite(location?.longitude);

  return (
    <section className="delivery-location" aria-label="Delivery location">
      <div className="delivery-location-heading">
        <div>
          <h3>Delivery location</h3>
          <p>Click the map to drop a pin, or detect your current location.</p>
        </div>
        <button className="locate-button" type="button" onClick={findMyLocation} disabled={locating}>
          {locating ? 'Finding you…' : '◎ Use my location'}
        </button>
      </div>

      <label className="delivery-area-label" htmlFor="deliveryArea">Jump to a city or area in Pakistan</label>
      <select id="deliveryArea" className="delivery-area-select" value={selectedArea} onChange={focusArea}>
        <option value="">Choose a city or area</option>
        {PAKISTAN_AREAS.map(([area], index) => <option value={index} key={area}>{area}</option>)}
      </select>

      <div className="delivery-map" ref={mapElement} role="application" aria-label="Interactive delivery location map" />

      {hasLocation ? (
        <p className="selected-location" role="status">
          Pin selected: {location.latitude.toFixed(5)}, {location.longitude.toFixed(5)}
        </p>
      ) : (
        <p className="location-help">Choose a point on the map to continue.</p>
      )}

      <label className="delivery-address-label" htmlFor="deliveryAddress">Delivery address or nearby landmark (required)</label>
      <input
        id="deliveryAddress"
        className="delivery-address-input"
        type="text"
        minLength={5}
        maxLength={300}
        placeholder="House, street, area, or landmark"
        value={location?.address || ''}
        onChange={updateAddress}
        required
      />

      {locationError && <p className="location-error" role="alert">{locationError}</p>}
      <p className="service-note">We’ll use this pin to confirm delivery availability for your area.</p>
    </section>
  );
}
